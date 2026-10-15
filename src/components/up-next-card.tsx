import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { getHabit } from '@/db/repos/habits';
import { getOpenSession, type Session } from '@/db/repos/sessions';
import { useDbQuery } from '@/db/use-db-query';
import type { HabitDayState } from '@/habits/model';
import { hasQuotas, pickUpNext } from '@/habits/up-next';
import { useSessionClock } from '@/hooks/use-session-clock';
import { push } from '@/navigation';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { Button, Card, CheckIcon, colors, Label, PressableScale, Text } from '@/ui';

/**
 * Bottom of Today: the running session, else the most useful unfinished quota (Start opens a
 * Live session for it), else "All quotas done today". The Protocol calendar's next block takes
 * this spot in Phase 5.
 */
export function UpNextCard({ habits }: { habits: HabitDayState[] }) {
  const settings = useSettings();
  const session = useDbQuery('open-session', getOpenSession, ['sessions']);
  const sessionHabit = useDbQuery(
    `habit:${session?.habitId}`,
    (db) => (session ? getHabit(db, session.habitId, dayConfig(settings)) : Promise.resolve(null)),
    ['habits'],
  );

  if (session && sessionHabit) return <RunningCard session={session} name={sessionHabit.name} />;
  if (session === undefined || !hasQuotas(habits)) return null;

  const next = pickUpNext(habits);
  if (!next) {
    return (
      <Card style={styles.card}>
        <CheckIcon color={colors.good} />
        <Text size={16} weight={500} color={colors.good} style={styles.flex}>
          All quotas done today
        </Text>
      </Card>
    );
  }

  const progress =
    next.type === 'timed'
      ? `${next.value}/${next.target}m`
      : `${next.value}/${next.target}${next.unit ? ` ${next.unit}` : ''}`;
  return (
    <Card style={styles.card}>
      <PressableScale
        onPress={() => router.navigate('/habits')}
        accessibilityRole="link"
        accessibilityHint="Opens Habits"
        style={styles.flex}>
        <Label style={styles.label}>Up next</Label>
        <Text size={16} weight={500} numberOfLines={1} style={styles.title}>
          {next.name} · <Text color={colors.muted}>{progress}</Text>
        </Text>
      </PressableScale>
      {next.type === 'timed' ? (
        <Button
          label="Start"
          onPress={() => push({ pathname: '/session', params: { habitId: next.id } })}
        />
      ) : null}
    </Card>
  );
}

/** Its own component so only this card re-renders every second. */
function RunningCard({ session, name }: { session: Session; name: string }) {
  const seconds = useSessionClock(session);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, '0');
  const elapsed = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  return (
    <Card style={styles.card}>
      <View style={styles.flex}>
        <Label style={styles.label}>{session.pausedAt ? 'Paused' : 'Running'}</Label>
        <Text size={16} weight={500} numberOfLines={1} style={styles.title}>
          {name} ·{' '}
          <Text color={session.pausedAt ? colors.offTask : colors.good} tabular>
            {elapsed}
          </Text>
        </Text>
      </View>
      <Button label="Open" onPress={() => push('/session')} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingLeft: 18,
    paddingRight: 14,
    minHeight: 72,
  },
  flex: {
    flex: 1,
  },
  label: {
    letterSpacing: 1,
  },
  title: {
    marginTop: 2,
  },
});
