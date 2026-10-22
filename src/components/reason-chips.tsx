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

type Judged = Extract<FirstChill, { status: 'earned' | 'slip' | 'unknown' }>;

const CHIPS: { reason: JunkReason; label: string }[] = [
  { reason: 'work', label: 'DID WORK FIRST' },
  { reason: 'groggy', label: 'GROGGY' },
  { reason: 'bored', label: 'BORED' },
];

/**
 * On a would-be Slip, why the first Junk came first: DID WORK FIRST makes it Earned, GROGGY or
 * BORED a Slip; unanswered it's Unknown (also after 04:00). NOT JUNK, in neutral, marks the
 * session Not Junk instead. No verdict on the card: the picked
 * chip's colour is the answer. Tapping it again clears it. Each pick is a new first_junk_reason
 * row; shown at once, saved behind.
 */
export function ReasonChips({
  chill,
  today,
  onNotJunk,
}: {
  chill: Judged;
  today: DayInput;
  /** NOT JUNK: same as holding the First Junk time (First Junk moves on; Undo on Today). */
  onNotJunk: () => void;
}) {
  const db = useSQLiteContext();
  // The pick shows at once; the reload confirms it.
  const [picked, setPicked] = useState<{ reason: JunkReason | null; from: JunkReason | null }>();
  const current = picked && picked.from === chill.reason ? picked.reason : chill.reason;

  const pick = (reason: JunkReason) => {
    const next = current === reason ? null : reason;
    const shown = { reason: next, from: chill.reason };
    setPicked(shown);
    // Refused (the day just ended) or failed: the chip goes back to what's saved.
    const undo = () => setPicked((p) => (p === shown ? undefined : p));
    setJunkReason(db, {
      day: today.day,
      reason: next,
      junkAt: chill.at,
      app: chill.app,
      dayEnd: dayWindow(today.day, today.config).end,
    }).then(
      (saved) => {
        if (!saved) undo();
      },
      (error) => {
        console.warn('Saving the First Junk reason failed', error);
        undo();
      },
    );
  };

  return (
    <View style={styles.row}>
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
      <PressableScale
        onPress={onNotJunk}
        accessibilityRole="button"
        accessibilityLabel="Not Junk"
        hitSlop={CHIP_SLOP}
        style={styles.chip}>
        <Text size={12} weight={500} color={colors.text} style={styles.caps}>
          NOT JUNK
        </Text>
      </PressableScale>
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
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  caps: {
    letterSpacing: 1.2,
  },
  // The three reasons share the first row; NOT JUNK wraps to a full-width second row (the four
  // don't fit one row on a phone). Growing fills each row, so it reads as a grid.
  chip: {
    flexGrow: 1,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    alignItems: 'center',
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
