import { useSQLiteContext } from 'expo-sqlite';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { duration } from '@/components/day-report/format';
import { offerNotJunkUndo } from '@/components/not-junk-undo';
import { getHabitsForDay } from '@/db/repos/day';
import { type CheckAction, markNotJunk, recordPhoneOnCheck } from '@/db/repos/junk';
import { listRoutines } from '@/db/repos/routines';
import { useDbQuery } from '@/db/use-db-query';
import { useToday } from '@/hooks/use-today';
import { goBack, push } from '@/navigation';
import type { PhoneOnReason, Replacement } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { REASONS, REPLACEMENT_TITLE, weekSlipStats } from '@/tracking/phone-on';
import { useAppNames, useDayReport } from '@/tracking/use-day-report';
import { type Day, formatClock, weekStart } from '@/time';
import { Button, colors, PressableScale, Text } from '@/ui';

/**
 * The phone-on check (design/screens/05, restyled): opened from the First-Junk nudge, or from
 * the First Junk card after a Slip. Why the phone came out, what to do instead, and what it
 * cost this week. Saves one phone_on_check row whatever is chosen; the reason can be skipped.
 */
export default function PhoneOnCheckScreen() {
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const settings = useSettings();
  const today = useToday();
  const params = useLocalSearchParams<{ app?: string; at?: string; day?: string }>();
  const report = useDayReport();
  const ready = report.status === 'ready' ? report : null;

  // From the nudge the link says which open; from the card it's today's First Junk.
  const first = ready?.stats.firstJunk ?? null;
  const app = params.app ?? first?.app ?? null;
  const at = params.at ? Number(params.at) : (first?.at ?? null);
  const day: Day = params.day ?? today;
  const names = useAppNames(app ? [app] : []);
  const appLabel = app ? (names.get(app) ?? app.split('.').at(-1) ?? app) : '–';

  const habits = useDbQuery(`habits:${day}`, (db) => getHabitsForDay(db, day, settings), [
    'habits',
    'logs',
    'routines',
    'answers',
    'sessions',
    'settings',
  ]);
  const routines = useDbQuery('routines', listRoutines, ['routines']);
  const quotas = (habits ?? []).filter((h) => h.category === 'growth' && h.type !== 'avoid');
  const quotasDone = quotas.filter((h) => h.done).length;
  const wakeRoutine = routines?.find((r) => r.trigger === 'wake_up');
  const wakeItems = (habits ?? []).filter((h) => wakeRoutine && h.routineId === wakeRoutine.id);

  const focusBefore = ready && day === today ? ready.stats.focusBefore : 0;
  const balance = ready?.credit.balance ?? 0;
  const week = ready
    ? weekSlipStats([
        ready.stats,
        ...ready.history
          .map((h) => h.stats)
          .filter((s) => s.day >= weekStart(today, settings.weekStartsOn)),
      ])
    : null;

  const [reason, setReason] = useState<PhoneOnReason | null>(null);
  const [saving, setSaving] = useState(false);
  const replacement: Replacement | null = reason ? settings.phoneOnReplacements[reason] : null;

  const finish = async (action: CheckAction) => {
    if (saving || !app || at === null) return goBack();
    setSaving(true);
    await recordPhoneOnCheck(db, {
      day,
      app,
      reason,
      action,
      focusBeforeMin: focusBefore,
      quotasDone,
    });
    if (action === 'not_junk') {
      const id = await markNotJunk(db, { day, app, sessionStart: at });
      offerNotJunkUndo(id, `${appLabel} ${formatClock(at, settings.timeZone)}`);
    }
    if (action === 'session') {
      goBack();
      push('/session');
    } else {
      goBack();
    }
  };

  const replacementLine = (r: Replacement) => {
    if (r === 'wake_routine')
      return wakeItems.map((h) => h.name).join(' · ') || 'No wake-up routine';
    if (r === 'walk') return 'Outside · no phone';
    if (r === 'session') {
      const open = quotas.filter((q) => !q.done && q.type === 'timed');
      return open.map((q) => `${q.name} ${q.value}/${q.target}m`).join(' · ') || 'Quotas done';
    }
    return "This open doesn't count";
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top + 22 }]}>
      <View style={styles.head}>
        <Text size={12} color={colors.offTask} weight={600} style={styles.caps}>
          FIRST JUNK · SLIP
        </Text>
        <View style={styles.timeRow}>
          <Text serif size={44} tabular style={styles.big}>
            {at !== null ? formatClock(at, settings.timeZone) : '–'}
          </Text>
          <Text size={15}>{appLabel}</Text>
        </View>
        <Text size={13} color={colors.muted} tabular>
          {[
            `${duration(focusBefore)} focus`,
            `${quotasDone} of ${quotas.length} quotas`,
            `chill ${balance < 0 ? '−' : balance > 0 ? '+' : ''}${Math.abs(balance)}m`,
          ].join(' · ')}
        </Text>
      </View>

      <ScrollView
        style={styles.panel}
        contentContainerStyle={[styles.panelContent, { paddingBottom: 24 + insets.bottom }]}>
        <Text size={12} color={colors.muted} style={styles.caps}>
          REASON
        </Text>
        <View style={styles.grid}>
          {REASONS.map(({ reason: r, label }) => (
            <PressableScale
              key={r}
              onPress={() => setReason((current) => (current === r ? null : r))}
              accessibilityRole="button"
              accessibilityState={{ selected: reason === r }}
              style={[styles.reason, reason === r && styles.reasonOn]}>
              <Text size={16} weight={reason === r ? 600 : 400}>
                {label}
              </Text>
            </PressableScale>
          ))}
        </View>

        {replacement ? (
          <View style={styles.replacement}>
            <Text size={12} color={colors.good} weight={600} style={styles.caps}>
              REPLACEMENT
            </Text>
            <Text size={20} weight={500}>
              {REPLACEMENT_TITLE[replacement]}
            </Text>
            <Text size={13} color={colors.muted} tabular>
              {replacementLine(replacement)}
            </Text>
          </View>
        ) : null}

        {week ? (
          <View style={styles.week}>
            <Text size={12} color={colors.muted} style={styles.caps}>
              WEEK
            </Text>
            <Text size={13} color={colors.muted} tabular>
              <Text size={13} color={colors.offTaskSoftText}>
                {week.slips} {week.slips === 1 ? 'Slip' : 'Slips'}
              </Text>
              {week.slipJunk !== null ? ` · Junk ${duration(week.slipJunk)} on Slip days` : ''}
              {week.earnedJunk !== null ? ` · ${duration(week.earnedJunk)} on Earned days` : ''}
            </Text>
          </View>
        ) : null}

        <View style={styles.actions}>
          <Button label="Start a session" size="xl" onPress={() => finish('session')} />
          <View style={styles.row}>
            <Button
              label="Not Junk"
              variant="tonal"
              size="lg"
              style={styles.flex}
              onPress={() => finish('not_junk')}
            />
            <Button
              label="Continue"
              variant="ghost"
              size="lg"
              style={styles.flex}
              onPress={() => finish('continue')}
            />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  head: {
    paddingHorizontal: 24,
    paddingBottom: 24,
    gap: 6,
  },
  caps: {
    letterSpacing: 1.2,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
    marginTop: 4,
  },
  big: {
    lineHeight: 48,
  },
  panel: {
    flex: 1,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  panelContent: {
    padding: 18,
    paddingTop: 22,
    gap: 16,
    flexGrow: 1,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  reason: {
    width: '48%',
    flexGrow: 1,
    minHeight: 54,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reasonOn: {
    borderWidth: 1.5,
    borderColor: colors.action,
    backgroundColor: colors.actionSoftBg,
  },
  replacement: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: 20,
    padding: 16,
    gap: 6,
  },
  week: {
    gap: 6,
    paddingHorizontal: 4,
  },
  actions: {
    marginTop: 'auto',
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
  },
  flex: {
    flex: 1,
  },
});
