package expo.modules.usagetracker

import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/**
 * The app's logical day on the native side, matching src/time.ts: a day runs from the boundary
 * hour (04:00) to the next; a time before the boundary ("00:30") falls on the next date.
 */
class DayClock(timeZone: String, private val boundaryHour: Int) {
  private val zone: TimeZone = TimeZone.getTimeZone(timeZone)

  private fun calendar(): Calendar = Calendar.getInstance(zone, Locale.US)

  /** "2026-10-16" for the logical day `now` falls in. */
  fun dayOf(now: Long): String {
    val c = calendar().apply { timeInMillis = now }
    if (c.get(Calendar.HOUR_OF_DAY) < boundaryHour) c.add(Calendar.DAY_OF_MONTH, -1)
    return format(c)
  }

  /** Start of `day` (its boundary). */
  fun dayStart(day: String): Long = at(day, boundaryHour * 60, nextDate = false)

  fun dayEnd(day: String): Long = at(day, boundaryHour * 60, nextDate = true)

  /** "13:40" on `day`; a time before the boundary is on the next date (it's still that day). */
  fun timeOn(day: String, time: String): Long {
    val minutes = parseMinutes(time)
    return at(day, minutes, nextDate = minutes < boundaryHour * 60)
  }

  /** "13:40" on the day `offset` days from `day` (timestampAt(addDays(day, offset), time)). */
  fun timeOnDate(day: String, offset: Int, time: String): Long = timeOn(addDays(day, offset), time)

  fun addDays(day: String, days: Int): String {
    val (y, m, d) = day.split("-").map { it.toInt() }
    val c = calendar().apply {
      clear()
      set(y, m - 1, d, 12, 0, 0)
      add(Calendar.DAY_OF_MONTH, days)
    }
    return format(c)
  }

  /** A daily range as pieces inside `day`, like rangeInDay in derive.ts. */
  fun rangeInDay(day: String, start: String, end: String): List<Block> {
    val dayStart = dayStart(day)
    val dayEnd = dayEnd(day)
    val from = timeOn(day, start)
    // A range ending on the boundary ends with the day.
    val to = if (parseMinutes(end) == boundaryHour * 60) dayEnd else timeOn(day, end)
    if (from < to) return listOf(Block(from, to))
    return listOf(Block(dayStart, to), Block(from, dayEnd)).filter { it.end > it.start }
  }

  /** "13:40" for a timestamp. */
  fun clock(ts: Long): String {
    val c = calendar().apply { timeInMillis = ts }
    return String.format(Locale.US, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE))
  }

  private fun at(day: String, minutes: Int, nextDate: Boolean): Long {
    val (y, m, d) = day.split("-").map { it.toInt() }
    val c = calendar().apply {
      clear()
      set(y, m - 1, d, minutes / 60, minutes % 60, 0)
      if (nextDate) add(Calendar.DAY_OF_MONTH, 1)
    }
    return c.timeInMillis
  }

  private fun format(c: Calendar) = String.format(
    Locale.US, "%04d-%02d-%02d",
    c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH),
  )

  private fun parseMinutes(time: String): Int {
    val (h, m) = time.split(":").map { it.toInt() }
    return h * 60 + m
  }
}
