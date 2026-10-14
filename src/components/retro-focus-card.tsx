import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { setSetting } from '@/db/repos/settings';
import { useSettings } from '@/settings/provider';
import { type Day, formatClock } from '@/time';
import { Card, Chip, colors, Label, PressableScale, Text } from '@/ui';

import { LogFocusSheet, useLogFocusBefore } from './log-focus-sheet';

const PRESETS = [
  { label: '1h', minutes: 60 },
  { label: '1.5h', minutes: 90 },
  { label: '2h', minutes: 120 },
];

/**
 * "Phone was off until 1:40 PM. Worked before this?" Logs a retro Focus session that ends when
 * the phone came on, so focus done with the phone off still counts.
 */
export function RetroFocusCard({ day, phoneOn }: { day: Day; phoneOn: number }) {
  const db = useSQLiteContext();
  const settings = useSettings();
  const { maxMinutes, log } = useLogFocusBefore(day, phoneOn);
  const [custom, setCustom] = useState<{ open: boolean; key: number }>({ open: false, key: 0 });
  // Logging hides this card, so a custom amount is logged only after its sheet has closed.
  const pending = useRef<number | null>(null);
  const time = formatClock(phoneOn, settings.timeZone);

  return (
    <Card style={styles.card}>
      <Label>Before phone-on</Label>
      <Text size={16} weight={500}>
        Phone was off until {time}. Worked before this?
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

      <LogFocusSheet
        key={custom.key}
        visible={custom.open}
        title={`Focus before ${time}`}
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
});
