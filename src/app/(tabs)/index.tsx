import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { FirstJunkCard } from '@/components/day-report/first-junk-card';
import { BlockerOffStrip } from '@/components/blocker-off';
import { ThisMacCard } from '@/components/this-mac-card';
import { duration } from '@/components/day-report/format';
import { dayTypeLabel, dayTypeName, useDayType, useMarkDay } from '@/components/day-type';
import { markBootReady } from '@/boot/ready';
import { RetroFocusCard } from '@/components/retro-focus-card';
import { useNotJunkUndo } from '@/components/not-junk-undo';
import { useWindowAnswers } from '@/components/unconfirmed';
import { UpNextCard } from '@/components/up-next-card';
import { setSetting } from '@/db/repos/settings';
import { getHabitsForDay } from '@/db/repos/day';
import { listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import { useOptimisticHabits } from '@/habits/optimistic';
import { todayRows } from '@/habits/today-rows';
import { useNow } from '@/hooks/use-now';
import { useToday } from '@/hooks/use-today';
import { push } from '@/navigation';
import { useMockModeValue } from '@/tracking/mock-mode';
import { useDayReport, useSaveTodaySnapshot } from '@/tracking/use-day-report';
import { useSettings } from '@/settings/provider';
import { type Day, daysBetween, formatDayLabel, minuteOfDay } from '@/time';

import {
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

  // Until habits and routines are read, show the card empty, not "No habits today".
  const loaded = habits !== undefined && routines !== undefined;
  const rows = todayRows(habits ?? [], routines ?? []);
  // The boot splash waits for this: the database is open and Today has its first data.
  const firstData = loaded && report.status !== 'loading';
  useEffect(() => {
    if (firstData) markBootReady();
  }, [firstData]);
  // A sick day pauses every habit; a day off only the work ones.
  const live = rows.filter((r) => !r.paused);
  const rowsDone = live.filter((r) => r.done).length;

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
        <BlockerOffStrip />
        <Animated.View entering={motion.enterItem(1)}>
          <FirstJunkCard report={report} answers={answers} />
        </Animated.View>
        <ThisMacCard day={day} />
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
          <Card style={styles.todayCard}>
            <View style={styles.rowBaseline}>
              <Label>Today</Label>
              {!loaded || rows.length === 0 ? null : live.length === 0 ? (
                <Text size={12} color={colors.muted} style={styles.caps}>
                  {`PAUSED · ${dayTypeName(dayType).toUpperCase()}`}
                </Text>
              ) : (
                <Rolling value={rowsDone}>
                  <Text size={12} color={colors.muted} style={styles.caps} tabular>
                    {`${rowsDone} / ${live.length}`}
                  </Text>
                </Rolling>
              )}
            </View>
            {!loaded ? null : rows.length > 0 ? (
              rows.map((r) => (
                <View key={r.key} style={styles.habitRow}>
                  <Text
                    size={15}
                    numberOfLines={1}
                    color={r.paused ? colors.muted : colors.text}
                    style={styles.flex}>
                    {r.name}
                  </Text>
                  <Text
                    size={13}
                    tabular
                    color={r.paused ? colors.muted : r.done ? colors.good : colors.muted}>
                    {r.paused ? 'PAUSED' : r.amount}
                  </Text>
                </View>
              ))
            ) : (
              <Text size={13} color={colors.muted}>
                No habits today
              </Text>
            )}
          </Card>
        </Animated.View>
        <Animated.View entering={motion.enterItem(3)}>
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

const styles = StyleSheet.create({
  todayCard: {
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
  },
  habitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 32,
  },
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
  rowBaseline: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
});
