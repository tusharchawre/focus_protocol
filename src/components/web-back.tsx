// The Mac window's back arrow. The window can open straight on a screen (Pair your phone… opens
// /mac), with nothing behind it to go back to: then back means Today.
import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { ChevronLeftIcon, colors } from '@/ui';

export function WebBack() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={8}
      style={styles.button}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
      <ChevronLeftIcon color={colors.text} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
});
