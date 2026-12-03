package expo.modules.usagetracker

// The small part of IPv4, UDP and DNS the blocker's VPN needs: read a DNS query out of a packet
// from the tunnel, and write a reply packet back. Only queries reach the tunnel (its one route is
// the DNS address it advertises), so nothing else is handled.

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
    val seq = ((packet[ihl + 4].toLong() and 0xff) shl 24) or ((packet[ihl + 5].toLong() and 0xff) shl 16) or
      ((packet[ihl + 6].toLong() and 0xff) shl 8) or (packet[ihl + 7].toLong() and 0xff)
    val p = ByteArray(40)
    p[0] = 0x45
    put16(p, 2, 40)
    p[6] = 0x40
    p[8] = 64
    p[9] = 6
    System.arraycopy(packet, 16, p, 12, 4)
    System.arraycopy(packet, 12, p, 16, 4)
    put16(p, 10, checksum(p, 0, 20))
    // ports swapped; seq 0; ack = their seq + 1; RST + ACK; data offset 5 words.
    System.arraycopy(packet, ihl + 2, p, 20, 2)
    System.arraycopy(packet, ihl, p, 22, 2)
    val ack = (seq + 1) and 0xffffffffL
    p[28] = (ack shr 24).toByte(); p[29] = (ack shr 16).toByte(); p[30] = (ack shr 8).toByte(); p[31] = ack.toByte()
    p[32] = 0x50
    p[33] = 0x14
    // TCP checksum over the pseudo-header and the segment.
    val pseudo = ByteArray(12 + 20)
    System.arraycopy(p, 12, pseudo, 0, 8)
    pseudo[9] = 6
    put16(pseudo, 10, 20)
    System.arraycopy(p, 20, pseudo, 12, 20)
    put16(p, 36, checksum(pseudo, 0, pseudo.size))
    return p
  }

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
