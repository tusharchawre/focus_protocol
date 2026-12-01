# Focus Protocol

Personal, local-first habit + focus tracker for one user. Full product spec: the Claude Doc below (source of truth). `docs/product-spec.md` is an older local copy; don't rely on it.

## Spec
Spec: Claude Doc 16654812-433f-48cc-bc9b-a724e7060f05. Read the relevant section before
starting a phase. When you change behaviour (data model, settings, architecture, tracking
rules), update that section in the doc: re-read it right before editing, edit only that
section, never rewrite the whole doc. Plan, design and roadmap sections are owned by the
design chat — don't edit those, flag conflicts instead.

How tracking works in code (wake, Tail, First Junk, caches): `docs/how-tracking-works.md`.

## Current scope: v1 only
Build only what the spec's Roadmap lists under **v1 · Phone core**. Ignore v2/v3 features (calendar, journal, LLM, Mac sync) unless asked.

## Platform
- Develop and test on the **iOS simulator** for now.
- Android-only tracking (usage events, shutdown/boot) comes later as a Kotlin Expo module.
- Until then, tracking data comes from a **mock data source** behind an interface (`src/tracking/`), so swapping in the real module later changes nothing else.

## Package manager: Bun, always
- Use **bun** for everything: `bun install`, `bun add`, `bun remove`, `bun run`, `bunx` (never npm, npx, yarn or pnpm).
- Expo installs: `bunx expo install <pkg>` so versions match the SDK.
- Commit `bun.lock`; never create `package-lock.json` or `yarn.lock`.

## Stack
- Expo (latest stable SDK) + TypeScript (strict), expo-router for navigation
- expo-sqlite for storage; schema and migrations in `src/db/`
- No backend, no analytics, no network calls; the one exception is expo-updates checking EAS Update for new app code (the release flow in README.md). User data never leaves the phone
- Charts: react-native-svg (keep dependencies minimal)

## Data rules
- Raw events are append-only. Scores, streaks, chill credit, success rate are **computed by queries**, never stored.
- The day runs **11 AM → 4 AM**: day boundary is 4 AM, not midnight. Put this in one helper (`dayOf(timestamp)`) and use it everywhere.

## Design reference (source of truth for UI)
- The redesign (approved 2026-12-02) is the source of truth: the canvas at claude.ai/artifact/P5yjHgAPPRq7dTKTFP3j8J (Today, Habits, Blocking, Journal, Review, Activity, Settings, New habit, Focus session, Mac wide window). Read the page's artboard before changing a screen. `design/` holds the older mockups (PNGs in `design/png/`, HTML in `design/screens/`, `design/README.md`); where they differ, the redesign wins.
- Every screen must match its mockup. Take values from the HTML, not from memory or the PNG.
- After building a screen, screenshot the simulator (`xcrun simctl io booted screenshot`) and compare with the PNG; fix gaps before calling it done.
- When the spec and a mockup disagree: the **spec wins on behaviour**, the **mockup wins on look**.
- Today's top card: **FIRST JUNK** time and app (the first Junk use after waking, not first phone-on; calls and hotspot don't count), Timeline and stats. Data only, no verdict badge: Earned / Slip / Clean / Unknown lives in the Activity sheet.

## Design tokens (match exactly)
- Background `#000000` · Card `#161616` + 1px border `#262626` · Chip `#1F1F1F` + border `#333`
- Corners (`radius` in `src/ui/tokens.ts`): cards, buttons, fields 12 · selected part of a switch 9 · chips 8 · app/site logos 9 (rounded squares) · sheets 16. No pills except the bottom tab bar; round only for dots, rings, progress and day bars. Fewer boxes: sections sit on the page with dividers where a card adds nothing
- Text `#F5F5F5` · Muted `#8E8E93` · Good `#3DD26B` · Off-task/missed `#FF9F43` · Action `#5B9BF5`
- Fonts: Instrument Serif (headings, big numbers, timers), Instrument Sans (everything else) via expo-font, loaded from `assets/fonts` (overlaps merged by `scripts/fix-fonts.py`; the Google Fonts originals fill in d/e/4 at small sizes on Android)
- Touch targets ≥ 44px; small labels uppercase with 1.2 letter-spacing; no emoji

## Working style
- One phase at a time; stop and summarize when a phase is done.
- Small, reviewable commits with clear messages.
- Standard, well-known packages that a fix or feature needs (Expo SDK modules, Software Mansion libs, react-native-keyboard-controller and the like): install with `bunx expo install` and use them, no need to ask. Mention them in the summary. Ask only for unusual, heavy or niche dependencies.
- Keep components small; screens in `src/app/`, shared UI in `src/ui/`, logic in `src/`.
