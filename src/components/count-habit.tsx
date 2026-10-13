import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { HabitDayState } from '@/habits/model';
import { BigNumber, BottomSheet, Button, Chip, colors, Keypad, radius, Text } from '@/ui';

const MAX_DIGITS = 4;

/**
 * Count habit row, plain like the other Growth rows (design/screens/13-collapsed-cards.html):
 * tap adds 1, hold opens the keypad sheet (12-count-habit.html). Past the target it keeps
 * counting.
 */
export function CountRow({
  habit,
  onAdd,
  label = habit.name,
}: {
  habit: HabitDayState;
  /** Positive to add, negative to correct (from "Set total"). */
  onAdd: (amount: number) => void;
  label?: string;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <>
      <Pressable
        onPress={() => onAdd(1)}
        onLongPress={() => setSheetOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${habit.value} of ${habit.target}`}
        accessibilityHint="Tap to add one. Hold to type a number."
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        <Text size={15} style={styles.name}>
          {label}
        </Text>
        <Text size={13} color={habit.done ? colors.good : colors.muted}>
          {habit.value}/{habit.target}
        </Text>
      </Pressable>
      {sheetOpen ? (
        <CountSheet
          habit={habit}
          label={habit.name}
          onClose={() => setSheetOpen(false)}
          onSubmit={(amount) => {
            setSheetOpen(false);
            if (amount !== 0) onAdd(amount);
          }}
        />
      ) : null}
    </>
  );
}

type Mode = 'add' | 'set';

function CountSheet({
  habit,
  label,
  onClose,
  onSubmit,
}: {
  habit: HabitDayState;
  label: string;
  onClose: () => void;
  onSubmit: (amount: number) => void;
}) {
  const [mode, setMode] = useState<Mode>('add');
  const [entry, setEntry] = useState('');
  const n = entry === '' ? 0 : Number.parseInt(entry, 10);
  const result = mode === 'add' ? habit.value + n : n;
  const toTarget = mode === 'add' ? Math.max(0, habit.target - habit.value) : habit.target;
  const bump = (by: number) => setEntry(String(Math.min(n + by, 10 ** MAX_DIGITS - 1)));
  const canSubmit = entry !== '' && (mode === 'set' || n > 0);

  return (
    <BottomSheet visible onClose={onClose}>
      <View style={styles.sheetHeader}>
        <Text size={17} weight={600} style={styles.name}>
          {label}
        </Text>
        <View style={styles.modes} accessibilityRole="tablist">
          {(['add', 'set'] as const).map((m) => (
            <Pressable
              key={m}
              onPress={() => setMode(m)}
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === m }}
              style={[styles.mode, mode === m && styles.modeSelected]}>
              <Text
                size={13}
                weight={mode === m ? 600 : 400}
                color={mode === m ? colors.onLight : colors.muted}>
                {m === 'add' ? 'Add' : 'Set total'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.entry}>
        <View style={styles.entryRow}>
          <Text serif size={34} color={colors.muted}>
            {mode === 'add' ? '+' : '='}
          </Text>
          <BigNumber
            value={entry === '' ? '0' : entry}
            size={80}
            color={entry === '' ? colors.muted : undefined}
          />
          <View style={styles.caret} />
        </View>
        <Text size={14} color={colors.muted}>
          {habit.value} →{' '}
          <Text
            size={14}
            weight={result >= habit.target ? 600 : 400}
            color={result >= habit.target ? colors.good : colors.text}>
            {result} of {habit.target}
            {result >= habit.target ? ' · done' : ''}
          </Text>
        </Text>
      </View>

      <View style={styles.quick}>
        <Chip label="+5" size="lg" style={styles.quickChip} onPress={() => bump(5)} />
        <Chip label="+10" size="lg" style={styles.quickChip} onPress={() => bump(10)} />
        <Chip
          label={`To ${habit.target}`}
          size="lg"
          variant={entry !== '' && result === habit.target ? 'action' : 'default'}
          style={styles.quickChip}
          onPress={() => setEntry(String(toTarget))}
        />
        <Chip label="Clear" size="lg" style={styles.quickChip} onPress={() => setEntry('')} />
      </View>

      <Keypad
        onDigit={(d) => setEntry((e) => (e.length >= MAX_DIGITS ? e : e === '0' ? d : `${e}${d}`))}
        onBackspace={() => setEntry((e) => e.slice(0, -1))}
      />

      <Button
        label={mode === 'add' ? `Add ${n}` : `Set total to ${n}`}
        size="xl"
        disabled={!canSubmit}
        style={styles.submit}
        onPress={() => onSubmit(mode === 'add' ? n : n - habit.value)}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  name: {
    flex: 1,
  },
  pressed: {
    opacity: 0.6,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  modes: {
    flexDirection: 'row',
    gap: 4,
    padding: 3,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.pill,
  },
  mode: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
  },
  modeSelected: {
    backgroundColor: colors.text,
  },
  entry: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  caret: {
    width: 2,
    height: 60,
    borderRadius: 2,
    backgroundColor: colors.action,
  },
  quick: {
    flexDirection: 'row',
    gap: 8,
  },
  quickChip: {
    flex: 1,
    minHeight: 44,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  submit: {
    marginTop: 4,
  },
});
