# Design reference

These are the approved mockups. **The app must look like them.** They are the source of truth for UI; the spec describes behaviour.

- `png/` — rendered screenshots at 390×844 (2x). Look at these first.
- `screens/` — the HTML for each screen with exact inline styles: every colour, size, radius, gap and font is in there. Read the HTML for exact values; never guess from the PNG.
- `screens/fonts/` — Instrument Sans + Instrument Serif files (load them with expo-font).

| File | Screen | v1? |
| --- | --- | --- |
| 01-today | Today (tab) | yes |
| 02-habits | Habits (tab) | yes |
| 03-add-habit | Add habit | yes |
| 04-live-session | Live session | yes |
| 05-phone-on-check | Phone-on check | v2 |
| 06-week-planner | Week planner (tab: Plan) | v2 |
| 07-plan-vs-reality | Plan vs reality | v2 |
| 08-journal | Journal (tab) | v2 |
| 09-mess-up-recovery | Mess-up recovery | v2 |
| 10-weekly-review | Weekly review (tab: Review) | v2 |

## Translating HTML to React Native

- Build a small UI kit in `src/ui/` first: `Screen`, `Card`, `Chip`, `Label` (small uppercase), `BigNumber` (Instrument Serif + muted unit), `Button` (primary / secondary), `ProgressBar`, `SegmentedBar`, `TabBar`. Screens are composed only from these.
- Map CSS one to one: `padding`, `gap`, `borderRadius`, `borderWidth/Color`, `fontSize`, `letterSpacing`, `lineHeight` (convert multipliers to px: 1.1 × 34 = 37).
- `font-weight` with custom fonts: register each weight as its own family name (`InstrumentSans-600`) and pick by name; RN won't synthesize weights reliably.
- `999px` radius → a large number like 999. `flex-grow:1` → `flex: 1`.
- Layout widths in the HTML are for a 390pt-wide phone; use flex, not fixed widths, so it works on other sizes.
- Text in mockups is sample data; wire it to real data, keep the formatting (e.g. "1:40" big + " PM" small muted).
- When done with a screen, take a simulator screenshot and compare it side by side with `png/`. Fix differences before moving on.
