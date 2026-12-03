package expo.modules.usagetracker

import android.os.SystemClock
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

private const val MASK = 0xffffffffL
private const val FIN = 0x01
private const val SYN = 0x02
private const val RST = 0x04
private const val PSH = 0x08
private const val ACK = 0x10
private const val OUR_MSS = 1360
private const val OUR_WINDOW = 65535
private const val RETRANSMIT_MS = 700L
private const val IDLE_MS = 120_000L

/**
 * The block page inside the browser, without Accessibility. A blocked site's name is answered
 * with a page address that only exists inside the VPN (10.111.223.x, one per site); the browser
 * connects to it through the tunnel, and this answers that connection itself: a small TCP that
 * speaks to the browser in packets on one side and to the block page server over 127.0.0.1 on the
 * other (plain http; the first line to the server names the site). An https attempt is refused,
 * and the VPN opens the page in the browser instead.
 *
 * The tunnel is a local pipe, so this is TCP's simple case: in order, one window, go-back-N when an
 * ACK doesn't come.
 */
internal class TcpRelay(
  private val write: (ByteArray) -> Unit,
  /** The blocked site a page address stands for, or null (unknown, or not blocked right now). */
  private val siteFor: (ByteArray) -> String?,
  /** A browser connecting to a blocked site (site, src, src port, dst, dst port): serve it? */
  private val connecting: (String, ByteArray, Int, ByteArray, Int) -> Boolean,
  /** The block page server's relay port on 127.0.0.1 (0: not up). */
  private val localPort: () -> Int,
) {
  private class Conn(
    val key: String,
    val src: ByteArray,
    val dst: ByteArray,
    val srcPort: Int,
    val dstPort: Int,
    val mss: Int,
    val isn: Long,
  ) {
    /** The next byte we expect from the browser. */
    var theirNext = 0L
    /** Our oldest byte not yet acknowledged; buf[0] is that byte. */
    var una = 0L
    var buf = ByteArray(16384)
    var bufLen = 0
    /** How much of buf has been sent. */
    var sent = 0
    var window = 0
    var localDone = false
    var finSent = false
    var finAcked = false
    var theirFin = false
    var socket: Socket? = null
    var out: OutputStream? = null
    var touched = SystemClock.elapsedRealtime()
    var progress = SystemClock.elapsedRealtime()

    fun append(data: ByteArray, n: Int) {
      if (bufLen + n > buf.size) buf = buf.copyOf(maxOf(buf.size * 2, bufLen + n))
      System.arraycopy(data, 0, buf, bufLen, n)
      bufLen += n
    }
  }

  private val conns = HashMap<String, Conn>()
  private val random = SecureRandom()
  private val timer = Executors.newSingleThreadScheduledExecutor { r ->
    Thread(r, "focus-relay-timer").apply { isDaemon = true }
  }

  init {
    timer.scheduleWithFixedDelay({ tick() }, 300, 300, TimeUnit.MILLISECONDS)
  }

  fun close() {
    timer.shutdownNow()
    synchronized(conns) {
      conns.values.forEach(::closeSocket)
      conns.clear()
    }
  }

  /** A TCP packet from the tunnel to a page address. */
  fun onPacket(p: ByteArray, n: Int) {
    if (n < 40) return
    val ihl = (p[0].toInt() and 0x0f) * 4
    val total = minOf(n, u16(p, 2))
    if (total < ihl + 20) return
    val t = ihl
    val offset = ((p[t + 12].toInt() and 0xff) shr 4) * 4
    if (offset < 20 || total < t + offset) return
    val srcPort = u16(p, t)
    val dstPort = u16(p, t + 2)
    val seq = u32(p, t + 4)
    val ack = u32(p, t + 8)
    val flags = p[t + 13].toInt() and 0xff
    val window = u16(p, t + 14)
    val src = p.copyOfRange(12, 16)
    val dst = p.copyOfRange(16, 20)
    val from = t + offset
    val len = total - from
    val key = "${ip(src)}:$srcPort>${ip(dst)}:$dstPort"
    synchronized(conns) {
      if (flags and RST != 0) {
        conns.remove(key)?.let(::closeSocket)
        return
      }
      var c = conns[key]
      if (flags and SYN != 0 && flags and ACK == 0) {
        if (c != null) {
          // Our SYN-ACK went missing: again.
          send(c, SYN or ACK, c.isn, null, 0, 0)
          return
        }
        c = open(key, src, dst, srcPort, dstPort, seq, window, mss(p, t, offset))
        if (c == null) {
          write(reset(src, dst, srcPort, dstPort, 0, (seq + 1) and MASK, withAck = true))
          return
        }
        conns[key] = c
        send(c, SYN or ACK, c.isn, null, 0, 0)
        return
      }
      if (c == null) {
        // A connection we don't know (the tunnel was rebuilt): end it so the browser retries.
        if (flags and ACK != 0) write(reset(src, dst, srcPort, dstPort, ack, 0, withAck = false))
        return
      }
      c.touched = SystemClock.elapsedRealtime()
      if (flags and ACK != 0) acked(c, ack, window)
      if (len > 0) {
        if (seq == c.theirNext) {
          try {
            c.out?.write(p, from, len)
          } catch (e: Exception) {
            drop(c)
            return
          }
          c.theirNext = (c.theirNext + len) and MASK
        }
        send(c, ACK, ourNext(c), null, 0, 0)
      }
      if (flags and FIN != 0 && !c.theirFin && ((seq + len) and MASK) == c.theirNext) {
        c.theirFin = true
        c.theirNext = (c.theirNext + 1) and MASK
        send(c, ACK, ourNext(c), null, 0, 0)
        try {
          c.socket?.shutdownOutput()
        } catch (e: Exception) {
          // closing anyway
        }
      }
      pump(c)
      if (c.finAcked && c.theirFin) {
        conns.remove(key)
        closeSocket(c)
      }
    }
  }

  private fun open(
    key: String,
    src: ByteArray,
    dst: ByteArray,
    srcPort: Int,
    dstPort: Int,
    seq: Long,
    window: Int,
    mss: Int,
  ): Conn? {
    if (dstPort != 80 && dstPort != 443) return null
    val site = siteFor(dst) ?: return null
    if (!connecting(site, src, srcPort, dst, dstPort)) return null
    val port = localPort()
    if (port == 0) return null
    val socket = try {
      Socket().apply {
        connect(InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), 1000)
        tcpNoDelay = true
        getOutputStream().write("$site http\n".toByteArray(Charsets.US_ASCII))
      }
    } catch (e: Exception) {
      return null
    }
    val isn = random.nextInt().toLong() and MASK
    val c = Conn(key, src, dst, srcPort, dstPort, minOf(mss, OUR_MSS), isn)
    c.theirNext = (seq + 1) and MASK
    c.una = (isn + 1) and MASK
    c.window = window
    c.socket = socket
    c.out = socket.getOutputStream()
    thread(name = "focus-relay-read", isDaemon = true) { read(c, socket) }
    return c
  }

  /** The block page server's reply, into the connection as the browser's window allows. */
  private fun read(c: Conn, socket: Socket) {
    val chunk = ByteArray(16384)
    val input = try {
      socket.getInputStream()
    } catch (e: Exception) {
      null
    }
    while (true) {
      val r = try {
        input?.read(chunk) ?: -1
      } catch (e: Exception) {
        -1
      }
      synchronized(conns) {
        if (conns[c.key] !== c) return
        if (r < 0) c.localDone = true else c.append(chunk, r)
        pump(c)
      }
      if (r < 0) return
    }
  }

  private fun acked(c: Conn, ack: Long, window: Int) {
    c.window = window
    val d = (ack - c.una) and MASK
    val limit = c.sent + if (c.finSent) 1 else 0
    if (d == 0L || d > limit) return
    val data = minOf(d.toInt(), c.sent)
    System.arraycopy(c.buf, data, c.buf, 0, c.bufLen - data)
    c.bufLen -= data
    c.sent -= data
    c.una = (c.una + data) and MASK
    if (d.toInt() > data) c.finAcked = true
    c.progress = SystemClock.elapsedRealtime()
  }

  private fun ourNext(c: Conn) = (c.una + c.sent + if (c.finSent) 1 else 0) and MASK

  private fun pump(c: Conn) {
    while (c.sent < c.bufLen && c.sent < c.window) {
      val n = minOf(c.mss, c.bufLen - c.sent, c.window - c.sent)
      if (c.sent == 0) c.progress = SystemClock.elapsedRealtime()
      send(c, ACK or PSH, (c.una + c.sent) and MASK, c.buf, c.sent, n)
      c.sent += n
    }
    if (c.localDone && c.sent == c.bufLen && !c.finSent) {
      send(c, FIN or ACK, (c.una + c.sent) and MASK, null, 0, 0)
      c.finSent = true
    }
  }

  /** Sends again what wasn't acknowledged in time; closes connections left idle. */
  private fun tick() {
    val now = SystemClock.elapsedRealtime()
    synchronized(conns) {
      val it = conns.values.iterator()
      while (it.hasNext()) {
        val c = it.next()
        if (now - c.touched > IDLE_MS) {
          closeSocket(c)
          it.remove()
          continue
        }
        val waiting = c.sent > 0 || (c.finSent && !c.finAcked)
        if (waiting && now - c.progress > RETRANSMIT_MS) {
          c.sent = 0
          if (!c.finAcked) c.finSent = false
          c.progress = now
          pump(c)
        }
      }
    }
  }

  private fun drop(c: Conn) {
    conns.remove(c.key)
    closeSocket(c)
    write(reset(c.dst, c.src, c.dstPort, c.srcPort, ourNext(c), c.theirNext, withAck = true, swap = false))
  }

  private fun closeSocket(c: Conn) {
    try {
      c.socket?.close()
    } catch (e: Exception) {
      // closing anyway
    }
  }

  /** A segment from the page address back to the browser. */
  private fun send(c: Conn, flags: Int, seq: Long, data: ByteArray?, from: Int, len: Int) {
    val syn = flags and SYN != 0
    val opt = if (syn) 4 else 0
    val tcpLen = 20 + opt + len
    val total = 20 + tcpLen
    val p = ByteArray(total)
    p[0] = 0x45
    put16(p, 2, total)
    p[6] = 0x40
    p[8] = 64
    p[9] = 6
    System.arraycopy(c.dst, 0, p, 12, 4)
    System.arraycopy(c.src, 0, p, 16, 4)
    put16(p, 10, checksum(p, 0, 20, 0))
    put16(p, 20, c.dstPort)
    put16(p, 22, c.srcPort)
    put32(p, 24, seq)
    put32(p, 28, if (flags and ACK != 0) c.theirNext else 0)
    p[32] = (((20 + opt) / 4) shl 4).toByte()
    p[33] = flags.toByte()
    put16(p, 34, OUR_WINDOW)
    if (syn) {
      p[40] = 2
      p[41] = 4
      put16(p, 42, OUR_MSS)
    }
    if (data != null && len > 0) System.arraycopy(data, from, p, 20 + 20 + opt, len)
    put16(p, 36, tcpChecksum(p, tcpLen))
    write(p)
  }

  /**
   * A reset. `swap` (the default): src/dst are as the browser sent them, so they're turned
   * around; otherwise they're already from the page address to the browser.
   */
  private fun reset(
    src: ByteArray,
    dst: ByteArray,
    srcPort: Int,
    dstPort: Int,
    seq: Long,
    ack: Long,
    withAck: Boolean,
    swap: Boolean = true,
  ): ByteArray {
    val p = ByteArray(40)
    p[0] = 0x45
    put16(p, 2, 40)
    p[6] = 0x40
    p[8] = 64
    p[9] = 6
    System.arraycopy(if (swap) dst else src, 0, p, 12, 4)
    System.arraycopy(if (swap) src else dst, 0, p, 16, 4)
    put16(p, 10, checksum(p, 0, 20, 0))
    put16(p, 20, if (swap) dstPort else srcPort)
    put16(p, 22, if (swap) srcPort else dstPort)
    put32(p, 24, seq)
    put32(p, 28, if (withAck) ack else 0)
    p[32] = 0x50
    p[33] = (RST or if (withAck) ACK else 0).toByte()
    put16(p, 36, tcpChecksum(p, 20))
    return p
  }

  private fun tcpChecksum(p: ByteArray, tcpLen: Int): Int {
    // Pseudo-header: both addresses, protocol 6, the TCP length.
    var sum = 0L
    for (i in 12 until 20 step 2) sum += u16(p, i)
    sum += 6 + tcpLen
    return checksum(p, 20, tcpLen, sum)
  }

  /** The MSS the browser offered in its SYN (536 if none). */
  private fun mss(p: ByteArray, t: Int, offset: Int): Int {
    var i = t + 20
    while (i < t + offset) {
      val kind = p[i].toInt() and 0xff
      if (kind == 0) break
      if (kind == 1) {
        i++
        continue
      }
      val l = p.getOrNull(i + 1)?.toInt()?.and(0xff) ?: break
      if (l < 2) break
      if (kind == 2 && l == 4) return u16(p, i + 2)
      i += l
    }
    return 536
  }

  companion object {
    fun ip(b: ByteArray) = b.joinToString(".") { (it.toInt() and 0xff).toString() }

    fun u16(b: ByteArray, at: Int) = ((b[at].toInt() and 0xff) shl 8) or (b[at + 1].toInt() and 0xff)

    fun u32(b: ByteArray, at: Int): Long =
      ((b[at].toLong() and 0xff) shl 24) or ((b[at + 1].toLong() and 0xff) shl 16) or
        ((b[at + 2].toLong() and 0xff) shl 8) or (b[at + 3].toLong() and 0xff)

    fun put16(b: ByteArray, at: Int, v: Int) {
      b[at] = (v shr 8).toByte()
      b[at + 1] = v.toByte()
    }

    fun put32(b: ByteArray, at: Int, v: Long) {
      b[at] = (v shr 24).toByte()
      b[at + 1] = (v shr 16).toByte()
      b[at + 2] = (v shr 8).toByte()
      b[at + 3] = v.toByte()
    }

    /** The ones'-complement sum of b[from, from+len) on top of `start`, folded and inverted. */
    fun checksum(b: ByteArray, from: Int, len: Int, start: Long): Int {
      var sum = start
      var i = from
      val end = from + len
      while (i + 1 < end) {
        sum += u16(b, i)
        i += 2
      }
      if (i < end) sum += (b[i].toInt() and 0xff) shl 8
      while (sum shr 16 != 0L) sum = (sum and 0xffff) + (sum shr 16)
      return (sum.inv() and 0xffff).toInt()
    }
  }
}
