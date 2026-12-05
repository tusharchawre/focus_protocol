package expo.modules.usagetracker

// The small part of IPv4, UDP and DNS the blocker's VPN needs: read a DNS query out of a packet
// from the tunnel, and write a reply packet back; cut connections routed into the tunnel.

/** A DNS query read from a tunnel packet: who asked (address and port) and for what name. */
internal class DnsQuery(
  val srcAddr: ByteArray,
  val dstAddr: ByteArray,
  val srcPort: Int,
  val dstPort: Int,
  /** The DNS message itself (header and question). */
  val message: ByteArray,
  /** Lowercase, no trailing dot: "www.youtube.com". */
  val name: String,
)

internal object Dns {
  private const val UDP = 17

  /** The query in an IPv4/UDP packet to port 53, or null for anything else. */
  fun parse(packet: ByteArray, length: Int): DnsQuery? {
    if (length < 28 || (packet[0].toInt() shr 4) != 4) return null
    val ihl = (packet[0].toInt() and 0x0f) * 4
    if (ihl < 20 || length < ihl + 8 + 12) return null
    if ((packet[9].toInt() and 0xff) != UDP) return null
    val srcPort = u16(packet, ihl)
    val dstPort = u16(packet, ihl + 2)
    if (dstPort != 53) return null
    val udpLength = u16(packet, ihl + 4)
    val end = minOf(length, ihl + udpLength)
    val message = packet.copyOfRange(ihl + 8, end)
    val name = questionName(message) ?: return null
    return DnsQuery(
      packet.copyOfRange(12, 16),
      packet.copyOfRange(16, 20),
      srcPort,
      dstPort,
      message,
      name,
    )
  }

  /** The first question's name, or null when the message is malformed. */
  fun questionName(message: ByteArray): String? {
    if (message.size < 12 || u16(message, 4) < 1) return null
    val labels = ArrayList<String>()
    var i = 12
    while (i < message.size) {
      val len = message[i].toInt() and 0xff
      if (len == 0) return labels.joinToString(".").lowercase()
      if (len and 0xc0 != 0 || i + 1 + len > message.size || labels.size > 127) return null
      labels.add(String(message, i + 1, len, Charsets.US_ASCII))
      i += 1 + len
    }
    return null
  }

  /** "No such name" for the query: the question echoed, no answers. */
  fun refusal(query: ByteArray): ByteArray {
    val questionEnd = questionEnd(query) ?: 12
    val out = query.copyOfRange(0, questionEnd)
    // QR = 1, the opcode and RD as asked; RA = 1, RCODE = 3 (NXDOMAIN).
    out[2] = (0x80 or (query[2].toInt() and 0x79)).toByte()
    out[3] = 0x83.toByte()
    out[4] = 0
    out[5] = 1
    for (k in 6 until 12) out[k] = 0
    return out
  }

  /** The question's type (1: A), or 0 when malformed. */
  fun type(query: ByteArray): Int {
    val end = questionEnd(query) ?: return 0
    return u16(query, end - 4)
  }

  /** "No records of that type": NOERROR, no answers (AAAA, HTTPS… for a blocked site). */
  fun empty(query: ByteArray): ByteArray {
    val out = refusal(query)
    out[3] = 0x80.toByte()
    return out
  }

  /** One A record: the name is at `ip`, for `ttl` seconds. */
  fun address(query: ByteArray, ip: ByteArray, ttl: Int): ByteArray {
    val head = empty(query)
    head[7] = 1
    val rr = byteArrayOf(
      0xc0.toByte(), 0x0c, 0, 1, 0, 1,
      (ttl shr 24).toByte(), (ttl shr 16).toByte(), (ttl shr 8).toByte(), ttl.toByte(),
      0, 4,
    ) + ip
    return head + rr
  }

  /** "Server failure": the query couldn't be answered (no network). */
  fun failure(query: ByteArray): ByteArray {
    val out = refusal(query)
    out[3] = 0x82.toByte()
    return out
  }

  /** The IPv4 addresses in an answer's A records (CNAMEs and the rest skipped). */
  fun addresses(message: ByteArray): List<ByteArray> {
    if (message.size < 12) return emptyList()
    val count = u16(message, 6)
    var i = questionEnd(message) ?: return emptyList()
    val out = ArrayList<ByteArray>()
    repeat(count) {
      i = skipName(message, i) ?: return out
      if (i + 10 > message.size) return out
      val type = u16(message, i)
      val len = u16(message, i + 8)
      i += 10
      if (i + len > message.size) return out
      if (type == 1 && len == 4) out.add(message.copyOfRange(i, i + 4))
      i += len
    }
    return out
  }

  /** Past a record's name (labels, or a compression pointer). */
  private fun skipName(m: ByteArray, from: Int): Int? {
    var i = from
    while (i < m.size) {
      val len = m[i].toInt() and 0xff
      if (len == 0) return i + 1
      if (len and 0xc0 == 0xc0) return if (i + 2 <= m.size) i + 2 else null
      i += 1 + len
    }
    return null
  }

  /**
   * Cuts a connection to an address routed into the tunnel (a blocked site's media servers, once
   * blocking began, or encrypted DNS to our address): TCP gets a reset, UDP (QUIC) gets "port
   * unreachable", so the browser drops it at once instead of waiting out a timeout. Null for
   * anything else.
   */
  fun cut(packet: ByteArray, length: Int): ByteArray? {
    if (length < 28 || (packet[0].toInt() shr 4) != 4) return null
    val ihl = (packet[0].toInt() and 0x0f) * 4
    if (ihl < 20 || length < ihl + 8) return null
    return when (packet[9].toInt() and 0xff) {
      6 -> tcpReset(packet, length) ?: tcpAbort(packet, length, ihl)
      UDP -> unreachable(packet, ihl)
      else -> null
    }
  }

  /** A reset for a segment on an open connection: sequence = what they acknowledged. */
  private fun tcpAbort(packet: ByteArray, length: Int, ihl: Int): ByteArray? {
    if (length < ihl + 20) return null
    val flags = packet[ihl + 13].toInt() and 0xff
    if (flags and 0x10 == 0 || flags and 0x04 != 0) return null // ACK set, not a reset
    return tcpPacket(packet, ihl, seq = u32(packet, ihl + 8), ack = 0, flags = 0x04)
  }

  /** ICMP port unreachable for a UDP datagram, quoting its IP header and first 8 bytes. */
  private fun unreachable(packet: ByteArray, ihl: Int): ByteArray {
    val quoted = ihl + 8
    val total = 20 + 8 + quoted
    val p = ByteArray(total)
    p[0] = 0x45
    put16(p, 2, total)
    p[8] = 64
    p[9] = 1 // ICMP
    System.arraycopy(packet, 16, p, 12, 4)
    System.arraycopy(packet, 12, p, 16, 4)
    put16(p, 10, checksum(p, 0, 20))
    p[20] = 3 // destination unreachable
    p[21] = 3 // port unreachable
    System.arraycopy(packet, 0, p, 28, quoted)
    put16(p, 22, checksum(p, 20, 8 + quoted))
    return p
  }

  /** Where the question ends (name, type, class), or null if malformed. */
  private fun questionEnd(message: ByteArray): Int? {
    var i = 12
    while (i < message.size) {
      val len = message[i].toInt() and 0xff
      if (len == 0) return if (i + 5 <= message.size) i + 5 else null
      if (len and 0xc0 != 0) return null
      i += 1 + len
    }
    return null
  }

  /** The reply as an IPv4/UDP packet back to whoever asked. */
  fun replyPacket(query: DnsQuery, reply: ByteArray): ByteArray {
    val total = 20 + 8 + reply.size
    val p = ByteArray(total)
    p[0] = 0x45
    put16(p, 2, total)
    p[6] = 0x40 // don't fragment
    p[8] = 64 // TTL
    p[9] = UDP.toByte()
    System.arraycopy(query.dstAddr, 0, p, 12, 4)
    System.arraycopy(query.srcAddr, 0, p, 16, 4)
    put16(p, 10, checksum(p, 0, 20))
    put16(p, 20, query.dstPort)
    put16(p, 22, query.srcPort)
    put16(p, 24, 8 + reply.size)
    // UDP checksum 0: none, allowed over IPv4.
    System.arraycopy(reply, 0, p, 28, reply.size)
    return p
  }

  /**
   * A TCP reset for a connection attempt into the tunnel (encrypted DNS on 853 or 443 to our
   * address): refused at once, so the asker falls back to plain lookups instead of waiting.
   * Null for anything that isn't a TCP SYN over IPv4.
   */
  fun tcpReset(packet: ByteArray, length: Int): ByteArray? {
    if (length < 40 || (packet[0].toInt() shr 4) != 4 || (packet[9].toInt() and 0xff) != 6) return null
    val ihl = (packet[0].toInt() and 0x0f) * 4
    if (length < ihl + 20) return null
    val flags = packet[ihl + 13].toInt() and 0xff
    if (flags and 0x02 == 0 || flags and 0x04 != 0) return null // SYN only
    return tcpPacket(packet, ihl, seq = 0, ack = (u32(packet, ihl + 4) + 1) and 0xffffffffL, flags = 0x14)
  }

  /** A bare TCP segment back to the sender of `packet` (ports and addresses swapped). */
  private fun tcpPacket(packet: ByteArray, ihl: Int, seq: Long, ack: Long, flags: Int): ByteArray {
    val p = ByteArray(40)
    p[0] = 0x45
    put16(p, 2, 40)
    p[6] = 0x40
    p[8] = 64
    p[9] = 6
    System.arraycopy(packet, 16, p, 12, 4)
    System.arraycopy(packet, 12, p, 16, 4)
    put16(p, 10, checksum(p, 0, 20))
    System.arraycopy(packet, ihl + 2, p, 20, 2)
    System.arraycopy(packet, ihl, p, 22, 2)
    p[24] = (seq shr 24).toByte(); p[25] = (seq shr 16).toByte(); p[26] = (seq shr 8).toByte(); p[27] = seq.toByte()
    p[28] = (ack shr 24).toByte(); p[29] = (ack shr 16).toByte(); p[30] = (ack shr 8).toByte(); p[31] = ack.toByte()
    p[32] = 0x50 // data offset 5 words
    p[33] = flags.toByte()
    // TCP checksum over the pseudo-header and the segment.
    val pseudo = ByteArray(12 + 20)
    System.arraycopy(p, 12, pseudo, 0, 8)
    pseudo[9] = 6
    put16(pseudo, 10, 20)
    System.arraycopy(p, 20, pseudo, 12, 20)
    put16(p, 36, checksum(pseudo, 0, pseudo.size))
    return p
  }

  private fun u32(b: ByteArray, at: Int): Long =
    (u16(b, at).toLong() shl 16) or u16(b, at + 2).toLong()

  private fun u16(b: ByteArray, at: Int) = ((b[at].toInt() and 0xff) shl 8) or (b[at + 1].toInt() and 0xff)

  private fun put16(b: ByteArray, at: Int, v: Int) {
    b[at] = (v shr 8).toByte()
    b[at + 1] = v.toByte()
  }

  private fun checksum(b: ByteArray, from: Int, len: Int): Int {
    var sum = 0
    var i = from
    while (i < from + len) {
      sum += u16(b, i)
      i += 2
    }
    while (sum shr 16 != 0) sum = (sum and 0xffff) + (sum shr 16)
    return sum.inv() and 0xffff
  }
}
