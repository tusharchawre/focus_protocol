import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import { CountSheet } from '@/components/count-habit';
import { EmptyHabits } from '@/components/empty-habits';
import { PastDaysSheet } from '@/components/past-days-sheet';
import { push } from '@/navigation';
import {
  CheckRow,
  GrowthRow,
  type HabitActions,
  isFinished,
  summarize,
} from '@/components/habit-rows';
import { ExpandableCard } from '@/components/expandable-card';
import { MiniBars, SummaryCard } from '@/components/summary-card';
import { getHabitsForDay } from '@/db/repos/day';
import { logHabit, setDayTotal, toggleCheckHabit } from '@/db/repos/logs';
import { listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import { expectDayTotal, useOptimisticHabits } from '@/habits/optimistic';
import type { HabitCategory, HabitDayState } from '@/habits/model';
import { isRoutineLater, routineStartTime } from '@/habits/routine-window';
import { useNow } from '@/hooks/use-now';
import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';
import { formatTimeOfDay, minuteOfDay } from '@/time';
import {
  CheckIcon,
  colors,
  IconButton,
  Label,
  motion,
  PlusIcon,
  Screen,
  Text,
  PressableScale,
  haptic,
  UnderlineTabs,
} from '@/ui';

/**
 * How long a just-finished card stays put, showing its green disc, before moving to DONE;
 * counted from the last tap, so a run of quick taps never lands on a row that slid into place.
 */
const HOLD_MS = 1200;

type Group = 'progress' | 'done' | 'later';

/**
 * Habits, grouped by state (design/screens/13-collapsed-cards.html): NEEDS YOU, IN PROGRESS,
 * DONE, LATER. Done and not-yet-started cards collapse to one row; tap to expand.
 */
export default function HabitsScreen() {
  const db = useSQLiteContext();
  const today = useToday();
  const now = useNow();
  const settings = useSettings();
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
  const routines = useDbQuery('routines', listRoutines, ['routines']);
  // Keys the user has flipped from their default (open for in-progress, closed otherwise).
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const flip = (key: string) =>
    setFlipped((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  /** Open state of a card: its group's default, unless the user flipped it while in that group. */
  const isOpen = (flipKey: string, defaultOpen: boolean) => defaultOpen !== flipped.has(flipKey);

  // Hold the win: a card that just finished keeps its old group for HOLD_MS, so its disc
  // turns green in place before the card collapses and moves down to DONE.
  const [seen, setSeen] = useState<Record<string, Group>>({});
  const [held, setHeld] = useState<Record<string, Group>>({});
  const groupsNow: Record<string, Group> = {};
  const justFinished: Record<string, Group> = {};
  const place = (key: string, group: Group): Group => {
    groupsNow[key] = group;
    const before = seen[key];
    if (group === 'done' && before && before !== 'done' && !held[key]) justFinished[key] = before;
    return group === 'done' ? (held[key] ?? justFinished[key] ?? group) : group;
  };
  // Bumped on every tap on a habit: restarts the hold.
  const [lastTap, setLastTap] = useState(0);
  const heldCount = Object.keys(held).length;
  useEffect(() => {
    if (heldCount > 0) haptic.success();
  }, [heldCount]);
  useEffect(() => {
    if (heldCount === 0) return;
    const timer = setTimeout(() => setHeld({}), HOLD_MS);
    return () => clearTimeout(timer);
  }, [heldCount, lastTap]);

  // The count keypad sheet lives on the screen so a row moving groups can't unmount it open.
  const [countSheet, setCountSheet] = useState<{
    habitId: number;
    open: boolean;
    key: number;
  }>();

  // The past-days sheet for a check habit, also on the screen for the same reason.
  const [pastSheet, setPastSheet] = useState<{ habitId: number; open: boolean; key: number }>();

  const actions: HabitActions = {
    toggle: (habit) => {
      setLastTap((n) => n + 1);
      expectDayTotal(habit.id, today, habit.done ? 0 : 1);
      toggleCheckHabit(db, habit.id, today, habit.done);
    },
    openPast: (habit) => {
      haptic.commit();
      setPastSheet((prev) => ({ habitId: habit.id, open: true, key: (prev?.key ?? 0) + 1 }));
    },
    add: (habit, amount) => {
      setLastTap((n) => n + 1);
      const closesIt = !habit.done && habit.value + amount >= habit.target;
      if (closesIt) haptic.success();
      expectDayTotal(habit.id, today, habit.value + amount);
      logHabit(db, habit.id, today, { value: amount });
    },
    openCount: (habit) => {
      haptic.commit();
      setCountSheet((prev) => ({
        habitId: habit.id,
        open: true,
        key: (prev?.key ?? 0) + 1,
      }));
    },
  };

  // All · Growth · Maintenance (design/screens/02): protocols count as growth; a routine card
  // keeps only its habits of that kind.
  const [filter, setFilter] = useState<'all' | HabitCategory>('all');
  const everything = habits ?? [];
  const all = filter === 'all' ? everything : everything.filter((h) => h.category === filter);
  const loose = all.filter((h) => h.routineId === null);
  const growth = loose.filter((h) => h.category === 'growth' && h.type !== 'avoid');
  const maintenance = loose.filter((h) => h.category === 'maintenance' && h.type !== 'avoid');
  const protocols = all.filter((h) => h.type === 'avoid');

  const needsYou: Item[] = [];
  const inProgress: Item[] = [];
  const done: Item[] = [];
  const later: Item[] = [];

  // Protocols: anything missed or unmarked needs you; all kept is done.
  if (protocols.length > 0) {
    const missed = protocols.filter((h) => h.missed).length;
    const kept = protocols.filter((h) => h.done).length;
    const toMark = protocols.length - missed - kept;
    const card = (
      <SummaryCard
        disc={missed > 0 ? 'missed' : toMark > 0 ? 'unmarked' : 'kept'}
        title="Protocols"
        subtitle={[
          kept > 0 && `${kept} kept`,
          missed > 0 && `${missed} missed`,
          toMark > 0 && `${toMark} to mark`,
        ]
          .filter(Boolean)
          .join(' · ')}
        meta={missed > 0 ? 'Missed' : toMark > 0 ? 'Mark' : undefined}
        metaColor={colors.offTask}
        metaBold
        onPress={() => push('/protocols')}
      />
    );
    (missed + toMark > 0 ? needsYou : done).push({
      key: 'protocols',
      node: card,
    });
  }

  // Routines: done → DONE, window not started → LATER, otherwise IN PROGRESS (open).
  for (const routine of routines ?? []) {
    const items = all.filter((h) => h.routineId === routine.id && h.type !== 'avoid');
    if (items.length === 0) continue;
    const key = `routine:${routine.id}`;
    const doneCount = items.filter((h) => h.done).length;
    const allDone = doneCount === items.length;
    const isLater = !allDone && isRoutineLater(routine.trigger, now, settings);
    const group = place(key, allDone ? 'done' : isLater ? 'later' : 'progress');
    // A flip only applies within the group it was made in.
    const flipKey = `${key}:${group}`;
    const open = isOpen(flipKey, group === 'progress');
    const start = routineStartTime(routine.trigger, settings);
    const lastTs = Math.max(...items.map((h) => h.lastLogTs ?? 0));
    const card = (
      <ExpandableCard
        open={open}
        onToggle={() => flip(flipKey)}
        disc={allDone ? 'kept' : isLater ? 'later' : 'unmarked'}
        later={isLater}
        title={routine.name}
        subtitle={
          isLater && !open ? (
            summarize(items.map((h) => h.name))
          ) : (
            <MiniBars done={doneCount} total={items.length} />
          )
        }
        meta={
          allDone && lastTs > 0
            ? clock(lastTs, settings.timeZone)
            : isLater && start
              ? `from ${formatTimeOfDay(start)}`
              : undefined
        }>
        {items.map((habit) => (
          <CheckRow key={habit.id} habit={habit} actions={actions} />
        ))}
      </ExpandableCard>
    );
    ({ done, later, progress: inProgress })[group].push({ key, node: card });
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
    const group = place(key, allDone ? 'done' : 'progress');
    const flipKey = `${key}:${group}`;
    const open = isOpen(flipKey, group !== 'done');
    const showDone = flipped.has(`show:${key}`);
    const rows = (items: HabitDayState[]) =>
      items.map((habit) => <Row key={habit.id} habit={habit} actions={actions} />);
    const card = (
      <ExpandableCard
        open={open}
        onToggle={() => flip(flipKey)}
        disc={allDone ? 'kept' : 'unmarked'}
        title={title}
        subtitle={
          open
            ? title === 'Growth'
              ? 'in Review totals'
              : 'streak only'
            : summarize((allDone ? list : list.filter((h) => !isFinished(h))).map((h) => h.name))
        }
        meta={`${finished.length} of ${list.length}`}>
        {allDone ? rows(list) : rows(list.filter((h) => !isFinished(h)))}
        {!allDone && showDone ? rows(finished) : null}
        {!allDone && finished.length > 0 ? (
          <PressableScale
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
          </PressableScale>
        ) : null}
      </ExpandableCard>
    );
    (group === 'done' ? done : inProgress).push({ key, node: card });
  }

  // Remember this render's groups; start holding anything that just finished.
  if (Object.keys(justFinished).length > 0) setHeld({ ...held, ...justFinished });
  if (JSON.stringify(groupsNow) !== JSON.stringify(seen)) setSeen(groupsNow);

  const groups: [string, Item[], string, boolean][] = [
    ['Needs you', needsYou, colors.offTask, true],
    ['In progress', inProgress, colors.muted, false],
    ['Done', done, colors.good, true],
    ['Later', later, colors.muted, false],
  ];
  const items: Item[] = groups.flatMap(([label, list, color, bold]) =>
    list.length === 0
      ? []
      : [
          {
            key: `label:${label}`,
            node: (
              <Label color={color} weight={bold ? 600 : 400} style={styles.groupLabel}>
                {label}
              </Label>
            ),
          },
          ...list,
        ],
  );
  const countHabit = everything.find((h) => h.id === countSheet?.habitId);
  const pastHabit = everything.find((h) => h.id === pastSheet?.habitId);

  return (
    <>
      <Screen contentStyle={styles.content}>
        <View style={styles.header}>
          <Text serif size={34}>
            Habits
          </Text>
          <View style={styles.headerActions}>
            {everything.length > 0 ? (
              <PressableScale
                onPress={() => push('/manage-habits')}
                accessibilityRole="button"
                accessibilityLabel="Edit habits"
                style={styles.edit}>
                <Text size={15} color={colors.action}>
                  Edit
                </Text>
              </PressableScale>
            ) : null}
            <IconButton accessibilityLabel="Add habit" onPress={() => push('/add-habit')}>
              <PlusIcon color={colors.onLight} />
            </IconButton>
          </View>
        </View>

        {everything.length > 0 ? <Summary habits={everything} /> : null}

        {everything.length > 0 ? (
          <View style={styles.filters}>
            <UnderlineTabs
              accessibilityLabel="Show"
              value={filter}
              onChange={setFilter}
              tabs={[
                { value: 'all', label: 'All' },
                { value: 'growth', label: 'Growth' },
                { value: 'maintenance', label: 'Maintenance' },
              ]}
            />
          </View>
        ) : null}

        {habits !== undefined && everything.length === 0 ? (
          <Animated.View entering={motion.enterItem(0)}>
            <EmptyHabits />
          </Animated.View>
        ) : null}

        {items.map((item, i) => (
          // Mounting staggers in once; later changes only animate layout (collapse, reorder).
          <Animated.View
            key={item.key}
            layout={motion.layout}
            entering={motion.enterItem(Math.min(i, 8))}
            exiting={motion.fadeOut}>
            <LayoutAnimationConfig skipEntering>{item.node}</LayoutAnimationConfig>
          </Animated.View>
        ))}
      </Screen>

      {countHabit && countSheet ? (
        <CountSheet
          key={countSheet.key}
          habit={countHabit}
          today={today}
          visible={countSheet.open}
          onClose={() => setCountSheet({ ...countSheet, open: false })}
          onSubmit={(mode, n, day) => {
            setCountSheet({ ...countSheet, open: false });
            if (day !== today) {
              // A past day: no optimistic total, the screen shows today.
              haptic.commit();
              if (mode === 'add') logHabit(db, countHabit.id, day, { value: n });
              else setDayTotal(db, countHabit.id, day, n);
            } else if (mode === 'add') actions.add(countHabit, n);
            else {
              if (!countHabit.done && n >= countHabit.target) haptic.success();
              expectDayTotal(countHabit.id, today, n);
              setDayTotal(db, countHabit.id, today, n);
            }
          }}
        />
      ) : null}

      {pastHabit && pastSheet ? (
        <PastDaysSheet
          key={pastSheet.key}
          habit={pastHabit}
          today={today}
          visible={pastSheet.open}
          onClose={() => setPastSheet({ ...pastSheet, open: false })}
        />
      ) : null}
    </>
  );
}

type Item = { key: string; node: ReactNode };

/** '11:24' for a timestamp in the user's timezone. */
/**
 * The page's three numbers (the redesign): done today out of what counts today, the best streak
 * running, and this week's quota habits so far.
 */
function Summary({ habits }: { habits: HabitDayState[] }) {
  const live = habits.filter((h) => !h.paused);
  const done = live.filter((h) => h.done).length;
  const best = Math.max(0, ...habits.map((h) => h.streak ?? 0));
  const weekly = habits.filter((h) => h.week);
  const weekDone = weekly.reduce((sum, h) => sum + Math.min(h.week!.done, h.week!.target), 0);
  const weekTarget = weekly.reduce((sum, h) => sum + h.week!.target, 0);
  return (
    <View style={styles.summary}>
      <View style={styles.stat}>
        <Text serif size={34} tabular>
          {done}
          <Text serif size={34} color={colors.muted}>
            {`/${live.length}`}
          </Text>
        </Text>
        <Text size={12} color={colors.muted}>
          done today
        </Text>
      </View>
      <View style={styles.stat}>
        <Text serif size={34} color={best > 0 ? colors.good : colors.muted} tabular>
          {best}
        </Text>
        <Text size={12} color={colors.muted}>
          best streak
        </Text>
      </View>
      {weekTarget > 0 ? (
        <View style={styles.stat}>
          <Text serif size={34} tabular>
            {weekDone}
            <Text serif size={34} color={colors.muted}>
              {`/${weekTarget}`}
            </Text>
          </Text>
          <Text size={12} color={colors.muted}>
            this week
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function clock(ts: number, timeZone: string) {
  const m = minuteOfDay(ts, timeZone);
  return formatTimeOfDay(
    `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
  );
}

const styles = StyleSheet.create({
  filters: {
    paddingHorizontal: 4,
  },
  summary: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  stat: {
    flex: 1,
    gap: 2,
  },
  content: {
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  edit: {
    minHeight: 44,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
  groupLabel: {
    paddingTop: 6,
    paddingHorizontal: 4,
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
