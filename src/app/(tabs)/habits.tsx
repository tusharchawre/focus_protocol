import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  CheckRow,
  GrowthRow,
  type HabitActions,
  isFinished,
  summarize,
} from '@/components/habit-rows';
import { MiniBars, SummaryCard, type SummaryCardProps } from '@/components/summary-card';
import { getHabitsForDay } from '@/db/repos/day';
import { logHabit, toggleCheckHabit } from '@/db/repos/logs';
import { listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import type { HabitDayState, Routine } from '@/habits/model';
import { isRoutineLater, routineStartTime } from '@/habits/routine-window';
import { useNow } from '@/hooks/use-now';
import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';
import { formatTimeOfDay, minuteOfDay } from '@/time';
import {
  Card,
  CardHeader,
  CheckIcon,
  colors,
  IconButton,
  Label,
  PlusIcon,
  Screen,
  Text,
} from '@/ui';

const routineWhen: Record<Routine['trigger'], string> = {
  wake_up: 'after waking · ',
  night: 'before bed · ',
  custom: '',
};

/**
 * Habits, grouped by state (design/screens/13-collapsed-cards.html): NEEDS YOU, IN PROGRESS,
 * DONE, LATER. Done and not-yet-started cards collapse to one row; tap to expand.
 */
export default function HabitsScreen() {
  const db = useSQLiteContext();
  const today = useToday();
  const now = useNow();
  const settings = useSettings();
  const habits = useDbQuery(`habits:${today}`, (db) => getHabitsForDay(db, today, settings));
  const routines = useDbQuery('routines', listRoutines);
  // Keys the user has flipped from their default (open for in-progress, closed otherwise).
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const flip = (key: string) =>
    setFlipped((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  /** Every card toggles between its full list and a one-row summary. */
  const collapsible = (
    key: string,
    defaultOpen: boolean,
    card: (onHeaderPress: () => void) => ReactNode,
    summary: Omit<SummaryCardProps, 'onPress'>,
  ) =>
    defaultOpen !== flipped.has(key) ? (
      card(() => flip(key))
    ) : (
      <SummaryCard key={key} {...summary} onPress={() => flip(key)} />
    );

  const actions: HabitActions = {
    toggle: (habit) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      toggleCheckHabit(db, habit.id, today, habit.done);
    },
    add: (habit, amount) => {
      const closesIt = !habit.done && habit.value + amount >= habit.target;
      if (closesIt) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      else Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      logHabit(db, habit.id, today, { value: amount });
    },
  };

  const all = habits ?? [];
  const loose = all.filter((h) => h.routineId === null);
  const growth = loose.filter((h) => h.category === 'growth' && h.type !== 'avoid');
  const maintenance = loose.filter((h) => h.category === 'maintenance' && h.type !== 'avoid');
  const protocols = all.filter((h) => h.type === 'avoid');

  const needsYou: ReactNode[] = [];
  const inProgress: ReactNode[] = [];
  const done: ReactNode[] = [];
  const later: ReactNode[] = [];

  // Protocols: anything missed or unmarked needs you; all kept is done.
  if (protocols.length > 0) {
    const missed = protocols.filter((h) => h.missed).length;
    const kept = protocols.filter((h) => h.done).length;
    const toMark = protocols.length - missed - kept;
    const card = (
      <SummaryCard
        key="protocols"
        disc={missed > 0 ? 'missed' : toMark > 0 ? 'unmarked' : 'kept'}
        title="Protocols"
        subtitle={[
          kept > 0 && `${kept} kept`,
          missed > 0 && `${missed} missed`,
          toMark > 0 && `${toMark} to mark`,
        ]
          .filter(Boolean)
          .join(' · ')}
        meta={missed > 0 ? 'Repair' : toMark > 0 ? 'Mark' : undefined}
        metaColor={colors.offTask}
        metaBold
        onPress={() => router.push('/protocols')}
      />
    );
    (missed + toMark > 0 ? needsYou : done).push(card);
  }

  // Routines: done → DONE, window not started → LATER, otherwise IN PROGRESS (open).
  for (const routine of routines ?? []) {
    const items = all.filter((h) => h.routineId === routine.id && h.type !== 'avoid');
    if (items.length === 0) continue;
    const key = `routine:${routine.id}`;
    const doneCount = items.filter((h) => h.done).length;
    const allDone = doneCount === items.length;
    const isLater = !allDone && isRoutineLater(routine.trigger, now, settings);
    const start = routineStartTime(routine.trigger, settings);
    const lastTs = Math.max(...items.map((h) => h.lastLogTs ?? 0));
    const card = collapsible(
      key,
      !allDone && !isLater,
      (onHeaderPress) => (
        <ListCard
          key={key}
          title={routine.name}
          detail={`${routineWhen[routine.trigger]}${doneCount}/${items.length}`}
          onHeaderPress={onHeaderPress}>
          {items.map((habit) => (
            <CheckRow key={habit.id} habit={habit} actions={actions} />
          ))}
        </ListCard>
      ),
      allDone
        ? {
            disc: 'kept',
            title: routine.name,
            subtitle: <MiniBars done={doneCount} total={items.length} />,
            meta: lastTs > 0 ? clock(lastTs, settings.timeZone) : undefined,
          }
        : isLater
          ? {
              disc: 'later',
              later: true,
              chevron: false,
              title: routine.name,
              subtitle: summarize(items.map((h) => h.name)),
              meta: start ? `from ${formatTimeOfDay(start)}` : undefined,
            }
          : {
              disc: 'unmarked',
              title: routine.name,
              subtitle: <MiniBars done={doneCount} total={items.length} />,
            },
    );
    (allDone ? done : isLater ? later : inProgress).push(card);
  }

  // Growth and Maintenance: open while anything is unfinished, collapsed once all are done.
  for (const [title, list, Row] of [
    ['Growth', growth, GrowthRow],
    ['Maintenance', maintenance, CheckRow],
  ] as const) {
    if (list.length === 0) continue;
    const key = `list:${title}`;
    const finished = list.filter(isFinished);
    const allDone = finished.length === list.length;
    const showDone = flipped.has(`show:${key}`);
    const rows = (items: HabitDayState[]) =>
      items.map((habit) => <Row key={habit.id} habit={habit} actions={actions} />);
    const card = collapsible(
      key,
      !allDone,
      (onHeaderPress) => (
        <ListCard
          key={key}
          title={title}
          detail={`${finished.length} of ${list.length} today`}
          onHeaderPress={onHeaderPress}>
          {allDone ? rows(list) : rows(list.filter((h) => !isFinished(h)))}
          {!allDone && showDone ? rows(finished) : null}
          {!allDone && finished.length > 0 ? (
            <Pressable
              onPress={() => flip(`show:${key}`)}
              accessibilityRole="button"
              style={styles.doneFooter}>
              <View style={styles.doneNames}>
                <CheckIcon size={14} color={colors.good} />
                <Text size={13} color={colors.muted} numberOfLines={1} style={styles.flex}>
                  {finished.map((h) => h.name).join(', ')} done
                </Text>
              </View>
              <Text size={13} color={colors.muted}>
                {showDone ? 'Hide' : 'Show'}
              </Text>
            </Pressable>
          ) : null}
        </ListCard>
      ),
      {
        disc: allDone ? 'kept' : 'unmarked',
        title,
        subtitle: summarize(
          (allDone ? list : list.filter((h) => !isFinished(h))).map((h) => h.name),
        ),
        meta: `${finished.length} of ${list.length}`,
      },
    );
    (allDone ? done : inProgress).push(card);
  }

  return (
    <Screen contentStyle={styles.content}>
      <View style={styles.header}>
        <Text serif size={34}>
          Habits
        </Text>
        <IconButton accessibilityLabel="Add habit" onPress={() => router.push('/add-habit')}>
          <PlusIcon color={colors.onLight} />
        </IconButton>
      </View>

      {habits !== undefined && all.length === 0 ? (
        <Card>
          <CardHeader title="No habits yet" />
          <Text size={15} color={colors.muted}>
            Tap + to add your first one.
          </Text>
        </Card>
      ) : null}

      <Group label="Needs you" color={colors.offTask} bold items={needsYou} />
      <Group label="In progress" items={inProgress} />
      <Group label="Done" color={colors.good} bold items={done} />
      <Group label="Later" items={later} />
    </Screen>
  );
}

function Group({
  label,
  items,
  color = colors.muted,
  bold = false,
}: {
  label: string;
  items: ReactNode[];
  color?: string;
  bold?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <>
      <Label color={color} weight={bold ? 600 : 400} style={styles.groupLabel}>
        {label}
      </Label>
      {items}
    </>
  );
}

/** An open card: header + rows. Tapping the header collapses it to a summary row. */
function ListCard({
  title,
  detail,
  onHeaderPress,
  children,
}: {
  title: string;
  detail: string;
  onHeaderPress: () => void;
  children: ReactNode;
}) {
  return (
    <Card style={styles.listCard}>
      <Pressable
        onPress={onHeaderPress}
        accessibilityRole="button"
        accessibilityState={{ expanded: true }}
        accessibilityHint="Collapses the card">
        <CardHeader title={title} detail={detail} />
      </Pressable>
      {children}
    </Card>
  );
}

/** '11:24 AM' for a timestamp in the user's timezone. */
function clock(ts: number, timeZone: string) {
  const m = minuteOfDay(ts, timeZone);
  return formatTimeOfDay(
    `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
  );
}

const styles = StyleSheet.create({
  content: {
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  groupLabel: {
    paddingTop: 6,
    paddingHorizontal: 4,
  },
  listCard: {
    paddingVertical: 14,
    gap: 12,
  },
  doneFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#222222',
  },
  doneNames: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  flex: {
    flex: 1,
  },
});
