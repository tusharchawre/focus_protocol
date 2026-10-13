import {
  InstrumentSans_400Regular,
  InstrumentSans_500Medium,
  InstrumentSans_600SemiBold,
  InstrumentSans_700Bold,
} from '@expo-google-fonts/instrument-sans';
import {
  InstrumentSerif_400Regular,
  InstrumentSerif_400Regular_Italic,
} from '@expo-google-fonts/instrument-serif';
import { useFonts } from 'expo-font';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { DATABASE_NAME, migrate } from '@/db/migrate';
import { SettingsProvider } from '@/settings/provider';
import { colors } from '@/ui';

SplashScreen.preventAutoHideAsync();

export const unstable_settings = {
  anchor: '(tabs)',
};

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: colors.background, card: colors.background },
};

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    InstrumentSans_400Regular,
    InstrumentSans_500Medium,
    InstrumentSans_600SemiBold,
    InstrumentSans_700Bold,
    InstrumentSerif_400Regular,
    InstrumentSerif_400Regular_Italic,
  });
  const ready = fontsLoaded || !!fontError;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={theme}>
        <StatusBar style="light" />
        <SQLiteProvider databaseName={DATABASE_NAME} onInit={migrate}>
          <SettingsProvider>
            <Stack
              screenOptions={{
                headerShown: false,
                headerBackTitle: 'Back',
                headerStyle: { backgroundColor: colors.background },
                headerShadowVisible: false,
                headerTintColor: colors.text,
              }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="add-habit" options={{ presentation: 'modal' }} />
              <Stack.Screen name="session" />
              <Stack.Screen name="log-session" options={{ presentation: 'modal' }} />
              <Stack.Screen
                name="protocols"
                options={{ headerShown: true, title: '', headerTransparent: false }}
              />
              <Stack.Screen name="recovery" options={{ headerShown: true, title: '' }} />
              <Stack.Screen name="ui-kit" options={{ headerShown: true, title: 'UI kit' }} />
            </Stack>
          </SettingsProvider>
        </SQLiteProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
