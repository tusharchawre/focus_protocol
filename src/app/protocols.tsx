import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ProtocolRow } from '@/components/protocol-row';
import { getHabitsForDay } from '@/db/repos/day';
import { loadJournalRows } from '@/db/repos/journal';
import { type AvoidOutcome, setAvoidOutcome } from '@/db/repos/logs';
import { useDbQuery } from '@/db/use-db-query';
import { expectDayTotal, useOptimisticHabits } from '@/habits/optimistic';
import type { HabitDayState } from '@/habits/model';
import { useToday } from '@/hooks/use-today';
import { problemMeta, standingEntries } from '@/journal/model';
import { push } from '@/navigation';
import { useSettings } from '@/settings/provider';
import { useNow } from '@/hooks/use-now';
import { dayConfig, type Settings } from '@/settings/model';
import { type Day, formatDayLabel, formatTimeOfDay, isLaterToday, parseTimeOfDay } from '@/time';
import { colors, motion, radius, Screen, Text, UndoToast } from '@/ui';

const TOAST_MS = 4000;

type LastMark = {
  habitId: number;
  name: string;
  outcome: AvoidOutcome | null;
  previous: AvoidOutcome | null;
  /** The day it was marked on; Undo goes there even if 04:00 has passed since. */
  day: Day;
};

/** Habits → Protocols (design/screens/11-protocols.html): swipe to mark, tap to cycle. */
export default function ProtocolsScreen() {
  const db = useSQLiteContext();
  const today = useToday();
  const settings = useSettings();
  const now = useNow();
  const habits = useOptimisticHabits(
    useDbQuery(`habits:${today}`, (db) => getHabitsForDay(db, today, settings), [
      'habits',
      'logs',
      'routines',
      'answers',
      'sessions',
      'settings',
    ]),
    today,
  );
  const protocols = (habits ?? []).filter((h) => h.type === 'avoid');
  const journal = useDbQuery('journal-rows', loadJournalRows, ['journal']);
  const fixes = new Map(
    standingEntries(journal ?? [])
      .map(problemMeta)
      .filter((m) => m !== null && m.missedDay === today)
      .map((m) => [m!.habitId, m!.fix]),
  );
  const marked = protocols.filter((h) => h.done || h.missed).length;
  const [lastMark, setLastMark] = useState<LastMark | null>(null);

  useEffect(() => {
    if (!lastMark) return;
    const timer = setTimeout(() => setLastMark(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [lastMark]);

  const mark = (habit: HabitDayState, outcome: AvoidOutcome | null) => {
    const previous = habit.done ? 'kept' : habit.missed ? 'missed' : null;
    if (outcome === previous) return;
    expectDayTotal(habit.id, today, outcome === 'kept' ? 1 : outcome === 'missed' ? -1 : 0);
    setAvoidOutcome(db, habit.id, today, outcome);
    setLastMark({ habitId: habit.id, name: habit.name, outcome, previous, day: today });
  };

  return (
    <View style={styles.root}>
      <Screen underHeader contentStyle={styles.content}>
        <View style={styles.header}>
          <View>
            <Text size={13} color={colors.muted}>
              {formatDayLabel(today)}
            </Text>
            <Text serif size={34} style={styles.title}>
              Protocols
            </Text>
          </View>
          {protocols.length > 0 ? (
            <Text size={13} color={colors.muted} style={styles.count}>
              {marked} of {protocols.length} marked
            </Text>
          ) : null}
        </View>

        {habits !== undefined && protocols.length === 0 ? (
          <Text size={15} color={colors.muted} style={styles.empty}>
            No protocols yet. Add a habit with type Avoid.
          </Text>
        ) : null}

        {protocols.length > 0 ? (
          <View style={styles.card}>
            {protocols.map((habit, i) => (
              <Animated.View key={habit.id} entering={motion.enterItem(i)} layout={motion.layout}>
                <ProtocolRow
                  habit={habit}
                  last={i === protocols.length - 1}
                  pendingLabel={pendingLabel(habit, now, settings)}
                  repairedFix={fixes.get(habit.id) ?? null}
                  onMark={(outcome) => mark(habit, outcome)}
                  onRepair={() =>
                    push({
                      pathname: '/recovery',
                      params: { habitId: habit.id, day: today },
                    })
                  }
                />
              </Animated.View>
            ))}
          </View>
        ) : null}
      </Screen>

      {lastMark ? (
        <Animated.View entering={motion.toastIn} exiting={motion.toastOut}>
          <UndoToast
            key={`${lastMark.habitId}:${lastMark.outcome}`}
            durationMs={TOAST_MS}
            onDismiss={() => setLastMark(null)}
            message={
              <>
                {lastMark.outcome ? 'Marked ' : 'Cleared'}
                {lastMark.outcome ? (
                  <Text
                    size={14}
                    weight={600}
                    color={
                      lastMark.outcome === 'kept' ? colors.goodSoftText : colors.offTaskSoftText
                    }>
                    {lastMark.outcome}
                  </Text>
                ) : null}
                {` · ${lastMark.name}`}
              </>
            }
            onUndo={() => {
              expectDayTotal(
                lastMark.habitId,
                lastMark.day,
                lastMark.previous === 'kept' ? 1 : lastMark.previous === 'missed' ? -1 : 0,
              );
              setAvoidOutcome(db, lastMark.habitId, lastMark.day, lastMark.previous);
              setLastMark(null);
            }}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** "tonight" (evening or after midnight) or "at 13:00", while the check time is still ahead. */
function pendingLabel(habit: HabitDayState, now: number, settings: Settings) {
  if (!habit.checkAt || !isLaterToday(habit.checkAt, now, dayConfig(settings))) return null;
  const minute = parseTimeOfDay(habit.checkAt);
  const evening = minute >= 17 * 60 || minute < settings.dayBoundaryHour * 60;
  return evening ? 'tonight' : `at ${formatTimeOfDay(habit.checkAt)}`;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingBottom: 120,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    paddingHorizontal: 4,
  },
  title: {
    lineHeight: 37,
  },
  count: {
    paddingBottom: 6,
  },
  empty: {
    paddingHorizontal: 4,
  },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
});
