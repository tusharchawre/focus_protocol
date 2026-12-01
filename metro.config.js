// Expo's default Metro config, plus one swap for the Mac app's web build: on web, expo-sqlite
// resolves to src/db/remote-sqlite.tsx, which sends the same SQL to the Mac's local server.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const config = getDefaultConfig(__dirname);
const remoteSqlite = path.resolve(__dirname, 'src/db/remote-sqlite.tsx');

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && moduleName === 'expo-sqlite') {
    return { type: 'sourceFile', filePath: remoteSqlite };
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
