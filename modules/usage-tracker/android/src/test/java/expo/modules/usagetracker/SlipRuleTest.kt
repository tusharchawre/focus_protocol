package expo.modules.usagetracker

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * The Kotlin half of the parity test: the same cases as src/tracking/slip-rule.test.ts
 * (modules/usage-tracker/slip-cases.json), so the watcher and the app can't drift apart.
 */
class SlipRuleTest {
  private val cases = JSONObject(File("../slip-cases.json").readText())

  private fun focusOf(array: JSONArray) = (0 until array.length()).map {
    val f = array.getJSONObject(it)
    FocusSpan(f.getLong("end"), f.getInt("minutes"))
  }

  @Test
  fun slipRuleMatchesJs() {
    val list = cases.getJSONArray("wouldSlip")
    for (i in 0 until list.length()) {
      val c = list.getJSONObject(i)
      val actual = SlipRule.wouldSlip(
        c.getLong("junkStart"),
        c.getLong("wakeAt"),
        focusOf(c.getJSONArray("focus")),
        c.getInt("focusMinutesBeforeChill"),
        c.getInt("earnedAfterWakeMin"),
      )
      assertEquals(c.getString("name"), c.getBoolean("expected"), actual)
    }
  }

  @Test
  fun nudgeDecisionMatchesJs() {
    val list = cases.getJSONArray("nudgeDecision")
    for (i in 0 until list.length()) {
      val c = list.getJSONObject(i)
      val o = c.getJSONObject("input")
      val blocks = o.getJSONArray("freeBlocks")
      val input = NudgeInput(
        now = o.getLong("now"),
        isJunk = o.getBoolean("isJunk"),
        isBrowser = o.getBoolean("isBrowser"),
        sessionStart = o.getLong("sessionStart"),
        graceMin = o.getInt("graceMin"),
        dayStart = o.getLong("dayStart"),
        dayEnd = o.getLong("dayEnd"),
        wakeAt = if (o.isNull("wakeAt")) null else o.getLong("wakeAt"),
        assumedWakeAt = o.getLong("assumedWakeAt"),
        freeBlocks = (0 until blocks.length()).map {
          Block(blocks.getJSONObject(it).getLong("start"), blocks.getJSONObject(it).getLong("end"))
        },
        inCall = o.getBoolean("inCall"),
        dayType = o.getString("dayType"),
        decided = o.getBoolean("decided"),
        focus = focusOf(o.getJSONArray("focus")),
        focusMinutesBeforeChill = o.getInt("focusMinutesBeforeChill"),
        earnedAfterWakeMin = o.getInt("earnedAfterWakeMin"),
      )
      assertEquals(c.getString("name"), c.getString("expected").uppercase(), SlipRule.decide(input).name)
    }
  }

  @Test
  fun dayClockMatchesTheAppsDay() {
    val clock = DayClock("UTC", 4)
    assertEquals("2026-10-15", clock.dayOf(java.time.Instant.parse("2026-10-16T03:59:00Z").toEpochMilli()))
    assertEquals("2026-10-16", clock.dayOf(java.time.Instant.parse("2026-10-16T04:00:00Z").toEpochMilli()))
    // 00:30 belongs to the day before the date it falls on.
    assertEquals(
      java.time.Instant.parse("2026-10-17T00:30:00Z").toEpochMilli(),
      clock.timeOn("2026-10-16", "00:30"),
    )
    assertEquals(
      listOf(
        Block(
          java.time.Instant.parse("2026-10-17T00:00:00Z").toEpochMilli(),
          java.time.Instant.parse("2026-10-17T02:00:00Z").toEpochMilli(),
        ),
      ),
      clock.rangeInDay("2026-10-16", "00:00", "02:00"),
    )
  }
}
