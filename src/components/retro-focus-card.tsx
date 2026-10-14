import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ensureFocusHabit } from '@/db/repos/habits';
import { setSetting } from '@/db/repos/settings';
import { logRetroFocus } from '@/db/repos/sessions';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { dayWindow } from '@/tracking/derive';
import { type Day, formatClock } from '@/time';
import {
  BigNumber,
  BottomSheet,
  Button,
  Card,
  Chip,
  colors,
  Keypad,
  Label,
  PressableScale,
  Text,
} from '@/ui';

const PRESETS = [
  { label: '1h', minutes: 60 },
  { label: '1.5h', minutes: 90 },
  { label: '2h', minutes: 120 },
];
const MAX_DIGITS = 3;

/**
 * "Phone was off until 1:40 PM. Worked before this?" Logs a retro Focus session that ends when
 * the phone came on, so focus done with the phone off still earns First chill.
 */
export function RetroFocusCard({ day, phoneOn }: { day: Day; phoneOn: number }) {
  const db = useSQLiteContext();
  const settings = useSettings();
  const { run } = useSingleFlight();
  const [custom, setCustom] = useState<{ open: boolean; key: number }>({ open: false, key: 0 });
  // Logging hides this card, so a custom amount is logged only after its sheet has closed.
  const pending = useRef<number | null>(null);
  // Can't have worked before the day began.
  const maxMinutes = Math.floor((phoneOn - dayWindow(day, dayConfig(settings)).start) / 60_000);

  const log = (minutes: number) =>
    run(async () => {
      const habitId = await ensureFocusHabit(db);
      await logRetroFocus(db, {
        habitId,
        minutes: Math.min(minutes, maxMinutes),
        end: phoneOn,
        day,
      });
    });

  return (
    <Card style={styles.card}>
      <Label>Before phone-on</Label>
      <Text size={16} weight={500}>
        Phone was off until {formatClock(phoneOn, settings.timeZone)}. Worked before this?
      </Text>
      <View style={styles.chips}>
        {PRESETS.filter((p) => p.minutes <= maxMinutes).map((p) => (
          <Chip key={p.label} label={p.label} size="lg" onPress={() => log(p.minutes)} />
        ))}
        <Chip
          label="Custom"
          size="lg"
          variant="dashed"
          onPress={() => setCustom((c) => ({ open: true, key: c.key + 1 }))}
        />
      </View>
      <PressableScale
        onPress={() => setSetting(db, 'retroPromptDismissedDay', day)}
        accessibilityRole="button"
        style={styles.dismiss}>
        <Text size={13} color={colors.muted}>
          No, not today
        </Text>
      </PressableScale>

      <CustomSheet
        key={custom.key}
        visible={custom.open}
        maxMinutes={maxMinutes}
        onClose={() => setCustom((c) => ({ ...c, open: false }))}
        onSubmit={(minutes) => {
          pending.current = minutes;
          setCustom((c) => ({ ...c, open: false }));
        }}
        onClosed={() => {
          const minutes = pending.current;
          pending.current = null;
          if (minutes) log(minutes);
        }}
      />
    </Card>
  );
}

function CustomSheet({
  visible,
  maxMinutes,
  onClose,
  onSubmit,
  onClosed,
}: {
  visible: boolean;
  maxMinutes: number;
  onClose: () => void;
  onSubmit: (minutes: number) => void;
  onClosed: () => void;
}) {
  const [entry, setEntry] = useState('');
  const minutes = entry === '' ? 0 : Math.min(Number(entry), maxMinutes);
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <Text size={17} weight={600}>
        Minutes of focus before phone-on
      </Text>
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
  card: {
    gap: 10,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  dismiss: {
    alignSelf: 'flex-start',
    minHeight: 32,
    justifyContent: 'center',
  },
  entry: {
    alignItems: 'center',
    paddingVertical: 8,
  },
});
