// Builds "Focus Protocol.app": the app's web build (the window), the server compiled to one binary
// (no Bun needed to run it) and the Swift shell (app/main.swift) that keeps the server running,
// opens the window and starts at login.
// `bun build-app.ts` builds into mac/build/; `bun build-app.ts --install` also copies it to
// ~/Applications and opens it.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const APP_NAME = 'Focus Protocol';
const BUNDLE_ID = 'com.tushar.focusprotocol.mac';
const EXECUTABLE = 'FocusProtocol';
const dir = import.meta.dir;
const root = join(dir, '..');
const build = join(dir, 'build');
const app = join(build, `${APP_NAME}.app`);
const resources = join(app, 'Contents', 'Resources');

function run(cmd: string[], cwd = dir) {
  const res = Bun.spawnSync(cmd, { stdout: 'inherit', stderr: 'inherit', cwd });
  if (res.exitCode !== 0) {
    console.error(`Failed: ${cmd.join(' ')}`);
    process.exit(1);
  }
}

const version = (await Bun.file(join(root, 'app.json')).json()).expo.version as string;

// 1. The window: this app's web build (expo-sqlite swapped for the server, see metro.config.js).
rmSync(join(build, 'web'), { recursive: true, force: true });
run(['bunx', 'expo', 'export', '-p', 'web', '--output-dir', join(build, 'web')], root);

rmSync(app, { recursive: true, force: true });
mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
mkdirSync(resources, { recursive: true });
cpSync(join(build, 'web'), join(resources, 'web'), { recursive: true });
// The block page's fonts (the app's own).
mkdirSync(join(resources, 'fonts'), { recursive: true });
for (const font of ['InstrumentSerif_400Regular.ttf', 'InstrumentSans_400Regular.ttf']) {
  cpSync(join(root, 'assets', 'fonts', font), join(resources, 'fonts', font));
}

// 2. The server, one binary.
run([
  'bun',
  'build',
  '--compile',
  '--minify',
  'server.ts',
  '--outfile',
  join(resources, 'focus-protocol-server'),
]);

// 3. The icon, from the app's own (assets/brand/icon.png).
const iconset = join(build, 'AppIcon.iconset');
rmSync(iconset, { recursive: true, force: true });
mkdirSync(iconset, { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const px = String(size * scale);
    const name = scale === 1 ? `icon_${size}x${size}.png` : `icon_${size}x${size}@2x.png`;
    run([
      'sips',
      '-z',
      px,
      px,
      join(root, 'assets', 'brand', 'icon.png'),
      '--out',
      join(iconset, name),
    ]);
  }
}
run(['iconutil', '-c', 'icns', iconset, '-o', join(resources, 'AppIcon.icns')]);

// 4. The shell.
run([
  'swiftc',
  '-O',
  '-target',
  'arm64-apple-macos13.0',
  'app/main.swift',
  '-o',
  join(app, 'Contents', 'MacOS', EXECUTABLE),
]);

writeFileSync(
  join(app, 'Contents', 'Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${APP_NAME}</string>
  <key>CFBundleDisplayName</key><string>${APP_NAME}</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleExecutable</key><string>${EXECUTABLE}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>NSAppleEventsUsageDescription</key><string>Focus Protocol reads the address in your browser to count and block sites, and sends a blocked tab to its block page.</string>
</dict>
</plist>
`,
);

// Ad-hoc signature: enough for this Mac (login items need a stable identity).
run(['codesign', '--force', '--deep', '--sign', '-', '--identifier', BUNDLE_ID, app]);
console.log(`Built ${app}`);

if (process.argv.includes('--install')) {
  const dest = join(homedir(), 'Applications', `${APP_NAME}.app`);
  Bun.spawnSync(['pkill', '-x', EXECUTABLE]);
  Bun.spawnSync(['pkill', '-x', 'focus-protocol-server']);
  Bun.sleepSync(1000);
  mkdirSync(join(homedir(), 'Applications'), { recursive: true });
  rmSync(dest, { recursive: true, force: true });
  cpSync(app, dest, { recursive: true, verbatimSymlinks: true });
  Bun.sleepSync(500);
  run(['open', dest]);
  console.log(`Installed ${dest}. It opens a window and sits in the menu bar; it starts at login.`);
}
