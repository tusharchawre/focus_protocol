import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { createHabit } from '@/db/repos/habits';
import { createRoutine, ensureRoutine, listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import { EVERY_DAY, type HabitCategory, type HabitType, type Schedule } from '@/habits/model';
import {
  Button,
  Chip,
  ChoiceCard,
  CircleToggle,
  colors,
  Label,
  SegmentedControl,
  Text,
  TextField,
} from '@/ui';

const types: { value: HabitType; label: string }[] = [
  { value: 'check', label: 'Check' },
  { value: 'timed', label: 'Timed' },
  { value: 'count', label: 'Count' },
  { value: 'avoid', label: 'Avoid' },
];

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WEEKDAYS = 0b0011111;
const WEEKENDS = 0b1100000;

/** 'wake_up' / 'night' are created on first use; a number is an existing custom routine. */
type RoutineChoice = 'none' | 'wake_up' | 'night' | 'new' | number;

export default function AddHabitScreen() {
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const customRoutines = useDbQuery('routines', async (db) =>
    (await listRoutines(db)).filter((r) => r.trigger === 'custom'),
  );

  const [name, setName] = useState('');
  const [type, setType] = useState<HabitType>('check');
  const [category, setCategory] = useState<HabitCategory>('growth');
  const [routine, setRoutine] = useState<RoutineChoice>('none');
  const [newRoutineName, setNewRoutineName] = useState('');
  const [whenThen, setWhenThen] = useState('');
  const [quota, setQuota] = useState('');
  const [scheduleKind, setScheduleKind] = useState<Schedule['kind']>('days');
  const [days, setDays] = useState(EVERY_DAY);
  const [timesPerWeek, setTimesPerWeek] = useState(3);
  const [saving, setSaving] = useState(false);

  const needsQuota = type === 'timed' || type === 'count';
  const quotaValue = Number.parseInt(quota, 10);
  const valid =
    name.trim().length > 0 &&
    (!needsQuota || quotaValue > 0) &&
    (scheduleKind === 'weekly' || days !== 0) &&
    (routine !== 'new' || newRoutineName.trim().length > 0);

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    try {
      let routineId: number | null = null;
      if (routine === 'wake_up' || routine === 'night')
        routineId = await ensureRoutine(db, routine);
      else if (routine === 'new') routineId = await createRoutine(db, newRoutineName);
      else if (typeof routine === 'number') routineId = routine;

      await createHabit(db, {
        name,
        type,
        category,
        routineId,
        quota: needsQuota ? quotaValue : null,
        whenThen,
        schedule:
          scheduleKind === 'weekly' ? { kind: 'weekly', timesPerWeek } : { kind: 'days', days },
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: 28 + insets.bottom }]}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} accessibilityRole="button" style={styles.cancel}>
            <Text size={16} color={colors.action}>
              Cancel
            </Text>
          </Pressable>
          <Text size={16} weight={600}>
            New habit
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        <TextField
          label="What's the habit?"
          display
          value={name}
          onChangeText={setName}
          placeholder="Multivitamin"
          autoFocus
          returnKeyType="next"
        />

        <Section label="Type">
          <SegmentedControl options={types} value={type} onChange={setType} />
        </Section>

        {needsQuota ? (
          <TextField
            label={type === 'timed' ? 'Daily quota (minutes)' : 'Daily target'}
            value={quota}
            onChangeText={(text) => setQuota(text.replace(/[^0-9]/g, ''))}
            keyboardType="number-pad"
            placeholder={type === 'timed' ? '30' : '10'}
          />
        ) : null}

        <Section label="Counts as">
          <View style={styles.choices}>
            <ChoiceCard
              title="Growth"
              subtitle="adds to score + pillar"
              selected={category === 'growth'}
              onPress={() => setCategory('growth')}
            />
            <ChoiceCard
              title="Maintenance"
              subtitle="streak only, light"
              selected={category === 'maintenance'}
              onPress={() => setCategory('maintenance')}
            />
          </View>
        </Section>

        <Section label="Part of a routine">
          <View style={styles.wrap}>
            <RoutineChip label="Wake-up" value="wake_up" current={routine} onChange={setRoutine} />
            <RoutineChip label="Night" value="night" current={routine} onChange={setRoutine} />
            {customRoutines?.map((r) => (
              <RoutineChip
                key={r.id}
                label={r.name}
                value={r.id}
                current={routine}
                onChange={setRoutine}
              />
            ))}
            <RoutineChip label="None" value="none" current={routine} onChange={setRoutine} />
            <Chip
              label="New routine"
              size="xl"
              variant={routine === 'new' ? 'selected' : 'dashed'}
              onPress={() => setRoutine('new')}
            />
          </View>
          {routine === 'new' ? (
            <TextField
              label="Routine name"
              value={newRoutineName}
              onChangeText={setNewRoutineName}
              placeholder="Gym routine"
            />
          ) : null}
        </Section>

        <TextField
          label="When / then"
          value={whenThen}
          onChangeText={setWhenThen}
          placeholder="After my glass of water, I take the multivitamin"
        />

        <Section label="Schedule">
          <View style={styles.days}>
            {scheduleKind === 'days'
              ? DAY_LETTERS.map((letter, i) => (
                  <CircleToggle
                    key={i}
                    label={letter}
                    accessibilityLabel={DAY_NAMES[i]}
                    selected={(days & (1 << i)) !== 0}
                    onPress={() => setDays((d) => d ^ (1 << i))}
                  />
                ))
              : DAY_LETTERS.map((_, i) => (
                  <CircleToggle
                    key={i}
                    label={String(i + 1)}
                    accessibilityLabel={`${i + 1} times a week`}
                    selected={timesPerWeek === i + 1}
                    onPress={() => setTimesPerWeek(i + 1)}
                  />
                ))}
          </View>
          <Pressable
            onPress={() => setScheduleKind((k) => (k === 'days' ? 'weekly' : 'days'))}
            accessibilityRole="button"
            style={styles.scheduleSwitch}>
            <Text size={12} color={colors.muted}>
              {scheduleKind === 'days'
                ? `${daysSummary(days)} · or switch to "X times a week"`
                : `${timesPerWeek} ${timesPerWeek === 1 ? 'time' : 'times'} a week · or switch to specific days`}
            </Text>
          </Pressable>
        </Section>

        <Button
          label="Add habit"
          size="xl"
          disabled={!valid || saving}
          onPress={save}
          style={styles.submit}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Label>{label}</Label>
      {children}
    </View>
  );
}

function RoutineChip({
  label,
  value,
  current,
  onChange,
}: {
  label: string;
  value: RoutineChoice;
  current: RoutineChoice;
  onChange: (value: RoutineChoice) => void;
}) {
  return (
    <Chip
      label={label}
      size="xl"
      variant={current === value ? 'selected' : 'default'}
      onPress={() => onChange(value)}
    />
  );
}

function daysSummary(days: number) {
  if (days === EVERY_DAY) return 'Every day';
  if (days === WEEKDAYS) return 'Weekdays';
  if (days === WEEKENDS) return 'Weekends';
  if (days === 0) return 'Pick at least one day';
  let count = 0;
  for (let i = 0; i < 7; i++) if (days & (1 << i)) count++;
  return `${count} ${count === 1 ? 'day' : 'days'} a week`;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flexGrow: 1,
    paddingTop: 22,
    paddingHorizontal: 20,
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cancel: {
    minHeight: 44,
    justifyContent: 'center',
  },
  headerSpacer: {
    width: 52,
  },
  section: {
    gap: 8,
  },
  choices: {
    flexDirection: 'row',
    gap: 8,
  },
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  days: {
    flexDirection: 'row',
    gap: 6,
  },
  scheduleSwitch: {
    paddingVertical: 4,
  },
  submit: {
    marginTop: 'auto',
  },
});
