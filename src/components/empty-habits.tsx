import { useSQLiteContext } from 'expo-sqlite';
import { StyleSheet, View } from 'react-native';

import { createHabit, type HabitInput } from '@/db/repos/habits';
import { ensureRoutine } from '@/db/repos/routines';
import { EVERY_DAY } from '@/habits/model';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { push } from '@/navigation';
import { useSettings } from '@/settings/provider';
import { formatTimeOfDay } from '@/time';
import { Button, Card, colors, Label, PlusIcon, PressableScale, radius, Text } from '@/ui';

type Starter = {
  title: string;
  detail: string;
  input: HabitInput;
  routine?: 'wake_up';
};

/** No habits yet: one primary action plus three one-tap starters. */
export function EmptyHabits() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const daily = { kind: 'days', days: EVERY_DAY } as const;
  const bedtime = formatTimeOfDay(settings.bedtimeProtocol);

  const starters: Starter[] = [
    {
      title: 'Multivitamin',
      detail: 'Check · wake-up routine',
      routine: 'wake_up',
      input: {
        name: 'Multivitamin',
        type: 'check',
        category: 'maintenance',
        schedule: daily,
      },
    },
    {
      title: 'Read 30m',
      detail: 'Timed · growth',
      input: {
        name: 'Reading',
        type: 'timed',
        category: 'growth',
        pillar: 'Intelligent',
        quota: 30,
        schedule: daily,
      },
    },
    {
      title: `Phone off by ${bedtime}`,
      detail: 'Protocol · checked at night',
      input: {
        name: `Phone off by ${bedtime}`,
        type: 'avoid',
        category: 'growth',
        checkAt: settings.bedtimeProtocol,
        schedule: daily,
      },
    },
  ];

  // One starter at a time: a double tap must not create the habit twice.
  const { run } = useSingleFlight();
  const add = ({ input, routine }: Starter) =>
    run(async () => {
      const routineId = routine ? await ensureRoutine(db, routine) : null;
      await createHabit(db, { ...input, routineId });
    });

  return (
    <Card style={styles.card}>
      <View style={styles.intro}>
        <Text serif size={28}>
          Start with one habit
        </Text>
        <Text size={15} color={colors.muted}>
          Small and repeatable beats ambitious. Tap one to add it, or make your own.
        </Text>
      </View>

      <View style={styles.starters}>
        <Label>Starters</Label>
        {starters.map((starter) => (
          <PressableScale
            key={starter.title}
            onPress={() => add(starter)}
            accessibilityRole="button"
            accessibilityLabel={`Add ${starter.title}`}
            style={styles.starter}>
            <View style={styles.flex}>
              <Text size={15}>{starter.title}</Text>
              <Text size={12} color={colors.muted}>
                {starter.detail}
              </Text>
            </View>
            <View style={styles.plus}>
              <PlusIcon size={14} color={colors.text} />
            </View>
          </PressableScale>
        ))}
      </View>

      <Button label="Add your first habit" size="xl" onPress={() => push('/add-habit')} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 18,
    paddingVertical: 20,
  },
  intro: {
    gap: 6,
  },
  starters: {
    gap: 8,
  },
  starter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 14,
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    borderRadius: 16,
  },
  flex: {
    flex: 1,
  },
  plus: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
