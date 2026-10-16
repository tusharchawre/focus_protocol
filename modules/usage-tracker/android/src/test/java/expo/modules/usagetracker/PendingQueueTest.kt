package expo.modules.usagetracker

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test

/** Not Junk taps from the nudge wait in this queue until JS has saved them. */
class PendingQueueTest {
  private fun apps(json: String) = JSONArray(json).let { a -> (0 until a.length()).map { a.getJSONObject(it).getString("app") } }

  @Test
  fun ackDropsOnlyWhatWasSaved() {
    var q = PendingQueue.add("[]", PendingNotJunk("2026-10-16", "ig", 1L))
    q = PendingQueue.add(q, PendingNotJunk("2026-10-16", "yt", 2L))
    // JS saved the first; a third tap arrived meanwhile.
    q = PendingQueue.add(q, PendingNotJunk("2026-10-16", "reddit", 3L))
    q = PendingQueue.ack(q, 1)
    assertEquals(listOf("yt", "reddit"), apps(q))
    assertEquals(listOf<String>(), apps(PendingQueue.ack(q, 5)))
  }

  @Test
  fun aBrokenListStartsOver() {
    assertEquals(listOf("ig"), apps(PendingQueue.add("not json", PendingNotJunk("d", "ig", 1L))))
    assertEquals("[]", PendingQueue.ack("not json", 1))
  }
}
