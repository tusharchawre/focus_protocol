// The floating tab bar, built from expo-router's headless tabs: on Android (instead of the
// stock bottom navigation) and in the Mac window (where native tabs render as a pill at the top).
// Tall: a centred column with the floating bar at the bottom; wide (the Mac): a sidebar, with the
// screen in a centred column beside it. iOS keeps its native tab bar.
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from 'expo-router/ui';
import type { ComponentType } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { COLUMN, colors, fonts, haptic, useWindowShape } from '@/ui';

type IconProps = { color: string };

function SunIcon({ color }: IconProps) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={4} stroke={color} strokeWidth={1.8} />
      <Path
        d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function CheckCircleIcon({ color }: IconProps) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={1.8} />
      <Path
        d="M8 12.5l2.7 2.7L16.2 9.5"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function BookIcon({ color }: IconProps) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 6.5C10.3 5.2 7.8 4.5 4 4.5v13c3.8 0 6.3.7 8 2m0-13c1.7-1.3 4.2-2 8-2v13c-3.8 0-6.3.7-8 2m0-13v13"
        stroke={color}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function ChartIcon({ color }: IconProps) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3.5 17l5.5-5.5 4 4 7.5-8M15 7.5h5.5V13"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

type TabButtonProps = TabTriggerSlotProps & {
  label: string;
  Icon: ComponentType<IconProps>;
  side: boolean;
};

function TabButton({ label, Icon, isFocused, side, onPress, ...props }: TabButtonProps) {
  const color = isFocused ? colors.text : colors.muted;
  return (
    <Pressable
      {...props}
      onPress={(e) => {
        if (!isFocused) haptic.select();
        onPress?.(e);
      }}
      accessibilityRole="tab"
      accessibilityState={{ selected: isFocused }}
      style={({ hovered }) => [
        side ? styles.sideTab : styles.tab,
        isFocused ? (side ? styles.sideFocused : styles.tabFocused) : hovered && styles.hovered,
      ]}>
      <Icon color={color} />
      <Text style={[side ? styles.sideLabel : styles.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

const TABS = [
  { name: 'index', href: '/', label: 'Today', Icon: SunIcon },
  { name: 'habits', href: '/habits', label: 'Habits', Icon: CheckCircleIcon },
  { name: 'journal', href: '/journal', label: 'Journal', Icon: BookIcon },
  { name: 'review', href: '/review', label: 'Review', Icon: ChartIcon },
] as const;

/** The floating bar's gap to the window's edges. */
const BAR_GAP = 16;

export function FloatingTabs() {
  const side = useWindowShape() === 'landscape';
  const { width } = useWindowDimensions();
  // Always a gap at the sides: centred at its widest, inset by BAR_GAP when the window is narrow.
  const inset = Math.max(BAR_GAP, (width - COLUMN.portrait) / 2 + BAR_GAP);
  // Above Android's gesture bar.
  const bottom = BAR_GAP + useSafeAreaInsets().bottom;
  const list = (
    <TabList asChild>
      <View
        style={
          side ? styles.sidebar : { ...styles.bar, marginHorizontal: inset, marginBottom: bottom }
        }>
        {side ? (
          <Text style={styles.brand} numberOfLines={1}>
            Focus Protocol
          </Text>
        ) : null}
        {TABS.map(({ name, href, label, Icon }) => (
          <TabTrigger key={name} name={name} href={href} asChild>
            <TabButton label={label} Icon={Icon} side={side} />
          </TabTrigger>
        ))}
      </View>
    </TabList>
  );
  // Bounded, so each tab's ScrollView scrolls instead of growing past the window.
  const slot = (
    <View style={styles.slotWrap}>
      <TabSlot style={[styles.slot, { maxWidth: COLUMN[side ? 'landscape' : 'portrait'] }]} />
      {side ? null : (
        // Content fades out above the bar instead of being cut off against it.
        <LinearGradient
          pointerEvents="none"
          colors={[`${colors.background}00`, colors.background]}
          style={styles.fade}
        />
      )}
    </View>
  );
  return (
    <Tabs style={[styles.root, side && styles.row]}>
      {side ? list : slot}
      {side ? slot : list}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  row: { flexDirection: 'row' },
  slotWrap: { flex: 1, minHeight: 0, minWidth: 0, alignItems: 'center' },
  slot: { flex: 1, minHeight: 0, width: '100%' },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 28 },
  bar: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    height: 64,
    marginTop: 4,
    marginBottom: BAR_GAP,
    padding: 6,
    borderRadius: 32,
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, borderRadius: 26 },
  tabFocused: { backgroundColor: colors.background },
  hovered: { backgroundColor: colors.card },
  label: { fontFamily: fonts.sans500, fontSize: 11 },
  sidebar: {
    // TabList lays out in a row by default.
    flexDirection: 'column',
    justifyContent: 'flex-start',
    width: 208,
    paddingHorizontal: 12,
    paddingTop: 20,
    gap: 4,
    borderRightWidth: 1,
    borderRightColor: colors.divider,
  },
  brand: {
    fontFamily: fonts.serif,
    fontSize: 24,
    color: colors.text,
    paddingHorizontal: 12,
    paddingBottom: 16,
  },
  sideTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  sideFocused: { backgroundColor: colors.chip },
  sideLabel: { fontFamily: fonts.sans500, fontSize: 15 },
});
