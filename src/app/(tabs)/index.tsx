import { useSQLiteContext } from 'expo-sqlite';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ChillCreditCard } from '@/components/chill-credit-card';
import { FirstJunkCard } from '@/components/day-report/first-junk-card';
import { MissedProtocols } from '@/components/missed-protocols';
import { duration } from '@/components/day-report/format';
import { dayTypeLabel, dayTypeName, useDayType, useMarkDay } from '@/components/day-type';
import { RetroFocusCard } from '@/components/retro-focus-card';
import { useNotJunkUndo } from '@/components/not-junk-undo';
import { useWindowAnswers } from '@/components/unconfirmed';
import { UpNextCard } from '@/components/up-next-card';
import { setSetting } from '@/db/repos/settings';
import { getHabitsForDay } from '@/db/repos/day';
import { listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import { useOptimisticHabits } from '@/habits/optimistic';
import type { HabitDayState } from '@/habits/model';
import { useNow } from '@/hooks/use-now';
import { useToday } from '@/hooks/use-today';
import { push } from '@/navigation';
import { useMockModeValue } from '@/tracking/mock-mode';
import { useDayReport, useSaveTodaySnapshot } from '@/tracking/use-day-report';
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
  PressableScale,
  Rolling,
  Screen,
  SegmentedBar,
  Text,
} from '@/ui';

export default function TodayScreen() {
  const db = useSQLiteContext();
  const day = useToday();
  const mockMode = useMockModeValue();
  const now = useNow();
  const settings = useSettings();
  const habits = useOptimisticHabits(
    useDbQuery(`habits:${day}`, (db) => getHabitsForDay(db, day, settings), [
      'habits',
      'logs',
      'routines',
      'answers',
      'sessions',
      'settings',
    ]),
    day,
  );
  const routines = useDbQuery('routines', listRoutines, ['routines']);
  const report = useDayReport();
  useSaveTodaySnapshot(report);
  const dayType = useDayType(day);
  const typeLabel = dayTypeLabel(dayType);
  const dayMark = useMarkDay(day, dayType);
  const answers = useWindowAnswers();
  const notJunkToast = useNotJunkUndo();
  const restIdle = report.status === 'ready' && dayType === 'normal' ? report.restIdle : null;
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

  // Until habits and routines are read, show the cards empty, not "No growth habits yet".
  const loaded = habits !== undefined && routines !== undefined;
  const quotas = (habits ?? []).filter((h) => h.category === 'growth' && h.type !== 'avoid');
  // A sick day pauses every quota; a day off only the work ones.
  const liveQuotas = quotas.filter((q) => !q.paused);
  const quotasDone = liveQuotas.filter((q) => q.done).length;
  const wakeUpRoutine = routines?.find((r) => r.trigger === 'wake_up');
  const wakeUpHabits = (habits ?? []).filter(
    (h) => wakeUpRoutine && h.routineId === wakeUpRoutine.id,
  );
  const wakeUp = {
    done: wakeUpHabits.filter((h) => h.done).length,
    total: wakeUpHabits.length,
  };

  return (
    <View style={styles.root}>
      <Screen>
        <Animated.View entering={motion.enterItem(0)}>
          <View style={styles.header}>
            <View>
              <Text size={13} color={colors.muted}>
                {dateLine}
              </Text>
              {typeLabel ? (
                <Label color={colors.muted} weight={600} style={styles.mock}>
                  {typeLabel}
                </Label>
              ) : null}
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
        {report.status === 'ready' && report.retroAt ? (
          <Animated.View entering={motion.enterItem(1)}>
            <RetroFocusCard day={day} phoneOn={report.retroAt} />
          </Animated.View>
        ) : null}
        {/* No layout animation here: on Android it could leave the card shifted up over the
          header when the card above it appeared and went during loading. */}
        <Animated.View entering={motion.enterItem(1)}>
          <FirstJunkCard report={report} answers={answers} />
        </Animated.View>
        <MissedProtocols day={day} />
        {restIdle !== null ? (
          <Animated.View entering={motion.enterItem(1)} exiting={motion.fadeOut}>
            <Card style={styles.restCard}>
              <Text size={12} color={colors.muted} style={[styles.caps, styles.flex]} tabular>
                {`IDLE ${duration(restIdle)} · NO FOCUS`}
              </Text>
              <Chip label="Mark day off" variant="action" onPress={() => dayMark.mark('off')} />
              <PressableScale
                onPress={() => setSetting(db, 'restSuggestDismissedDay', day)}
                accessibilityRole="button"
                accessibilityLabel="Dismiss for today"
                style={styles.dismiss}>
                <Text size={18} color={colors.muted}>
                  ×
                </Text>
              </PressableScale>
            </Card>
          </Animated.View>
        ) : null}
        <Animated.View entering={motion.enterItem(2)}>
          <View style={styles.twoUp}>
            <ChillCreditCard report={report} />
            <Card style={styles.smallCard}>
              <Label>Wake-up routine</Label>
              {!loaded ? null : wakeUp.total > 0 ? (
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
              {!loaded ? null : quotas.length > 0 && liveQuotas.length === 0 ? (
                <Text size={13} color={colors.muted}>
                  Paused · {dayTypeName(dayType).toLowerCase()}
                </Text>
              ) : (
                <Rolling value={quotasDone}>
                  <Text size={13} color={colors.muted} tabular>
                    {quotasDone} of {liveQuotas.length}
                  </Text>
                </Rolling>
              )}
            </View>
            {!loaded ? null : quotas.length > 0 ? (
              <View style={styles.chips}>
                {quotas.map((q) => (
                  <Chip
                    key={q.id}
                    label={quotaLabel(q)}
                    variant={q.paused ? 'dashed' : q.done ? 'good' : 'default'}
                  />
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
      {answers.sheet}
      {answers.toast ?? dayMark.toast ?? notJunkToast}
    </View>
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
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  caps: {
    letterSpacing: 1.2,
  },
  flex: {
    flex: 1,
  },
  restCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  dismiss: {
    width: 32,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
