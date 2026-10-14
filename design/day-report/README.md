# Day report: Today card + sheet (replaces "First chill")
PNGs are the source of truth; `screens/*.html` hold the exact pixel values. All numbers are computed on the phone from `device_event` + focus sessions. Nothing new is stored.

## Card (16, 17): data only, no verdict, no badge
- FIRST JUNK time + app. Right side: focus minutes before it, and the delta vs the 7-day average first-junk time (later = good).
- Hourly stacked bars: 24 bars from day start (4 AM), height = minutes used that hour (0–60), stacked Focus / Call-hotspot / Other apps / Junk. White line = first junk. Dashed line = 7-day avg first junk.
- Stats row: Focus, Junk, Screen, Pickups with deltas vs the 7-day avg. The arrow shows direction; green/orange shows better/worse.
- Before any junk: "None yet", focus so far, phone-on duration, bars only up to now, and a line computed from the last 14 days (avg Junk total on days first junk was after vs before 1 PM).
- States: no focus logged (+ "Log work I did before X"), no data, permission (Grant access), iPhone (focus only), loading.

## Sheet (18): "Where today went"
1. The verdict lives HERE only ("Work came first." / "Play came first."), with the numbers that decided it.
2. 2×3 stat grid with deltas.
3. Minutes per hour (same chart as the card).
4. Scatter, 14 days: first-junk time (x) vs that day's Junk total (y). Dashed 1 PM line; orange/green lines = average before/after. Today is a ringed dot.
5. Heatmap, 8 days × 24 h of Junk minutes (orange, opacity by minutes, capped at 45). Bracket + line for the biggest cluster (computed).
6. How Junk happens: session-length buckets (<1, 1–5, 5–15, 15+ min) with count and minutes. "Opened right before Junk" = the previous foreground app before each junk session start (or "Fresh unlock" if the screen was off).
7. Apps table: today, opens, vs 7-day avg, class as coloured text.
8. Chill credit ledger: earned, spent outside the Free block, not counted, balance.
9. Last 7 days table: first junk, focus before (green if ≥ 60m, which is the setting), Junk, Screen, + avg row.
10. Utility lines, neutral blue, "not judged".

Every insight sentence is generated from the numbers; never hardcode the copy. Hide an insight when there's not enough data (e.g. < 5 days on either side of 1 PM).
Use tabular numbers everywhere. Charts: react-native-svg rects/lines/circles only.
