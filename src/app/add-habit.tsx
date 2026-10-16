import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HabitDangerZone } from '@/components/habit-danger-zone';
import { createHabit, getHabit, updateHabit } from '@/db/repos/habits';
import { createRoutine, ensureRoutine, listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import {
  type AutoCheck,
  EVERY_DAY,
  type Habit,
  type HabitCategory,
  type HabitType,
  type Routine,
  type Schedule,
} from '@/habits/model';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { goBack } from '@/navigation';
import { useToday } from '@/hooks/use-today';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { formatTimeOfDay } from '@/time';
import {
  Button,
  Chip,
  ChoiceCard,
  CircleToggle,
  colors,
  screenTop,
  Label,
  MinusIcon,
  PlusIcon,
  PressableScale,
  radius,
  Rolling,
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

const scheduleKinds: { value: Schedule['kind']; label: string }[] = [
  { value: 'days', label: 'Specific days' },
  { value: 'weekly', label: 'Times a week' },
];

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WEEKDAYS = 0b0011111;
const WEEKENDS = 0b1100000;
/** When a protocol is checked; null = any time. */
const AUTO_CHECKS: [AutoCheck | null, string][] = [
  [null, 'Off'],
  ['bedtime_off', 'Phone off by bedtime'],
  ['no_junk_until_work', 'No Junk until work is done'],
];

const FOCUS_OPTIONS: { value: 'yes' | 'no'; label: string }[] = [
  { value: 'no', label: 'No' },
  { value: 'yes', label: 'Yes, this is work' },
];

const CHECK_TIMES: (string | null)[] = [null, '12:00', '18:00', '22:00', '02:00'];

/** 'wake_up' / 'night' are created on first use; a number is an existing custom routine. */
type RoutineChoice = 'none' | 'wake_up' | 'night' | 'new' | number;

/** Add habit, or Edit habit when opened with `?id=` (same form, prefilled). */
export default function AddHabitScreen() {
  const settings = useSettings();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const habitId = id ? Number(id) : null;
  const habit = useDbQuery(
    `habit:${habitId}`,
    (db) => (habitId === null ? Promise.resolve(null) : getHabit(db, habitId, dayConfig(settings))),
    ['habits', 'routines'],
  );
  const routines = useDbQuery('routines', listRoutines, ['routines']);

  if (routines === undefined || (habitId !== null && !habit)) {
    return <View style={styles.root} />;
  }
  return <HabitForm key={habit?.id ?? 'new'} editing={habit ?? null} routines={routines} />;
}

function routineChoiceOf(habit: Habit, routines: Routine[]): RoutineChoice {
  const routine = routines.find((r) => r.id === habit.routineId);
  if (!routine) return 'none';
  return routine.trigger === 'custom' ? routine.id : routine.trigger;
}

function HabitForm({ editing, routines }: { editing: Habit | null; routines: Routine[] }) {
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const customRoutines = routines.filter((r) => r.trigger === 'custom');

  const [name, setName] = useState(editing?.name ?? '');
  const [type, setType] = useState<HabitType>(editing?.type ?? 'check');
  const [category, setCategory] = useState<HabitCategory>(editing?.category ?? 'growth');
  const [routine, setRoutine] = useState<RoutineChoice>(
    editing ? routineChoiceOf(editing, routines) : 'none',
  );
  const [newRoutineName, setNewRoutineName] = useState('');
  const [whenThen, setWhenThen] = useState(editing?.whenThen ?? '');
  const [quota, setQuota] = useState(editing?.quota ? String(editing.quota) : '');
  const [unit, setUnit] = useState(editing?.unit ?? '');
  const [checkAt, setCheckAt] = useState<string | null>(editing?.checkAt ?? null);
  const [autoCheck, setAutoCheck] = useState<AutoCheck | null>(editing?.autoCheck ?? null);
  const [isFocus, setIsFocus] = useState(editing?.isFocus ?? false);
  const [scheduleKind, setScheduleKind] = useState<Schedule['kind']>(
    editing?.schedule.kind ?? 'days',
  );
  const [days, setDays] = useState(
    editing?.schedule.kind === 'days' ? editing.schedule.days : EVERY_DAY,
  );
  const [timesPerWeek, setTimesPerWeek] = useState(
    editing?.schedule.kind === 'weekly' ? editing.schedule.timesPerWeek : 3,
  );
  const { run, busy: saving } = useSingleFlight();
  const today = useToday();

  const needsQuota = type === 'timed' || type === 'count';
  const quotaValue = Number.parseInt(quota, 10);
  const valid =
    name.trim().length > 0 &&
    (!needsQuota || quotaValue > 0) &&
    (scheduleKind === 'weekly' || days !== 0) &&
    (routine !== 'new' || newRoutineName.trim().length > 0);

  const save = () =>
    run(async () => {
      if (!valid) return;
      let routineId: number | null = null;
      if (routine === 'wake_up' || routine === 'night')
        routineId = await ensureRoutine(db, routine);
      else if (routine === 'new') routineId = await createRoutine(db, newRoutineName);
      else if (typeof routine === 'number') routineId = routine;

      const input = {
        name,
        type,
        category,
        routineId,
        quota: needsQuota ? quotaValue : null,
        unit: type === 'count' ? unit : null,
        checkAt: type === 'avoid' ? checkAt : null,
        autoCheck: type === 'avoid' ? autoCheck : null,
        isFocus: type === 'timed' && isFocus,
        whenThen,
        schedule: (scheduleKind === 'weekly'
          ? { kind: 'weekly', timesPerWeek }
          : { kind: 'days', days }) satisfies Schedule,
      };
      if (editing) await updateHabit(db, editing.id, input, today);
      else await createHabit(db, input);
      goBack();
    });

  return (
    <KeyboardAwareScrollView
      style={styles.root}
      // Scrolls the focused input above the keyboard on iOS and Android (edge-to-edge).
      bottomOffset={24}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: screenTop(insets.top, 22),
          paddingBottom: 28 + insets.bottom,
        },
      ]}>
      <View style={styles.header}>
        <PressableScale onPress={() => goBack()} accessibilityRole="button" style={styles.cancel}>
          <Text size={16} color={colors.action}>
            Cancel
          </Text>
        </PressableScale>
        <Text size={16} weight={600}>
          {editing ? 'Edit habit' : 'New habit'}
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <TextField
        label="What's the habit?"
        display
        value={name}
        onChangeText={setName}
        placeholder="Multivitamin"
        autoFocus={!editing}
        returnKeyType="next"
      />

      <Section label="Type">
        <SegmentedControl options={types} value={type} onChange={setType} />
      </Section>

      {needsQuota ? (
        <View style={styles.choices}>
          <View style={styles.flex}>
            <TextField
              label={type === 'timed' ? 'Daily quota (minutes)' : 'Daily target'}
              value={quota}
              onChangeText={(text) => setQuota(text.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              placeholder={type === 'timed' ? '30' : '20'}
            />
          </View>
          {type === 'count' ? (
            <View style={styles.flex}>
              <TextField
                label="Unit · optional"
                value={unit}
                onChangeText={setUnit}
                placeholder="pages"
                autoCapitalize="none"
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {type === 'avoid' ? (
        <Section label="Check at · optional">
          <View style={styles.days}>
            {CHECK_TIMES.map((time) => (
              <CircleToggle
                key={time ?? 'none'}
                label={time ? formatTimeOfDay(time) : 'Any'}
                accessibilityLabel={time ? `Check at ${formatTimeOfDay(time)}` : 'No set time'}
                selected={checkAt === time}
                onPress={() => setCheckAt(time)}
              />
            ))}
          </View>
        </Section>
      ) : null}

      {type === 'avoid' ? (
        <Section label="Checked automatically">
          <View style={styles.wrap}>
            {AUTO_CHECKS.map(([value, label]) => (
              <Chip
                key={value ?? 'off'}
                label={label}
                size="xl"
                variant={autoCheck === value ? 'selected' : 'default'}
                onPress={() => setAutoCheck(value)}
              />
            ))}
          </View>
          <Text size={12} color={colors.muted}>
            Marked from phone tracking. Marking it yourself always wins.
          </Text>
        </Section>
      ) : null}

      {type === 'timed' ? (
        <Section label="Counts as focus">
          <SegmentedControl
            options={FOCUS_OPTIONS}
            value={isFocus ? 'yes' : 'no'}
            onChange={(v) => setIsFocus(v === 'yes')}
          />
          <Text size={12} color={colors.muted}>
            Focus minutes decide whether First chill is earned.
          </Text>
        </Section>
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
        {/* Both values are kept, so switching back and forth doesn't lose a selection. */}
        <SegmentedControl options={scheduleKinds} value={scheduleKind} onChange={setScheduleKind} />
        {scheduleKind === 'days' ? (
          <>
            <View style={styles.days}>
              {DAY_LETTERS.map((letter, i) => (
                <CircleToggle
                  key={i}
                  label={letter}
                  accessibilityLabel={DAY_NAMES[i]}
                  selected={(days & (1 << i)) !== 0}
                  onPress={() => setDays((d) => d ^ (1 << i))}
                />
              ))}
            </View>
            <Text size={12} color={days === 0 ? colors.offTask : colors.muted}>
              {daysSummary(days)}
            </Text>
          </>
        ) : (
          <TimesStepper value={timesPerWeek} onChange={setTimesPerWeek} />
        )}
      </Section>

      <Button
        label={editing ? 'Save changes' : 'Add habit'}
        size="xl"
        disabled={!valid || saving}
        onPress={save}
        style={styles.submit}
      />

      {editing ? <HabitDangerZone habit={editing} /> : null}
    </KeyboardAwareScrollView>
  );
}

/** − 4 + for "times a week", 1 to 7. */
function TimesStepper({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <View
      style={styles.stepper}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Times a week"
      accessibilityValue={{ min: 1, max: 7, now: value, text: `${value} times a week` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment') onChange(Math.min(7, value + 1));
        else onChange(Math.max(1, value - 1));
      }}>
      <StepButton disabled={value <= 1} onPress={() => onChange(value - 1)}>
        <MinusIcon color={value <= 1 ? colors.checkboxBorder : colors.text} />
      </StepButton>
      <Rolling value={value}>
        <Text serif size={28} style={styles.stepperValue}>
          {value} {value === 1 ? 'time' : 'times'} a week
        </Text>
      </Rolling>
      <StepButton disabled={value >= 7} onPress={() => onChange(value + 1)}>
        <PlusIcon color={value >= 7 ? colors.checkboxBorder : colors.text} />
      </StepButton>
    </View>
  );
}

function StepButton({
  disabled,
  onPress,
  children,
}: {
  disabled: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      importantForAccessibility="no"
      style={styles.stepButton}>
      {children}
    </PressableScale>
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
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8,
    paddingHorizontal: 8,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.card,
  },
  stepperValue: {
    textAlign: 'center',
  },
  stepButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
  flex: {
    flex: 1,
  },
  submit: {
    marginTop: 'auto',
  },
});
