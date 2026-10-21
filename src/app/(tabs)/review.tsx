import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { loadReviewHabits } from '@/db/repos/review';
import { useDbQuery } from '@/db/use-db-query';
import type { Habit } from '@/habits/model';
import { useToday } from '@/hooks/use-today';
import { useVisited } from '@/hooks/use-visited';
import { reviewWeeks, shownWeek, weekRows } from '@/review/week';
import { useSettings } from '@/settings/provider';
import { addDays, type Day, formatMinutes } from '@/time';
import {
  Card,
  ChevronLeftIcon,
  ChevronRightIcon,
  colors,
  PressableScale,
  Screen,
  Text,
} from '@/ui';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "WEEK OF 19 OCT". */
const weekLabel = (start: Day) =>
  `WEEK OF ${Number(start.slice(8, 10))} ${MONTHS[Number(start.slice(5, 7)) - 1]}`;

/**
 * Weekly review: a week switcher, then one row per habit, NAME · the week's total so far ·
 * the week's target. Opens on this week; earlier weeks back to the first habit's.
 */
export default function ReviewScreen() {
  // Loads on the first visit, not at launch (see useVisited).
  return useVisited() ? (
    <ReviewScreenContent />
  ) : (
    <View style={{ flex: 1, backgroundColor: colors.background }} />
  );
}

function ReviewScreenContent() {
  const settings = useSettings();
  const today = useToday();
  const data = useDbQuery(
    `review-habits:${today}`,
    (db) => loadReviewHabits(db, settings, '0000-01-01', today),
    ['habits', 'logs', 'answers', 'sessions', 'routines', 'settings'],
  );
  const input = data ? { ...data, today, weekStartsOn: settings.weekStartsOn } : null;
  const range = reviewWeeks({
    habits: data?.habits ?? [],
    weekStartsOn: settings.weekStartsOn,
    today,
  });
  const [picked, setPicked] = useState<Day | null>(null);
  const week = shownWeek(range, picked);
  const rows = input ? weekRows(input, week) : [];

  return (
    <Screen contentStyle={styles.content}>
      <View style={styles.switcher}>
        <Arrow
          label="Earlier week"
          disabled={week <= range.first}
          onPress={() => setPicked(addDays(week, -7))}>
          <ChevronLeftIcon color={colors.text} />
        </Arrow>
        <Text size={13} weight={600} style={[styles.caps, styles.weekLabel]} tabular>
          {weekLabel(week)}
        </Text>
        <Arrow
          label="Later week"
          disabled={week >= range.latest}
          onPress={() => setPicked(addDays(week, 7))}>
          <ChevronRightIcon color={colors.text} />
        </Arrow>
      </View>

      {input && rows.length === 0 ? (
        <Text size={12} color={colors.muted} style={[styles.caps, styles.empty]}>
          NO HABITS THIS WEEK
        </Text>
      ) : null}

      {rows.length > 0 ? (
        <Card style={styles.card}>
          {rows.map(({ habit, total, target }, i) => (
            <View key={habit.id} style={[styles.row, i > 0 && styles.divider]}>
              <Text size={15} numberOfLines={1} style={styles.flex}>
                {habit.name}
              </Text>
              <Text
                size={15}
                tabular
                color={total >= target ? colors.good : colors.text}
                style={styles.total}>
                {amount(habit, total)}
              </Text>
              <Text size={13} color={colors.muted} tabular style={styles.target}>
                {amount(habit, target, true)}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

/** Minutes as 2h 10m; counts as a number (the target with its unit); days done as a number. */
function amount(habit: Habit, n: number, withUnit = false) {
  if (habit.type === 'timed') return formatMinutes(n);
  if (withUnit && habit.type === 'count' && habit.unit) return `${n} ${habit.unit}`;
  if (withUnit && habit.type === 'check') return `${n}d`;
  return String(n);
}

function Arrow({
  label,
  disabled,
  onPress,
  children,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[styles.arrow, disabled && styles.disabled]}>
      {children}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: 12,
    paddingBottom: 120,
  },
  switcher: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  weekLabel: {
    flex: 1,
    textAlign: 'center',
  },
  caps: {
    letterSpacing: 1.2,
  },
  empty: {
    paddingHorizontal: 4,
  },
  flex: {
    flex: 1,
  },
  arrow: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  disabled: {
    opacity: 0.35,
  },
  card: {
    gap: 0,
    paddingVertical: 4,
    paddingHorizontal: 18,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  total: {
    minWidth: 56,
    textAlign: 'right',
  },
  target: {
    minWidth: 64,
    textAlign: 'right',
  },
});
