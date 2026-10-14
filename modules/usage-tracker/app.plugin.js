// Adds what the usage tracker needs to the Android manifest at prebuild:
// - PACKAGE_USAGE_STATS (granted by the user in Settings → Usage access, not at runtime)
// - package visibility for launcher apps, so labels and icons resolve on Android 11+.
//   A <queries> intent for MAIN/LAUNCHER is the narrowest option that covers every app that
//   can show up in usage events with a home-screen entry; QUERY_ALL_PACKAGES isn't needed.
const { withAndroidManifest } = require('expo/config-plugins');

const USAGE_STATS = 'android.permission.PACKAGE_USAGE_STATS';

function withUsageTracker(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] || 'http://schemas.android.com/tools';

    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const permissions = manifest['uses-permission'];
    if (!permissions.some((p) => p.$['android:name'] === USAGE_STATS)) {
      permissions.push({
        $: { 'android:name': USAGE_STATS, 'tools:ignore': 'ProtectedPermissions' },
      });
    }

    manifest.queries = manifest.queries || [];
    const hasLauncherQuery = manifest.queries.some((q) =>
      (q.intent || []).some((intent) =>
        (intent.category || []).some(
          (c) => c.$['android:name'] === 'android.intent.category.LAUNCHER',
        ),
      ),
    );
    if (!hasLauncherQuery) {
      const launcher = {
        action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
        category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
      };
      // One <queries> element: add to the existing one if another plugin made it.
      if (manifest.queries.length === 0) manifest.queries.push({ intent: [launcher] });
      else manifest.queries[0].intent = [...(manifest.queries[0].intent || []), launcher];
    }
    return config;
  });
}

module.exports = withUsageTracker;
