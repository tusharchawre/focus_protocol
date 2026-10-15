import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { SortableList } from '@/components/sortable-list';
import { archiveHabit, listHabits, reorderHabits } from '@/db/repos/habits';
import { listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import type { Habit } from '@/habits/model';
import { push } from '@/navigation';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import {
  Button,
  ChevronRightIcon,
  colors,
  Label,
  motion,
  PressableScale,
  radius,
  Screen,
  Text,
  UndoToast,
} from '@/ui';

const ROW_HEIGHT = 60;
const TOAST_MS = 4000;

const typeLabel: Record<Habit['type'], string> = {
  check: 'Check',
  timed: 'Timed',
  count: 'Count',
  avoid: 'Protocol',
};

/** Habits → Edit: every habit grouped by routine/type, drag to reorder, tap to edit. */
export default function ManageHabitsScreen() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const { archived: archivedParam } = useLocalSearchParams<{
    archived?: string;
  }>();
  const habits = useDbQuery(
    'manage-habits',
    (db) => listHabits(db, dayConfig(settings), { includeArchived: true }),
    ['habits', 'routines'],
  );
  const routines = useDbQuery('routines', listRoutines, ['routines']);
  const [toastFor, setToastFor] = useState<number | null>(null);

  // Arrived from Edit habit → Archive: offer Undo.
  const [seenParam, setSeenParam] = useState<string | undefined>(undefined);
  if (archivedParam && archivedParam !== seenParam) {
    setSeenParam(archivedParam);
    setToastFor(Number(archivedParam));
  }
  useEffect(() => {
    if (toastFor === null) return;
    const timer = setTimeout(() => setToastFor(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toastFor]);

  const active = (habits ?? []).filter((h) => !h.archived);
  const archived = (habits ?? []).filter((h) => h.archived);
  const groups: { title: string; items: Habit[] }[] = [
    ...(routines ?? []).map((r) => ({
      title: r.name,
      items: active.filter((h) => h.routineId === r.id),
    })),
    {
      title: 'Growth',
      items: active.filter((h) => !h.routineId && h.category === 'growth' && h.type !== 'avoid'),
    },
    {
      title: 'Maintenance',
      items: active.filter(
        (h) => !h.routineId && h.category === 'maintenance' && h.type !== 'avoid',
      ),
    },
    {
      title: 'Protocols',
      items: active.filter((h) => !h.routineId && h.type === 'avoid'),
    },
  ].filter((g) => g.items.length > 0);

  const toastHabit = (habits ?? []).find((h) => h.id === toastFor);

  return (
    <View style={styles.root}>
      <Screen underHeader contentStyle={styles.content}>
        <Text serif size={34} style={styles.title}>
          Manage habits
        </Text>
        <Text size={13} color={colors.muted} style={styles.hint}>
          Drag ≡ to reorder. Tap a habit to edit, archive or delete it.
        </Text>

        {groups.map((group, i) => (
          <Animated.View key={group.title} entering={motion.enterItem(i)} style={styles.group}>
            <Label style={styles.groupLabel}>{group.title}</Label>
            <View style={styles.card}>
              <SortableList
                items={group.items}
                keyOf={(h) => h.id}
                rowHeight={ROW_HEIGHT}
                onReorder={(ids) => reorderHabits(db, ids)}
                renderRow={(habit, handle) => (
                  <HabitRow habit={habit} handle={handle} last={habit === group.items.at(-1)} />
                )}
              />
            </View>
          </Animated.View>
        ))}

        {archived.length > 0 ? (
          <Animated.View entering={motion.enterItem(groups.length)} style={styles.group}>
            <Label style={styles.groupLabel}>Archived</Label>
            <View style={styles.card}>
              {archived.map((habit, i) => (
                <View
                  key={habit.id}
                  style={[styles.archivedRow, i < archived.length - 1 && styles.divider]}>
                  <View style={styles.rowText}>
                    <Text size={15} color={colors.muted}>
                      {habit.name}
                    </Text>
                    <Text size={12} color={colors.muted}>
                      History kept
                    </Text>
                  </View>
                  <Button
                    label="Restore"
                    variant="tonal"
                    onPress={() => archiveHabit(db, habit.id, false)}
                  />
                </View>
              ))}
            </View>
          </Animated.View>
        ) : null}
      </Screen>

      {toastHabit ? (
        <Animated.View entering={motion.toastIn} exiting={motion.toastOut}>
          <UndoToast
            durationMs={TOAST_MS}
            onDismiss={() => setToastFor(null)}
            message={`Archived · ${toastHabit.name}`}
            onUndo={() => {
              archiveHabit(db, toastHabit.id, false);
              setToastFor(null);
            }}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

function HabitRow({ habit, handle, last }: { habit: Habit; handle: ReactNode; last: boolean }) {
  const detail = [
    typeLabel[habit.type],
    habit.quota
      ? `${habit.quota}${habit.type === 'timed' ? 'm' : habit.unit ? ` ${habit.unit}` : ''}`
      : null,
    habit.schedule.kind === 'weekly' ? `${habit.schedule.timesPerWeek}× a week` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={[styles.row, !last && styles.divider]}>
      {handle}
      <PressableScale
        onPress={() => push({ pathname: '/add-habit', params: { id: habit.id } })}
        accessibilityRole="button"
        accessibilityLabel={`Edit ${habit.name}`}
        style={styles.rowPress}>
        <View style={styles.rowText}>
          <Text size={15} numberOfLines={1}>
            {habit.name}
          </Text>
          <Text size={12} color={colors.muted}>
            {detail}
          </Text>
        </View>
        <ChevronRightIcon color={colors.muted} />
      </PressableScale>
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
  title: {
    paddingHorizontal: 4,
  },
  hint: {
    paddingHorizontal: 4,
    marginTop: -6,
  },
  group: {
    gap: 8,
  },
  groupLabel: {
    paddingTop: 6,
    paddingHorizontal: 4,
  },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  row: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 6,
    paddingRight: 16,
    backgroundColor: colors.card,
  },
  rowPress: {
    flex: 1,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  archivedRow: {
    minHeight: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
  },
});
