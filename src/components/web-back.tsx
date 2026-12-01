// The Mac window's header for pushed screens: a slim bar with Back, lined up with the screen's
// column (the stack's own header is tall and puts the arrow at the window's far edge). The
// window can open straight on a screen (Pair your phone… opens /mac), with nothing behind it to
// go back to: then Back means Today.
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ChevronLeftIcon, COLUMN, colors, Text, useWindowShape } from '@/ui';

export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

export function WebHeader() {
  const shape = useWindowShape();
  return (
    <View style={styles.bar}>
      <View style={[styles.inner, { maxWidth: COLUMN[shape] }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={goBack}
          style={({ hovered }) => [styles.back, hovered && styles.hovered]}>
          <ChevronLeftIcon color={colors.text} size={18} />
          <Text size={15}>Back</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { height: 52, justifyContent: 'center', backgroundColor: colors.background },
  inner: { width: '100%', alignSelf: 'center', paddingHorizontal: 12 },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    height: 36,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 10,
  },
  hovered: { backgroundColor: colors.chip },
});
