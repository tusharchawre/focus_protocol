// Habit rows for the Habits screen: check, timed and count rows.
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import type { HabitDayState } from '@/habits/model';
import { push } from '@/navigation';
import { Checkbox, colors, Text, PressableScale } from '@/ui';

import { CountRow, ROW_HIT_SLOP } from './count-habit';

export type HabitActions = {
  /** Check habits: log or undo today. */
  toggle: (habit: HabitDayState) => void;
  /** Check habits, on a hold: open the past-days sheet, to tick days missed at the time. */
  openPast: (habit: HabitDayState) => void;
  /** Count habits: add to today's total (negative corrects it). */
  add: (habit: HabitDayState, amount: number) => void;
  /** Count habits: open the keypad sheet. */
  openCount: (habit: HabitDayState) => void;
};

type RowProps = { habit: HabitDayState; actions: HabitActions };

/** A row inside a routine or the Maintenance card. */
export function CheckRow({ habit, actions }: RowProps) {
  if (habit.type === 'count') {
    return (
      <CountRow
        habit={habit}
        onAdd={(amount) => actions.add(habit, amount)}
        onHold={() => actions.openCount(habit)}
      />
    );
  }
  if (habit.type === 'timed') {
    return (
      <TimedRow habit={habit}>
        <Text size={13} color={habit.done ? colors.good : colors.muted}>
          {habit.done ? 'done' : `${habit.value}/${habit.target}m`}
        </Text>
      </TimedRow>
    );
  }
  return (
    <PressableScale
      onPress={() => actions.toggle(habit)}
      onLongPress={() => actions.openPast(habit)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: habit.done }}
      hitSlop={ROW_HIT_SLOP}
      style={styles.row}>
      <Text size={15} numberOfLines={2} style={styles.name}>
        {habit.name}
      </Text>
      <Checkbox checked={habit.done} />
    </PressableScale>
  );
}

/** A row in the Growth card. */
export function GrowthRow({ habit, actions }: RowProps) {
  const label =
    habit.type === 'timed'
      ? `${habit.name} · ${habit.quota}m`
      : habit.type === 'count'
        ? `${habit.name} · ${habit.quota}`
        : habit.name;
  const status = (
    <Text size={13} color={statusIsGood(habit) ? colors.good : colors.muted}>
      {growthStatus(habit)}
    </Text>
  );
  if (habit.type === 'count') {
    return (
      <CountRow
        habit={habit}
        label={label}
        onAdd={(amount) => actions.add(habit, amount)}
        onHold={() => actions.openCount(habit)}
      />
    );
  }
  if (habit.type === 'timed') {
    return (
      <TimedRow habit={habit} label={label}>
        {status}
      </TimedRow>
    );
  }
  return (
    <PressableScale
      onPress={() => actions.toggle(habit)}
      onLongPress={() => actions.openPast(habit)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: habit.done }}
      accessibilityHint="Logs or unlogs today. Hold to fix past days."
      hitSlop={ROW_HIT_SLOP}
      style={styles.row}>
      <Text size={15} numberOfLines={2} style={styles.name}>
        {label}
      </Text>
      {status}
    </PressableScale>
  );
}

/** Tap starts a Live session; hold logs a past one for a forgotten timer. */
function TimedRow({
  habit,
  label = habit.name,
  children,
}: {
  habit: HabitDayState;
  label?: string;
  children: ReactNode;
}) {
  return (
    <PressableScale
      onPress={() => push({ pathname: '/session', params: { habitId: habit.id } })}
      onLongPress={() => push({ pathname: '/log-session', params: { habitId: habit.id } })}
      accessibilityRole="button"
      accessibilityHint="Starts a session. Hold to log a past session."
      hitSlop={ROW_HIT_SLOP}
      style={styles.row}>
      <Text size={15} numberOfLines={2} style={styles.name}>
        {label}
      </Text>
      {children}
    </PressableScale>
  );
}

/** "Hair care · skin care": later items get a lowercase first letter, unless it's an acronym. */
export function summarize(names: string[]) {
  return names
    .map((name, i) =>
      i > 0 && name[1] === name[1]?.toLowerCase() ? name[0].toLowerCase() + name.slice(1) : name,
    )
    .join(' · ');
}

/** Done today, or a weekly habit that has already hit its target this week. */
export function isFinished(habit: HabitDayState) {
  return habit.done || (habit.week !== null && habit.week.done >= habit.week.target);
}

/** Right side of a Growth row: today's progress, else the week, else the streak. */
function growthStatus(habit: HabitDayState) {
  if (habit.done) return habit.streak ? `${habit.streak}-day streak` : 'done';
  if (habit.type === 'timed' && habit.value > 0) return `${habit.value}/${habit.target}m`;
  if (habit.week) return `${habit.week.done} of ${habit.week.target} this week`;
  if (habit.streak) return `${habit.streak}-day streak`;
  return habit.type === 'timed' ? `0/${habit.target}m` : 'no streak yet';
}

function statusIsGood(habit: HabitDayState) {
  if (habit.week) return habit.week.done >= habit.week.target;
  return habit.done;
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
});
