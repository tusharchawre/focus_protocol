import { useFonts } from 'expo-font';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as NavigationBar from 'expo-navigation-bar';
import { SQLiteProvider } from 'expo-sqlite';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { type ReactNode, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { BootSplash } from '@/components/boot-splash';
import { useMacSync } from '@/sync/use-mac-sync';
import { DATABASE_NAME, migrate } from '@/db/migrate';
import { useDailyBackup } from '@/db/use-daily-backup';
import { MockModeProvider } from '@/tracking/mock-mode';
import { cleanupMockDatabases, type MockMode, readMockMode } from '@/tracking/mode';
import { TrackingProvider } from '@/tracking/provider';
import { SettingsProvider } from '@/settings/provider';
import { colors } from '@/ui';

SplashScreen.preventAutoHideAsync();

// Black behind everything (transitions, keyboard, the transparent Android nav bar), light
// system buttons on Android.
SystemUI.setBackgroundColorAsync(colors.background);
if (Platform.OS === 'android') NavigationBar.setStyle('light');

export const unstable_settings = {
  anchor: '(tabs)',
};

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.background,
    card: colors.background,
  },
};

export default function RootLayout() {
  // Local copies with overlapping outlines merged (scripts/fix-fonts.py); the Google Fonts
  // originals render with filled-in d, e and 4 on some Android phones.
  const [fontsLoaded, fontError] = useFonts({
    InstrumentSans_400Regular: require('../../assets/fonts/InstrumentSans_400Regular.ttf'),
    InstrumentSans_500Medium: require('../../assets/fonts/InstrumentSans_500Medium.ttf'),
    InstrumentSans_600SemiBold: require('../../assets/fonts/InstrumentSans_600SemiBold.ttf'),
    InstrumentSans_700Bold: require('../../assets/fonts/InstrumentSans_700Bold.ttf'),
    InstrumentSerif_400Regular: require('../../assets/fonts/InstrumentSerif_400Regular.ttf'),
    InstrumentSerif_400Regular_Italic: require('../../assets/fonts/InstrumentSerif_400Regular_Italic.ttf'),
  });
  const ready = fontsLoaded || !!fontError;
  // Mock tracking runs on a scratch copy of the database; changing it reopens the app there.
  const [mockMode, setMockMode] = useState(readMockMode);
  useEffect(() => cleanupMockDatabases(mockMode?.database ?? null), [mockMode]);

  return (
    <View style={styles.root}>
      {/* The app mounts once the fonts are in; the boot splash is up from the first frame and
          hides the native splash under it (same ring, same place), then covers the load. */}
      {ready ? <App mockMode={mockMode} setMockMode={setMockMode} /> : null}
      <BootSplash onFirstFrame={hideNativeSplash} />
    </View>
  );
}

let nativeSplashHidden: Promise<void> | null = null;
/** Hides the native splash once; resolves when it's gone (or failed to hide). */
function hideNativeSplash() {
  nativeSplashHidden ??= SplashScreen.hideAsync().then(
    () => undefined,
    () => undefined,
  );
  return nativeSplashHidden;
}

function App({
  mockMode,
  setMockMode,
}: {
  mockMode: MockMode | null;
  setMockMode: (mode: MockMode | null) => void;
}) {
  const databaseName = mockMode?.database ?? DATABASE_NAME;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <WindowInsets>
        <KeyboardProvider>
          <ThemeProvider value={theme}>
            <StatusBar style="light" />
            <MockModeProvider value={{ mode: mockMode, setMode: setMockMode }}>
              <SQLiteProvider
                key={databaseName}
                databaseName={databaseName}
                // A connection of our own: after a JS reload, the shared one expo-sqlite caches by
                // name can belong to the old runtime and be freed under us ("already released").
                options={{ useNewConnection: true }}
                onInit={migrate}>
                <MacSync />
                <SettingsProvider>
                  <TrackingProvider>
                    {mockMode ? null : <DailyBackup />}
                    <Stack
                      screenOptions={{
                        headerShown: false,
                        // Pushed screens slide in from the right on both platforms; iOS can swipe
                        // back from anywhere on the screen.
                        animation: 'slide_from_right',
                        gestureEnabled: true,
                        fullScreenGestureEnabled: true,
                        contentStyle: { backgroundColor: colors.background },
                        headerBackTitle: 'Back',
                        headerStyle: { backgroundColor: colors.background },
                        headerShadowVisible: false,
                        headerTintColor: colors.text,
                      }}>
                      <Stack.Screen name="(tabs)" />
                      <Stack.Screen name="add-habit" />
                      <Stack.Screen name="session" />
                      <Stack.Screen name="log-session" />
                      <Stack.Screen
                        name="protocols"
                        options={{
                          headerShown: true,
                          title: '',
                          headerTransparent: false,
                          // Rows swipe right to mark kept; going back is an edge swipe only here.
                          fullScreenGestureEnabled: false,
                        }}
                      />
                      <Stack.Screen name="settings" options={{ headerShown: true, title: '' }} />
                      <Stack.Screen name="import" options={{ headerShown: true, title: '' }} />
                      <Stack.Screen name="app-tags" options={{ headerShown: true, title: '' }} />
                      <Stack.Screen name="blocking" options={{ headerShown: true, title: '' }} />
                      <Stack.Screen name="mac" options={{ headerShown: true, title: '' }} />
                      <Stack.Screen
                        name="day-report"
                        options={{
                          // A native bottom sheet on both platforms, nearly full height.
                          presentation: 'formSheet',
                          sheetAllowedDetents: [0.92],
                          sheetGrabberVisible: true,
                          sheetCornerRadius: 28,
                          contentStyle: { backgroundColor: colors.card },
                        }}
                      />
                      <Stack.Screen
                        name="manage-habits"
                        options={{ headerShown: true, title: '' }}
                      />
                      <Stack.Screen
                        name="ui-kit"
                        options={{ headerShown: true, title: 'UI kit' }}
                      />
                    </Stack>
                  </TrackingProvider>
                </SettingsProvider>
              </SQLiteProvider>
            </MockModeProvider>
          </ThemeProvider>
        </KeyboardProvider>
      </WindowInsets>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
});

/** Runs inside the DB + settings providers. */
function DailyBackup() {
  useDailyBackup();
  return null;
}

/** Sync with the paired Mac while the app is open (src/sync/use-mac-sync.ts). */
function MacSync() {
  useMacSync();
  return null;
}

/** The Mac window's title bar is see-through with the close/minimise buttons over the page:
 *  screens keep clear of it the way they keep clear of a phone's status bar. */
const MAC_TITLE_BAR = 30;

function WindowInsets({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  if (Platform.OS !== 'web') return children;
  return (
    <SafeAreaInsetsContext.Provider value={{ ...insets, top: Math.max(insets.top, MAC_TITLE_BAR) }}>
      {children}
    </SafeAreaInsetsContext.Provider>
  );
}
