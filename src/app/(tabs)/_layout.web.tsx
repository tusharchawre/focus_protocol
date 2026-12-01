// The Mac app (web): native tabs render as a pill at the top on web, so the Mac gets the
// phone's floating tab bar at the bottom instead, built from expo-router's headless tabs.
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from 'expo-router/ui';
import type { ComponentType } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { colors, fonts } from '@/ui';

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

type TabButtonProps = TabTriggerSlotProps & { label: string; Icon: ComponentType<IconProps> };

function TabButton({ label, Icon, isFocused, ...props }: TabButtonProps) {
  const color = isFocused ? colors.text : colors.muted;
  return (
    <Pressable
      {...props}
      accessibilityRole="tab"
      accessibilityState={{ selected: isFocused }}
      style={[styles.tab, isFocused && styles.tabFocused]}>
      <Icon color={color} />
      <Text style={[styles.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

export default function TabLayout() {
  return (
    <Tabs style={styles.root}>
      <TabSlot style={styles.slot} />
      <TabList asChild>
        <View style={styles.bar}>
          <TabTrigger name="index" href="/" asChild>
            <TabButton label="Today" Icon={SunIcon} />
          </TabTrigger>
          <TabTrigger name="habits" href="/habits" asChild>
            <TabButton label="Habits" Icon={CheckCircleIcon} />
          </TabTrigger>
          <TabTrigger name="journal" href="/journal" asChild>
            <TabButton label="Journal" Icon={BookIcon} />
          </TabTrigger>
          <TabTrigger name="review" href="/review" asChild>
            <TabButton label="Review" Icon={ChartIcon} />
          </TabTrigger>
        </View>
      </TabList>
    </Tabs>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  // Bounded, so each tab's ScrollView scrolls instead of growing past the window.
  slot: { flex: 1, minHeight: 0 },
  bar: {
    flexDirection: 'row',
    height: 64,
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 16,
    padding: 6,
    borderRadius: 32,
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, borderRadius: 26 },
  tabFocused: { backgroundColor: colors.background },
  label: { fontFamily: fonts.sans500, fontSize: 11 },
});
