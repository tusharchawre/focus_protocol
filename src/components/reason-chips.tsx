import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { markNotJunk } from '@/db/repos/junk';
import { setJunkReason } from '@/db/repos/reasons';
import { useSettings } from '@/settings/provider';
import { type DayInput, dayWindow, type FirstChill, type JunkReason } from '@/tracking/derive';
import { formatClock } from '@/time';
import { colors, PressableScale, Text } from '@/ui';

import { offerNotJunkUndo } from './not-junk-undo';

type Judged = Extract<FirstChill, { status: 'earned' | 'slip' }>;

const CHIPS: { reason: JunkReason; label: string }[] = [
  { reason: 'work', label: 'WORK' },
  { reason: 'groggy', label: 'GROGGY' },
  { reason: 'bored', label: 'BORED' },
];

/**
 * On a would-be Slip, why the first Junk came first: WORK makes it Earned, GROGGY or BORED
 * leave it a Slip. Unanswered at the day's end it stays a Slip. Tapping the picked chip again
 * clears it. Each pick is a new first_junk_reason row; shown at once, saved behind.
 */
export function ReasonChips({ chill, today }: { chill: Judged; today: DayInput }) {
  const db = useSQLiteContext();
  // The pick shows at once; the reload confirms it.
  const [picked, setPicked] = useState<{ reason: JunkReason | null; from: JunkReason | null }>();
  const current = picked && picked.from === chill.reason ? picked.reason : chill.reason;
  const earned = current === 'work';

  const pick = (reason: JunkReason) => {
    const next = current === reason ? null : reason;
    setPicked({ reason: next, from: chill.reason });
    void setJunkReason(db, {
      day: today.day,
      reason: next,
      junkAt: chill.at,
      app: chill.app,
      dayEnd: dayWindow(today.day, today.config).end,
    });
  };

  return (
    <View style={styles.row}>
      <Text
        size={12}
        weight={600}
        color={earned ? colors.goodSoftText : colors.offTaskSoftText}
        style={[styles.caps, styles.verdict]}>
        {earned ? 'EARNED' : 'SLIP'}
      </Text>
      {CHIPS.map(({ reason, label }) => {
        const selected = current === reason;
        return (
          <PressableScale
            key={reason}
            onPress={() => pick(reason)}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            hitSlop={CHIP_SLOP}
            style={[
              styles.chip,
              selected && (reason === 'work' ? styles.goodChip : styles.slipChip),
            ]}>
            <Text
              size={12}
              weight={selected ? 600 : 500}
              color={
                selected
                  ? reason === 'work'
                    ? colors.goodSoftText
                    : colors.offTaskSoftText
                  : colors.muted
              }
              style={styles.caps}>
              {label}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** Chips are 32 tall; the slop takes their touch target to 44. */
const CHIP_SLOP = { top: 6, bottom: 6, left: 2, right: 2 };

/**
 * The First Junk's time and app. Tap opens the day report like the rest of the card; hold marks
 * that session Not Junk (First Junk moves to the next open), with Undo on Today.
 */
export function useNotJunkHold(day: string, junk: { at: number; app: string } | null) {
  const db = useSQLiteContext();
  const { timeZone } = useSettings();
  if (!junk) return undefined;
  return async (label: string) => {
    const id = await markNotJunk(db, { day, app: junk.app, sessionStart: junk.at });
    offerNotJunkUndo(id, `${label} ${formatClock(junk.at, timeZone)}`);
  };
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  verdict: {
    flex: 1,
  },
  caps: {
    letterSpacing: 1.2,
  },
  chip: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  goodChip: {
    backgroundColor: colors.goodSoftBg,
    borderColor: colors.good,
  },
  slipChip: {
    backgroundColor: colors.offTaskSoftBg,
    borderColor: colors.offTask,
  },
});
