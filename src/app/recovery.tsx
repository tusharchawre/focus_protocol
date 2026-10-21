import { useSQLiteContext } from 'expo-sqlite';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import { dayTypeLabel } from '@/components/day-type';
import { getHabitsForDay } from '@/db/repos/day';
import { getHabit } from '@/db/repos/habits';
import { addEntry, loadJournalRows } from '@/db/repos/journal';
import { useDbQuery } from '@/db/use-db-query';
import { pausedOn } from '@/habits/progress';
import { useToday } from '@/hooks/use-today';
import { type ProblemMeta, problemMeta, standingEntries } from '@/journal/model';
import { CAUSES, recoveryDamage } from '@/journal/recovery';
import { goBack, push } from '@/navigation';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { loadTrackingDays } from '@/tracking/load';
import { useTracking } from '@/tracking/provider';
import { useAppNames } from '@/tracking/use-day-report';
import { addDays, formatClock, formatDayLabel } from '@/time';
import { Button, Chip, colors, fontFamily, layout, PressableScale, radius, Text } from '@/ui';

const CHECKS = [
  { key: 'longTerm', label: 'Long-term' },
  { key: 'doable', label: 'Doable tomorrow' },
  { key: 'satisfying', label: 'Satisfying' },
] as const;

/**
 * Mess-up recovery (design/screens/09, restyled): a missed protocol, what it cost, my own
 * script, then ACCEPT → REPAIR (the cause) → FIX (one change, checked against long-term,
 * doable tomorrow, satisfying). Saved to the journal as a Problem with the fix. Never on a
 * day that paused the protocol (a sick day; a day off for the work one).
 */
export default function RecoveryScreen() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const { source } = useTracking();
  const today = useToday();
  const params = useLocalSearchParams<{ habitId?: string; day?: string }>();
  const habitId = Number(params.habitId);
  const day = params.day ?? today;

  const habit = useDbQuery(`habit:${habitId}`, (db) => getHabit(db, habitId, dayConfig(settings)), [
    'habits',
    'routines',
  ]);
  const input = useDbQuery(
    `recovery-day:${source.device}:${day}`,
    async (db) => (await loadTrackingDays(db, source, settings, [day], Date.now()))[0] ?? null,
    ['tracking', 'history', 'sessions', 'answers', 'settings'],
  );
  const habits = useDbQuery(`habits:${today}`, (db) => getHabitsForDay(db, today, settings), [
    'habits',
    'logs',
    'routines',
    'answers',
    'sessions',
    'settings',
  ]);
  const journal = useDbQuery('journal-rows', loadJournalRows, ['journal']);
  const saved = standingEntries(journal ?? []).find((e) => {
    const meta = problemMeta(e);
    return meta?.habitId === habitId && meta.missedDay === day;
  });

  const damage = habit && input ? recoveryDamage(habit.autoCheck, input, settings) : null;
  const names = useAppNames(damage?.app ? [damage.app] : []);
  const clock = (ts: number) => formatClock(ts, settings.timeZone);
  const appLabel = (app: string) => names.get(app) ?? app.split('.').at(-1) ?? app;
  const damageLine = damage ? damage.line(clock, appLabel) : '–';
  const streak = habits?.find((h) => h.id === habitId)?.streak ?? null;

  const [accepted, setAccepted] = useState(false);
  const [causes, setCauses] = useState<string[]>([]);
  const [causeNote, setCauseNote] = useState('');
  const [fix, setFix] = useState('');
  const [checks, setChecks] = useState({ longTerm: false, doable: false, satisfying: false });
  const [saving, setSaving] = useState(false);
  const ready =
    accepted && fix.trim() !== '' && checks.longTerm && checks.doable && checks.satisfying;

  const notJudged = habit && input && pausedOn(input.dayType, habit);

  const save = async () => {
    if (!ready || saving || !habit) return;
    setSaving(true);
    const meta: ProblemMeta = {
      habitId,
      missedDay: day,
      causes,
      causeNote: causeNote.trim(),
      fix: fix.trim(),
      checks,
    };
    const cause = [...causes, causeNote.trim()].filter(Boolean).join(', ');
    await addEntry(db, {
      type: 'problem',
      source: 'recovery',
      day: today,
      // "No YouTube before 6 PM · Slip · 11:40 · 1h Junk · Groggy → Charge it outside the room"
      text: `${[habit.name, damageLine, cause].filter(Boolean).join(' · ')} → ${fix.trim()}`,
      meta,
    });
    goBack();
  };

  // Cause is optional: once a fix is being written, step 2 counts as passed.
  const causeGiven = causes.length > 0 || causeNote.trim() !== '';
  const current = !accepted ? 1 : !causeGiven && fix.trim() === '' ? 2 : 3;
  const stepState = (n: number): StepState =>
    n === 1
      ? accepted
        ? 'done'
        : 'current'
      : n === 2
        ? causeGiven || (accepted && current === 3)
          ? 'done'
          : current === 2
            ? 'current'
            : 'next'
        : ready
          ? 'done'
          : current === 3
            ? 'current'
            : 'next';

  return (
    <KeyboardAwareScrollView
      style={styles.root}
      // Keeps the cause and fix inputs above the keyboard.
      bottomOffset={24}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}>
      <View style={styles.head}>
        <Text size={12} color={colors.offTask} weight={600} style={styles.caps}>
          PROTOCOL MISSED ·{' '}
          {day === today
            ? 'TODAY'
            : day === addDays(today, -1)
              ? 'YESTERDAY'
              : formatDayLabel(day).replace(',', '').toUpperCase()}
        </Text>
        <Text serif size={34} style={styles.title}>
          {habit?.name ?? ' '}
        </Text>
      </View>

      {notJudged ? (
        <Text size={14} color={colors.muted} style={styles.note}>
          {dayTypeLabel(input?.dayType ?? 'normal')} · NOT JUDGED
        </Text>
      ) : saved ? (
        <View style={styles.card}>
          <Text size={12} color={colors.good} weight={600} style={styles.caps}>
            SAVED TO PROBLEMS
          </Text>
          <Text size={15}>{saved.text}</Text>
        </View>
      ) : (
        <>
          <PressableScale
            onPress={() => push('/recovery-script')}
            accessibilityRole="button"
            accessibilityLabel="Recovery script"
            style={styles.card}>
            <Text size={12} color={colors.muted} style={styles.caps}>
              SCRIPT
            </Text>
            <Text
              size={17}
              color={settings.recoveryScript ? colors.text : colors.muted}
              style={styles.script}>
              {settings.recoveryScript || 'Not written yet · tap to write'}
            </Text>
          </PressableScale>

          <View style={[styles.card, styles.steps]}>
            <Step n={1} title="ACCEPT · DAMAGE" state={stepState(1)}>
              <Text size={14} color={colors.muted} tabular>
                {damageLine}
              </Text>
              {!accepted ? (
                <Chip label="Accept" variant="action" onPress={() => setAccepted(true)} />
              ) : null}
            </Step>

            <Step n={2} title="REPAIR · CAUSE" state={stepState(2)}>
              <View style={styles.chips}>
                {CAUSES.map((cause) => (
                  <Chip
                    key={cause}
                    label={cause}
                    variant={causes.includes(cause) ? 'selected' : 'default'}
                    onPress={() =>
                      setCauses((list) =>
                        list.includes(cause) ? list.filter((c) => c !== cause) : [...list, cause],
                      )
                    }
                  />
                ))}
              </View>
              <TextInput
                value={causeNote}
                onChangeText={setCauseNote}
                placeholder="One line (optional)"
                placeholderTextColor={colors.muted}
                selectionColor={colors.action}
                keyboardAppearance="dark"
                accessibilityLabel="Cause"
                style={styles.input}
              />
            </Step>

            <Step n={3} title="FIX · ONE CHANGE" state={stepState(3)}>
              <TextInput
                value={fix}
                onChangeText={setFix}
                placeholder="Charge it outside the room"
                placeholderTextColor={colors.muted}
                selectionColor={colors.action}
                keyboardAppearance="dark"
                accessibilityLabel="Fix"
                style={styles.input}
              />
              <View style={styles.chips}>
                {CHECKS.map(({ key, label }) => (
                  <Chip
                    key={key}
                    label={label}
                    variant={checks[key] ? 'good' : 'dashed'}
                    onPress={() => setChecks((c) => ({ ...c, [key]: !c[key] }))}
                  />
                ))}
              </View>
            </Step>
          </View>

          {streak !== null ? (
            <View style={[styles.card, styles.streak]}>
              <View style={styles.flex}>
                <Text size={12} color={colors.muted} style={styles.caps}>
                  STREAK
                </Text>
                <Text size={13} color={colors.muted}>
                  One miss a week is frozen
                </Text>
              </View>
              <Text serif size={42} color={streak > 0 ? colors.good : colors.muted} tabular>
                {streak}
                <Text size={16} color={colors.muted}>
                  d
                </Text>
              </Text>
            </View>
          ) : null}
          <Button label="Save to Problems" size="xl" disabled={!ready} onPress={save} />
        </>
      )}
    </KeyboardAwareScrollView>
  );
}

type StepState = 'done' | 'current' | 'next';

function Step({
  n,
  title,
  state,
  children,
}: {
  n: number;
  title: string;
  state: StepState;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.step}>
      <View
        style={[
          styles.stepNumber,
          state === 'done' && styles.stepDone,
          state === 'current' && styles.stepCurrent,
        ]}>
        <Text size={14} weight={600} color={state === 'next' ? colors.muted : colors.onLight}>
          {n}
        </Text>
      </View>
      <View style={styles.stepBody}>
        <Text size={12} weight={600} style={styles.caps}>
          {title}
        </Text>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    gap: 12,
    paddingTop: layout.screenPaddingTop,
    paddingHorizontal: layout.screenPaddingX,
    paddingBottom: 40,
  },
  head: {
    gap: 4,
    paddingHorizontal: 4,
    paddingBottom: 6,
  },
  caps: {
    letterSpacing: 1.2,
  },
  title: {
    lineHeight: 38,
  },
  note: {
    paddingHorizontal: 4,
    letterSpacing: 1.2,
  },
  card: {
    gap: 8,
    paddingVertical: 18,
    paddingHorizontal: 18,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
  },
  script: {
    lineHeight: 24,
  },
  steps: {
    gap: 22,
  },
  step: {
    flexDirection: 'row',
    gap: 14,
  },
  stepNumber: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.chipBorder,
  },
  stepDone: {
    backgroundColor: colors.good,
    borderColor: colors.good,
  },
  stepCurrent: {
    backgroundColor: colors.action,
    borderColor: colors.action,
  },
  stepBody: {
    flex: 1,
    gap: 10,
    paddingTop: 5,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  input: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.background,
    color: colors.text,
    fontFamily: fontFamily(400),
    fontSize: 15,
  },
  streak: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flex: {
    flex: 1,
    gap: 4,
  },
});
