import { useFonts } from 'expo-font';
import { DarkTheme, type Href, router, Stack, ThemeProvider } from 'expo-router';
import * as NavigationBar from 'expo-navigation-bar';
import { SQLiteProvider } from 'expo-sqlite';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { BootSplash } from '@/components/boot-splash';
import { SyncBar } from '@/components/sync-bar';
import { WebHeader } from '@/components/web-back';
import { goBack } from '@/navigation';
import { useMacSync } from '@/sync/use-mac-sync';
import { DATABASE_NAME, migrate } from '@/db/migrate';
import { useDailyBackup } from '@/db/use-daily-backup';
import { MockModeProvider } from '@/tracking/mock-mode';
import { cleanupMockDatabases, type MockMode, readMockMode } from '@/tracking/mode';
import { TrackingProvider } from '@/tracking/provider';
import { SettingsProvider } from '@/settings/provider';
import { COLUMN, colors, DialogHost, radius, useWindowShape } from '@/ui';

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
  // The Mac app's menus (⌘1–4, ⌘, and ⌘[) call these from Swift.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    (window as { fp?: unknown }).fp = {
      go: (path: string) => router.navigate(path as Href),
      back: () => goBack(),
    };
  }, []);
  // The Mac window: each pushed screen in a centred column (the tabs lay out their own).
  const shape = useWindowShape();
  const column =
    Platform.OS === 'web'
      ? ({ width: '100%', maxWidth: COLUMN[shape], alignSelf: 'center' } as const)
      : null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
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
                      // The Mac window has no swipe back: every pushed screen gets a back arrow.
                      headerShown: Platform.OS === 'web',
                      title: '',
                      // Pushed screens slide in from the right on both platforms; iOS can swipe
                      // back from anywhere on the screen.
                      animation: 'slide_from_right',
                      gestureEnabled: true,
                      fullScreenGestureEnabled: true,
                      contentStyle: { backgroundColor: colors.background, ...column },
                      headerBackTitle: 'Back',
                      headerStyle: { backgroundColor: colors.background },
                      headerShadowVisible: false,
                      headerTintColor: colors.text,
                      header: Platform.OS === 'web' ? () => <WebHeader /> : undefined,
                    }}>
                    <Stack.Screen
                      name="(tabs)"
                      options={{
                        headerShown: false,
                        contentStyle: { backgroundColor: colors.background },
                      }}
                    />
                    {/* These have their own Cancel or back, on the Mac too. */}
                    <Stack.Screen name="add-habit" options={{ headerShown: false }} />
                    <Stack.Screen name="session" options={{ headerShown: false }} />
                    <Stack.Screen name="log-session" options={{ headerShown: false }} />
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
                    <Stack.Screen name="pageos" options={{ headerShown: true, title: '' }} />
                    <Stack.Screen
                      name="day-report"
                      options={{
                        // A native bottom sheet on both platforms, nearly full height. The Mac
                        // window: a page with a back arrow (there's no sheet to swipe down).
                        presentation: Platform.OS === 'web' ? 'card' : 'formSheet',
                        sheetAllowedDetents: [0.92],
                        sheetGrabberVisible: true,
                        sheetCornerRadius: radius.sheet,
                        // The Mac shows it as a page: black like the others, not the phone sheet's grey.
                        contentStyle: {
                          backgroundColor: Platform.OS === 'web' ? colors.background : colors.card,
                          ...column,
                        },
                      }}
                    />
                    <Stack.Screen name="manage-habits" options={{ headerShown: true, title: '' }} />
                    <Stack.Screen name="ui-kit" options={{ headerShown: true, title: 'UI kit' }} />
                  </Stack>
                  <SyncBar />
                  <DialogHost />
                </TrackingProvider>
              </SettingsProvider>
            </SQLiteProvider>
          </MockModeProvider>
        </ThemeProvider>
      </KeyboardProvider>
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
