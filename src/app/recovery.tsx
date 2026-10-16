import { useSQLiteContext } from 'expo-sqlite';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import { getHabitsForDay } from '@/db/repos/day';
import { getHabit } from '@/db/repos/habits';
import { addEntry, loadJournalRows } from '@/db/repos/journal';
import { useDbQuery } from '@/db/use-db-query';
import { useToday } from '@/hooks/use-today';
import { type ProblemMeta, problemMeta, standingEntries } from '@/journal/model';
import { CAUSES, recoveryDamage } from '@/journal/recovery';
import { goBack, push } from '@/navigation';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { loadTrackingDays } from '@/tracking/load';
import { useTracking } from '@/tracking/provider';
import { useAppNames } from '@/tracking/use-day-report';
import { formatClock } from '@/time';
import { Button, CheckIcon, Chip, colors, fontFamily, layout, PressableScale, Text } from '@/ui';

const CHECKS = [
  { key: 'longTerm', label: 'Long-term' },
  { key: 'doable', label: 'Doable tomorrow' },
  { key: 'satisfying', label: 'Satisfying' },
] as const;

/**
 * Mess-up recovery (design/screens/09, restyled): a missed protocol, what it cost, my own
 * script, then ACCEPT → REPAIR (the cause) → FIX (one change, checked against long-term,
 * doable tomorrow, satisfying). Saved to the journal as a Problem with the fix. Never on a
 * sick, leave or rest day.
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
    ['tracking', 'sessions', 'answers', 'settings'],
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

  const notJudged = input && (input.dayType ?? 'normal') !== 'normal';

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
      text: [
        `${habit.name} missed`,
        damageLine,
        cause ? `cause: ${cause}` : null,
        `fix: ${fix.trim()}`,
      ]
        .filter(Boolean)
        .join(' · '),
      meta,
    });
    goBack();
  };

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
          PROTOCOL MISSED · {day === today ? 'TODAY' : day}
        </Text>
        <Text serif size={30} style={styles.title}>
          {habit?.name ?? ' '}
        </Text>
        <Text size={13} color={colors.muted} tabular>
          DAMAGE · {damageLine}
        </Text>
      </View>

      {notJudged ? (
        <Text size={14} color={colors.muted} style={styles.note}>
          {(input?.dayType ?? '').toUpperCase()} DAY · not judged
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
            style={styles.script}>
            <Text size={12} color={colors.muted} style={styles.caps}>
              SCRIPT
            </Text>
            <Text size={16} color={settings.recoveryScript ? colors.text : colors.muted}>
              {settings.recoveryScript || 'No script yet · write it once'}
            </Text>
          </PressableScale>

          <Step n={1} title="ACCEPT" done={accepted}>
            <Text size={14} tabular>
              {damageLine}
            </Text>
            {!accepted ? (
              <Chip label="Accept" variant="action" onPress={() => setAccepted(true)} />
            ) : null}
          </Step>

          <Step n={2} title="REPAIR · CAUSE" done={causes.length > 0 || causeNote.trim() !== ''}>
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

          <Step n={3} title="FIX · ONE CHANGE" done={ready}>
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

          <View style={styles.footer}>
            <Text size={13} color={colors.muted} tabular style={styles.flex}>
              {streak !== null ? `STREAK · ${streak}d · freeze day rules unchanged` : ' '}
            </Text>
          </View>
          <Button label="Save to Problems" size="xl" disabled={!ready} onPress={save} />
        </>
      )}
    </KeyboardAwareScrollView>
  );
}

function Step({
  n,
  title,
  done,
  children,
}: {
  n: number;
  title: string;
  done: boolean;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.step}>
      <View style={[styles.stepNumber, done && styles.stepDone]}>
        {done ? (
          <CheckIcon size={14} color={colors.onLight} />
        ) : (
          <Text size={13} weight={600}>
            {n}
          </Text>
        )}
      </View>
      <View style={styles.stepBody}>
        <Text size={12} color={colors.muted} style={styles.caps}>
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
    gap: 18,
    paddingTop: layout.screenPaddingTop,
    paddingHorizontal: layout.screenPaddingX,
    paddingBottom: 40,
  },
  head: {
    gap: 6,
    paddingHorizontal: 4,
  },
  caps: {
    letterSpacing: 1.2,
  },
  title: {
    lineHeight: 34,
  },
  note: {
    paddingHorizontal: 4,
  },
  card: {
    gap: 6,
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
  },
  script: {
    gap: 6,
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
  },
  step: {
    flexDirection: 'row',
    gap: 12,
  },
  stepNumber: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  stepDone: {
    backgroundColor: colors.good,
    borderColor: colors.good,
  },
  stepBody: {
    flex: 1,
    gap: 10,
    paddingTop: 4,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  input: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
    color: colors.text,
    fontFamily: fontFamily(400),
    fontSize: 15,
  },
  footer: {
    flexDirection: 'row',
    paddingHorizontal: 4,
  },
  flex: {
    flex: 1,
  },
});
