import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ensureFocusHabit } from '@/db/repos/habits';
import { logRetroFocus } from '@/db/repos/sessions';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { dayWindow } from '@/tracking/derive';
import type { Day } from '@/time';
import { BigNumber, BottomSheet, Button, Chip, colors, Keypad, Text } from '@/ui';

/**
 * Logs focus done before `end` (phone-on, or the first Junk) as a retro Focus session ending
 * there. The longest it can be is back to the start of the day.
 */
export function useLogFocusBefore(day: Day, end: number) {
  const db = useSQLiteContext();
  const settings = useSettings();
  const { run } = useSingleFlight();
  const maxMinutes = Math.max(
    0,
    Math.floor((end - dayWindow(day, dayConfig(settings)).start) / 60_000),
  );
  const log = (minutes: number) =>
    run(async () => {
      const habitId = await ensureFocusHabit(db);
      await logRetroFocus(db, { habitId, minutes: Math.min(minutes, maxMinutes), end, day });
    });
  return { maxMinutes, log };
}

const PRESETS = [60, 90, 120];
const MAX_DIGITS = 3;

/**
 * How much focus came before a moment (phone-on, or the first Junk): 1h / 1.5h / 2h or typed
 * minutes. Calls onSubmit once; the caller logs it in onClosed, after the sheet has gone.
 */
export function LogFocusSheet({
  visible,
  title,
  maxMinutes,
  onClose,
  onSubmit,
  onClosed,
}: {
  visible: boolean;
  title: string;
  /** Can't have worked before the day began. */
  maxMinutes: number;
  onClose: () => void;
  onSubmit: (minutes: number) => void;
  onClosed?: () => void;
}) {
  const [entry, setEntry] = useState('');
  const minutes = entry === '' ? 0 : Math.min(Number(entry), maxMinutes);
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <Text size={17} weight={600}>
        {title}
      </Text>
      <View style={styles.presets}>
        {PRESETS.filter((p) => p <= maxMinutes).map((p) => (
          <Chip
            key={p}
            label={`${p / 60}h`}
            size="lg"
            variant={minutes === p ? 'action' : 'default'}
            onPress={() => setEntry(String(p))}
          />
        ))}
      </View>
      <View style={styles.entry}>
        <BigNumber
          value={entry === '' ? '0' : String(minutes)}
          unit="m"
          size={72}
          color={entry === '' ? colors.muted : undefined}
        />
      </View>
      <Keypad
        onDigit={(d) => setEntry((e) => (e.length >= MAX_DIGITS ? e : e === '0' ? d : `${e}${d}`))}
        onBackspace={() => setEntry((e) => e.slice(0, -1))}
      />
      <Button
        label={`Log ${minutes}m of focus`}
        size="xl"
        disabled={minutes === 0}
        onPress={() => onSubmit(minutes)}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  presets: {
    flexDirection: 'row',
    gap: 8,
  },
  entry: {
    alignItems: 'center',
    paddingVertical: 8,
  },
});
