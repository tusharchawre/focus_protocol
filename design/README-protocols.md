# Protocols (mockup 11): swipe to mark

- No buttons. Swipe a row right = kept, left = missed. The background colour + label ("Release to mark kept") shows under the row while dragging; past ~40% width it commits with a haptic.
- Tap a row = cycle kept → missed → clear (fallback, and the VoiceOver path).
- Accessibility: expose accessibilityActions "Mark kept", "Mark missed", "Clear" on each row.
- After every mark: undo toast at the bottom for ~4 s.
- Status chip on the right of marked rows: Kept (green, check) / Missed (orange outline, dash). Unmarked rows show nothing on the right (no hint text; single user knows the gesture).
- Missed rows get a quiet inline "One small fix so it doesn't repeat → Repair" line (opens Mess-up recovery).
- Swipe must not fight vertical scrolling: only start the horizontal gesture after a clear horizontal intent (react-native-gesture-handler activeOffsetX ±16, failOffsetY ±12).
