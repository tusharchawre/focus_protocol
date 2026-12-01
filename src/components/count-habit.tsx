import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { loadHabitTotals } from '@/db/repos/day';
import { useDbQuery } from '@/db/use-db-query';
import type { HabitDayState } from '@/habits/model';
import { dayName, pastDays } from '@/habits/past-days';
import type { Day } from '@/time';
import {
  BigNumber,
  BottomSheet,
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  Chip,
  colors,
  Keypad,
  radius,
  Rolling,
  Text,
  PressableScale,
} from '@/ui';

const MAX_DIGITS = 4;

/** Rows sit 12pt apart; this grows each row's touch area to fill the gap (≥ 44pt total). */
export const ROW_HIT_SLOP = { top: 6, bottom: 6 };

/**
 * Count habit row, plain like the other Growth rows (design/screens/13-collapsed-cards.html):
 * tap adds 1 (the number rolls up), hold asks the screen to open the keypad sheet.
 */
export function CountRow({
  habit,
  onAdd,
  onHold,
  label = habit.name,
}: {
  habit: HabitDayState;
  onAdd: (amount: number) => void;
  /** Open the keypad sheet. It lives on the screen, so a row moving can't unmount it open. */
  onHold: () => void;
  label?: string;
}) {
  return (
    <PressableScale
      onPress={() => onAdd(1)}
      onLongPress={onHold}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${habit.value} of ${habit.target}`}
      accessibilityHint="Tap to add one. Hold to type a number."
      hitSlop={ROW_HIT_SLOP}
      style={styles.row}>
      <Text size={15} numberOfLines={2} style={styles.name}>
        {label}
      </Text>
      <View style={styles.count}>
        <Rolling value={habit.value}>
          <Text size={13} tabular color={habit.done ? colors.good : colors.muted}>
            {habit.value}
          </Text>
        </Rolling>
        <Text size={13} color={habit.done ? colors.good : colors.muted}>
          /{habit.target}
        </Text>
      </View>
    </PressableScale>
  );
}

type Mode = 'add' | 'set';

/**
 * Keypad sheet for a count habit (design/screens/12-count-habit.html). The arrows under the
 * name step back through the past week, for a count that wasn't logged in time.
 */
export function CountSheet({
  habit,
  today,
  visible,
  onClose,
  onSubmit,
}: {
  habit: HabitDayState;
  today: Day;
  visible: boolean;
  onClose: () => void;
  /** Add `n` to `day`, or set its total to `n`. Called once per opening. */
  onSubmit: (mode: Mode, n: number, day: Day) => void;
}) {
  const label = habit.name;
  const [mode, setMode] = useState<Mode>('add');
  const [entry, setEntry] = useState('');
  // Today first, then the past days it was due, newest first.
  const days = [today, ...pastDays(habit, today)];
  const [dayIndex, setDayIndex] = useState(0);
  const day = days[Math.min(dayIndex, days.length - 1)];
  const oldest = days[days.length - 1];
  const pastTotals = useDbQuery(
    `past-days:${habit.id}:${oldest}:${today}`,
    async (db) =>
      (await loadHabitTotals(db, oldest, today)).get(habit.id) ?? new Map<Day, number>(),
    ['logs'],
  );
  // Today's value comes from the screen (with taps in flight); a past day's from the database.
  const value = day === today ? habit.value : (pastTotals?.get(day) ?? 0);
  const n = entry === '' ? 0 : Number.parseInt(entry, 10);
  const result = mode === 'add' ? value + n : n;
  const toTarget = mode === 'add' ? Math.max(0, habit.target - value) : habit.target;
  const bump = (by: number) => setEntry(String(Math.min(n + by, 10 ** MAX_DIGITS - 1)));
  const loading = day !== today && pastTotals === undefined;
  const canSubmit = entry !== '' && (mode === 'set' || n > 0) && !loading;
  // The sheet stays tappable while it animates closed; a second tap mustn't log again.
  const submitted = useRef(false);
  const submit = () => {
    if (submitted.current) return;
    submitted.current = true;
    onSubmit(mode, n, day);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={styles.sheetHeader}>
        <Text size={17} weight={600} style={styles.name}>
          {label}
        </Text>
        <View style={styles.modes} accessibilityRole="tablist">
          {(['add', 'set'] as const).map((m) => (
            <PressableScale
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
            </PressableScale>
          ))}
        </View>
      </View>

      {days.length > 1 ? (
        <View style={styles.dayStepper}>
          <PressableScale
            onPress={() => setDayIndex((i) => Math.min(i + 1, days.length - 1))}
            disabled={dayIndex >= days.length - 1}
            accessibilityRole="button"
            accessibilityLabel="Earlier day"
            style={[styles.dayArrow, dayIndex >= days.length - 1 && styles.dimmed]}>
            <ChevronLeftIcon color={colors.text} />
          </PressableScale>
          <Text
            size={14}
            weight={600}
            color={day === today ? colors.text : colors.offTask}
            style={styles.dayLabel}>
            {dayName(day, today)}
          </Text>
          <PressableScale
            onPress={() => setDayIndex((i) => Math.max(i - 1, 0))}
            disabled={dayIndex === 0}
            accessibilityRole="button"
            accessibilityLabel="Later day"
            style={[styles.dayArrow, dayIndex === 0 && styles.dimmed]}>
            <ChevronRightIcon color={colors.text} />
          </PressableScale>
        </View>
      ) : null}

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
          {value} →{' '}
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
        label={`${mode === 'add' ? 'Add' : 'Set total to'} ${n}${habit.unit ? ` ${habit.unit}` : ''}`}
        size="xl"
        disabled={!canSubmit}
        style={styles.submit}
        onPress={submit}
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
  count: {
    flexDirection: 'row',
    overflow: 'hidden',
  },
  dayStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.control,
  },
  dayArrow: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayLabel: {
    flex: 1,
    textAlign: 'center',
  },
  dimmed: {
    opacity: 0.3,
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
    borderRadius: radius.control,
  },
  mode: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: radius.inner,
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
