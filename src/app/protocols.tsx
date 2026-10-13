import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ProtocolRow } from '@/components/protocol-row';
import { getHabitsForDay } from '@/db/repos/day';
import { type AvoidOutcome, setAvoidOutcome } from '@/db/repos/logs';
import { useDbQuery } from '@/db/use-db-query';
import type { HabitDayState } from '@/habits/model';
import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';
import { formatDayLabel } from '@/time';
import { colors, radius, Screen, Text, UndoToast } from '@/ui';

const TOAST_MS = 4000;

type LastMark = {
  habitId: number;
  name: string;
  outcome: AvoidOutcome | null;
  previous: AvoidOutcome | null;
};

/** Habits → Protocols (design/screens/11-protocols.html): swipe to mark, tap to cycle. */
export default function ProtocolsScreen() {
  const db = useSQLiteContext();
  const today = useToday();
  const settings = useSettings();
  const habits = useDbQuery(`habits:${today}`, (db) => getHabitsForDay(db, today, settings));
  const protocols = (habits ?? []).filter((h) => h.type === 'avoid');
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
    setAvoidOutcome(db, habit.id, today, outcome);
    setLastMark({ habitId: habit.id, name: habit.name, outcome, previous });
  };

  return (
    <View style={styles.root}>
      <Screen contentStyle={styles.content}>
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
              <ProtocolRow
                key={habit.id}
                habit={habit}
                last={i === protocols.length - 1}
                onMark={(outcome) => mark(habit, outcome)}
                onRepair={() =>
                  router.push({ pathname: '/recovery', params: { habitId: habit.id } })
                }
              />
            ))}
          </View>
        ) : null}
      </Screen>

      {lastMark ? (
        <UndoToast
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
            setAvoidOutcome(db, lastMark.habitId, today, lastMark.previous);
            setLastMark(null);
          }}
        />
      ) : null}
    </View>
  );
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
