import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, layout } from './tokens';

type ScreenProps = {
  children: ReactNode;
  contentStyle?: ViewStyle;
  /** Shown below a stack header, which already covers the status bar. */
  underHeader?: boolean;
};

/** How far below the status bar the fade reaches. */
const FADE_BELOW_STATUS_BAR = 16;

export function Screen({ children, contentStyle, underHeader = false }: ScreenProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.root}
        // iOS insets the content for the status bar and native tab bar.
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          Platform.OS !== 'ios' &&
            !underHeader && { paddingTop: insets.top + layout.screenPaddingTop },
          contentStyle,
        ]}>
        {children}
      </ScrollView>
      {/* Content scrolling up fades out under the clock instead of running into it. */}
      {underHeader ? null : (
        <LinearGradient
          pointerEvents="none"
          colors={[colors.background, `${colors.background}CC`, `${colors.background}00`]}
          locations={[0, 0.6, 1]}
          style={[styles.fade, { height: insets.top + FADE_BELOW_STATUS_BAR }]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingTop: layout.screenPaddingTop,
    paddingHorizontal: layout.screenPaddingX,
    paddingBottom: 24,
    gap: 12,
  },
  fade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
});
