import { useIsFocused } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ChillCreditCard } from '@/components/chill-credit-card';
import { FirstChillCard } from '@/components/first-chill-card';
import { PermissionCard } from '@/components/permission-card';
import { RetroFocusCard } from '@/components/retro-focus-card';
import { UpNextCard } from '@/components/up-next-card';
import { getHabitsForDay } from '@/db/repos/day';
import { listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import type { HabitDayState } from '@/habits/model';
import { useNow } from '@/hooks/use-now';
import { useToday } from '@/hooks/use-today';
import { push } from '@/navigation';
import { useMockModeValue } from '@/tracking/mock-mode';
import { useTrackingDay } from '@/tracking/use-tracking-day';
import { useSettings } from '@/settings/provider';
import { type Day, daysBetween, formatDayLabel, minuteOfDay } from '@/time';

import {
  BigNumber,
  Card,
  Chip,
  colors,
  GearIcon,
  IconButton,
  Label,
  motion,
  Rolling,
  Screen,
  SegmentedBar,
  Text,
} from '@/ui';

export default function TodayScreen() {
  const day = useToday();
  const mockMode = useMockModeValue();
  const now = useNow();
  // The day's timeline draws itself each time you come to Today.
  const focused = useIsFocused();
  const settings = useSettings();
  const habits = useDbQuery(`habits:${day}`, (db) => getHabitsForDay(db, day, settings));
  const routines = useDbQuery('routines', listRoutines);
  const tracking = useTrackingDay(day);
  // "Day 14": days since the first habit was added, counting today.
  const firstDay = (habits ?? []).reduce<Day | null>(
    (first, h) => (first === null || h.createdDay < first ? h.createdDay : first),
    null,
  );
  const dateLine = [formatDayLabel(day), firstDay && `Day ${daysBetween(firstDay, day) + 1}`]
    .filter(Boolean)
    .join(' · ');
  const greeting = [partOfDay(minuteOfDay(now, settings.timeZone)), settings.name]
    .filter(Boolean)
    .join(', ');

  const quotas = (habits ?? []).filter((h) => h.category === 'growth' && h.type !== 'avoid');
  const quotasDone = quotas.filter((q) => q.done).length;
  const wakeUpRoutine = routines?.find((r) => r.trigger === 'wake_up');
  const wakeUpHabits = (habits ?? []).filter(
    (h) => wakeUpRoutine && h.routineId === wakeUpRoutine.id,
  );
  const wakeUp = {
    done: wakeUpHabits.filter((h) => h.done).length,
    total: wakeUpHabits.length,
  };

  return (
    <Screen>
      <Animated.View entering={motion.enterItem(0)}>
        <View style={styles.header}>
          <View>
            <Text size={13} color={colors.muted}>
              {dateLine}
            </Text>
            {mockMode ? (
              <Label color={colors.offTask} weight={600} style={styles.mock}>
                {`Mock day · ${mockMode.scenario} · not your real data`}
              </Label>
            ) : null}
            <Text serif size={34} style={styles.greeting}>
              {greeting}
            </Text>
            {settings.anchor ? (
              <Text size={15} color={colors.action} style={styles.anchor}>
                {settings.anchor}
              </Text>
            ) : null}
          </View>
          <View style={styles.headerActions}>
            <IconButton
              variant="chip"
              accessibilityLabel="Settings"
              onPress={() => push('/settings')}>
              <GearIcon color={colors.text} />
            </IconButton>
          </View>
        </View>
      </Animated.View>
      {tracking.status === 'ready' && tracking.retroAt ? (
        <Animated.View entering={motion.enterItem(1)} exiting={motion.fadeOut}>
          <RetroFocusCard day={day} phoneOn={tracking.retroAt} />
        </Animated.View>
      ) : null}
      <Animated.View entering={motion.enterItem(1)} layout={motion.layout}>
        {tracking.status === 'permission' ? (
          <PermissionCard />
        ) : (
          <FirstChillCard tracking={tracking} focused={focused} />
        )}
      </Animated.View>
      <Animated.View entering={motion.enterItem(2)}>
        <View style={styles.twoUp}>
          <ChillCreditCard tracking={tracking} />
          <Card style={styles.smallCard}>
            <Label>Wake-up routine</Label>
            {wakeUp.total > 0 ? (
              <>
                <Rolling value={wakeUp.done} distance={10}>
                  <BigNumber value={wakeUp.done} unit={`/${wakeUp.total}`} />
                </Rolling>
                <SegmentedBar
                  height={6}
                  gap={4}
                  segmentRadius={3}
                  segments={wakeUpHabits.map((h) => ({
                    value: 1,
                    color: h.done ? colors.good : colors.chipBorder,
                  }))}
                />
              </>
            ) : (
              <Text size={12} color={colors.muted}>
                No wake-up routine yet
              </Text>
            )}
          </Card>
        </View>
      </Animated.View>
      <Animated.View entering={motion.enterItem(3)}>
        <Card style={styles.quotasCard}>
          <View style={styles.rowBaseline}>
            <Text size={16} weight={600}>
              {"Today's quotas"}
            </Text>
            <Rolling value={quotasDone}>
              <Text size={13} color={colors.muted} tabular>
                {quotasDone} of {quotas.length}
              </Text>
            </Rolling>
          </View>
          {quotas.length > 0 ? (
            <View style={styles.chips}>
              {quotas.map((q) => (
                <Chip key={q.id} label={quotaLabel(q)} variant={q.done ? 'good' : 'default'} />
              ))}
            </View>
          ) : (
            <Text size={13} color={colors.muted}>
              No growth habits yet
            </Text>
          )}
        </Card>
      </Animated.View>
      <Animated.View entering={motion.enterItem(4)}>
        <UpNextCard habits={habits ?? []} />
      </Animated.View>
    </Screen>
  );
}

function partOfDay(minute: number) {
  const hour = Math.floor(minute / 60);
  if (hour >= 5 && hour < 12) return 'Morning';
  if (hour >= 12 && hour < 17) return 'Afternoon';
  if (hour >= 17 && hour < 22) return 'Evening';
  return 'Late night';
}

function quotaLabel(habit: HabitDayState) {
  if (habit.done) return `${habit.name} · done`;
  if (habit.type === 'timed') return `${habit.name} ${habit.value}/${habit.target}m`;
  if (habit.type === 'count') return `${habit.name} ${habit.value}/${habit.target}`;
  return habit.name;
}

const styles = StyleSheet.create({
  mock: {
    marginTop: 4,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 4,
  },
  greeting: {
    lineHeight: 37,
    marginTop: 2,
  },
  anchor: {
    marginTop: 4,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rowBaseline: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  firstChillValue: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
  },
  twoUp: {
    flexDirection: 'row',
    gap: 12,
  },
  smallCard: {
    flex: 1,
    paddingVertical: 16,
    paddingHorizontal: 16,
    gap: 6,
  },
  quotasCard: {
    gap: 12,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});
