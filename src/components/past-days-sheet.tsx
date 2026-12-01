import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { loadHabitTotals } from '@/db/repos/day';
import { toggleCheckHabit } from '@/db/repos/logs';
import { useDbQuery } from '@/db/use-db-query';
import type { HabitDayState } from '@/habits/model';
import { dayName, pastDays } from '@/habits/past-days';
import type { Day } from '@/time';
import { BottomSheet, Button, Checkbox, colors, haptic, PressableScale, Text } from '@/ui';

/**
 * Hold on a check habit: the past week, one row per day it was due, to tick what was done but
 * not ticked in time (or untick a wrong one). Changes are saved together.
 */
export function PastDaysSheet({
  habit,
  today,
  visible,
  onClose,
}: {
  habit: HabitDayState;
  today: Day;
  visible: boolean;
  onClose: () => void;
}) {
  const db = useSQLiteContext();
  const days = pastDays(habit, today);
  const oldest = days.at(-1) ?? today;
  const totals = useDbQuery(
    `past-days:${habit.id}:${oldest}:${today}`,
    async (db) =>
      (await loadHabitTotals(db, oldest, today)).get(habit.id) ?? new Map<Day, number>(),
    ['logs'],
  );
  // Days the user flipped, with the state they want.
  const [draft, setDraft] = useState<ReadonlyMap<Day, boolean>>(new Map());
  const wasDone = (day: Day) => (totals?.get(day) ?? 0) > 0;
  const changed = [...draft].filter(([day, want]) => want !== wasDone(day));

  // The sheet stays tappable while it animates closed; a second tap mustn't save again.
  const saved = useRef(false);
  const save = async () => {
    if (saved.current) return;
    saved.current = true;
    haptic.commit();
    onClose();
    // toggleCheckHabit takes the state it saw: done unchecks, not done checks.
    for (const [day, want] of changed) await toggleCheckHabit(db, habit.id, day, !want);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View>
        <Text size={17} weight={600}>
          {habit.name}
        </Text>
        <Text size={13} color={colors.muted}>
          Tick the days you did it
        </Text>
      </View>

      {days.length === 0 ? (
        <Text size={15} color={colors.muted}>
          No past days to fix yet: it wasn&apos;t due in the last week.
        </Text>
      ) : (
        <View>
          {days.map((day, i) => {
            const checked = draft.get(day) ?? wasDone(day);
            const toggle = () => {
              if (totals === undefined) return;
              setDraft((prev) => new Map(prev).set(day, !checked));
            };
            return (
              <PressableScale
                key={day}
                onPress={toggle}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                accessibilityLabel={dayName(day, today)}
                style={[styles.row, i > 0 && styles.divider]}>
                <Text size={15} style={styles.flex}>
                  {dayName(day, today)}
                </Text>
                {checked !== wasDone(day) ? (
                  <Text size={12} color={colors.action}>
                    {checked ? 'will tick' : 'will untick'}
                  </Text>
                ) : null}
                <Checkbox checked={checked} />
              </PressableScale>
            );
          })}
        </View>
      )}

      <Button
        label={
          changed.length === 0
            ? 'Save'
            : `Save ${changed.length} ${changed.length === 1 ? 'day' : 'days'}`
        }
        size="xl"
        disabled={changed.length === 0}
        onPress={save}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: '#222222',
  },
  flex: {
    flex: 1,
  },
});
