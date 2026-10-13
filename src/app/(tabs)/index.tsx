import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { getHabitsForDay } from '@/db/repos/day';
import { listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import type { HabitDayState } from '@/habits/model';
import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';

import {
  Badge,
  BigNumber,
  Button,
  Card,
  Chip,
  colors,
  Label,
  Screen,
  SegmentedBar,
  Text,
} from '@/ui';

// Static sample data for the parts that need tracking (First chill, chill credit) or the
// calendar (next block). Quotas and the wake-up routine come from the database.
const today = {
  dateLine: 'Mon, 12 Oct · Day 14',
  greeting: 'Afternoon, Tushar',
  anchor: 'I want to be incredibly powerful.',
  level: 6,
  firstChill: { time: '1:40', period: ' PM', earned: true, focusBlocksBefore: 2 },
  timeline: [
    { value: 30, color: colors.chipBorder },
    { value: 26, color: colors.good },
    { value: 8, color: colors.offTask },
    { value: 36, color: colors.chip },
  ],
  timelineLabels: ['Off overnight 7h 35m', 'Work', 'Phone', 'Rest of day'],
  chillCreditMinutes: 25,
  next: { time: '2:00–4:00 PM', title: 'Focus · Finish UBA PR' },
};

export default function TodayScreen() {
  const day = useToday();
  const settings = useSettings();
  const habits = useDbQuery(`habits:${day}`, (db) => getHabitsForDay(db, day, settings));
  const routines = useDbQuery('routines', listRoutines);
  const { firstChill, next } = today;

  const quotas = (habits ?? []).filter((h) => h.category === 'growth' && h.type !== 'avoid');
  const quotasDone = quotas.filter((q) => q.done).length;
  const wakeUpRoutine = routines?.find((r) => r.trigger === 'wake_up');
  const wakeUpHabits = (habits ?? []).filter(
    (h) => wakeUpRoutine && h.routineId === wakeUpRoutine.id,
  );
  const wakeUp = { done: wakeUpHabits.filter((h) => h.done).length, total: wakeUpHabits.length };

  return (
    <Screen>
      <View style={styles.header}>
        <View>
          <Text size={13} color={colors.muted}>
            {today.dateLine}
          </Text>
          <Text serif size={34} style={styles.greeting}>
            {today.greeting}
          </Text>
          <Text size={15} color={colors.action} style={styles.anchor}>
            {today.anchor}
          </Text>
        </View>
        <Chip label={`Lv ${today.level}`} size="sm" weight={600} />
      </View>

      <Card>
        <View style={styles.rowBetween}>
          <Label>First chill</Label>
          <Badge
            label={firstChill.earned ? 'Earned' : 'Slip'}
            tone={firstChill.earned ? 'good' : 'offTask'}
          />
        </View>
        <View style={styles.firstChillValue}>
          <BigNumber value={firstChill.time} unit={firstChill.period} size={50} unitSize={20} />
          <Text size={13} color={colors.muted}>
            after {firstChill.focusBlocksBefore} focus blocks
          </Text>
        </View>
        <SegmentedBar
          segments={today.timeline}
          accessibilityLabel="Day timeline: phone off overnight, work, phone, rest of day"
        />
        <View style={styles.rowBetween}>
          {today.timelineLabels.map((label) => (
            <Text key={label} size={12} color={colors.muted}>
              {label}
            </Text>
          ))}
        </View>
      </Card>

      <View style={styles.twoUp}>
        <Card style={styles.smallCard}>
          <Label>Chill credit</Label>
          <BigNumber value={today.chillCreditMinutes} unit="m" />
          <Text size={12} color={colors.muted}>
            +15m per focus hour
          </Text>
        </Card>
        <Card style={styles.smallCard}>
          <Label>Wake-up routine</Label>
          {wakeUp.total > 0 ? (
            <>
              <BigNumber value={wakeUp.done} unit={`/${wakeUp.total}`} />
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

      <Card style={styles.quotasCard}>
        <View style={styles.rowBaseline}>
          <Text size={16} weight={600}>
            {"Today's quotas"}
          </Text>
          <Text size={13} color={colors.muted}>
            {quotasDone} of {quotas.length}
          </Text>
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

      <Card style={styles.nextCard}>
        <View style={styles.nextText}>
          <Label style={styles.nextLabel}>{`Next · ${next.time}`}</Label>
          <Text size={16} weight={500} style={styles.nextTitle}>
            {next.title}
          </Text>
        </View>
        <Button label="Start" onPress={() => router.push('/session')} />
      </Card>
    </Screen>
  );
}

function quotaLabel(habit: HabitDayState) {
  if (habit.done) return `${habit.name} · done`;
  if (habit.type === 'timed') return `${habit.name} ${habit.value}/${habit.target}m`;
  if (habit.type === 'count') return `${habit.name} ${habit.value}/${habit.target}`;
  return habit.name;
}

const styles = StyleSheet.create({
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
  nextCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingLeft: 18,
    paddingRight: 14,
  },
  nextText: {
    flex: 1,
  },
  nextLabel: {
    letterSpacing: 1,
  },
  nextTitle: {
    marginTop: 2,
  },
});
