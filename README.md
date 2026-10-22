# Focus Protocol

Personal, local-first habit and focus tracker. Expo + TypeScript + SQLite, no backend.

- Spec: `docs/product-spec.md`
- Mockups: `design/`
- Working rules: `CLAUDE.md`

```bash
bun install
bunx expo start      # open in Expo Go
bun test             # unit tests
bunx tsc --noEmit    # typecheck
bunx expo lint
```

## Release (Android)

The daily app is the `preview` build: an APK with the JS bundled, no dev server needed. It's
signed with the same EAS keystore as the dev build (one set of credentials for
`com.tushar.focusprotocol`), so it installs over it and keeps the data.

```bash
bunx eas-cli build -p android --profile preview      # a new APK (native changes)
bunx eas-cli update --channel preview -m "what changed"   # JS-only changes, no new APK
```

- **JS-only changes** (screens, logic, styles) ship with `eas update`: the app picks them up on
  its next launch or two.
- **Native changes** need a new APK: a new or upgraded package with native code, `app.json`
  (icon, splash, permissions, plugins), or `modules/usage-tracker`. Bump `version` in `app.json`
  with them: updates are matched to builds by app version (`runtimeVersion: appVersion`), so an
  update made after a native change never reaches an APK that lacks it.
- Before a native change, back up from Settings › Backup.
- Real data check: pull the phone's database
  (`adb exec-out run-as com.tushar.focusprotocol cat files/SQLite/focus-protocol.db > db`, and the
  `-wal` beside it) and run `bun scripts/check-db.ts db`.
