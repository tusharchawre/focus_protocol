import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { SuccessLine } from '@/components/success-line';
import { setQuotaFrom } from '@/db/repos/habits';
import { addEntry } from '@/db/repos/journal';
import { loadReasons, loadReviewHabits } from '@/db/repos/review';
import { setSetting } from '@/db/repos/settings';
import { useDbQuery } from '@/db/use-db-query';
import type { Habit } from '@/habits/model';
import { quotaOn } from '@/habits/quota';
import { useToday } from '@/hooks/use-today';
import { useVisited } from '@/hooks/use-visited';
import {
  firstWeek,
  type HabitWeekInput,
  mostCommon,
  type OneChange,
  oneChange,
  protocolKept,
  quotaTotals,
  reasonLabel,
  reviewWeek,
  successSeries,
  trackingWeek,
  weekDays,
  weekKept,
  weekNumber,
} from '@/review/week';
import { sameForDerivation, type Settings } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { addDays, type Day, formatMinutes, formatWeekRange, weekStart } from '@/time';
import { loadTrackingDays } from '@/tracking/load';
import { useTracking } from '@/tracking/provider';
import { type DayStats, dayStats } from '@/tracking/report';
import type { DayInput } from '@/tracking/derive';
import { useAppNames } from '@/tracking/use-day-report';
import {
  Button,
  Card,
  ChevronLeftIcon,
  ChevronRightIcon,
  colors,
  MinusIcon,
  PlusIcon,
  PressableScale,
  Screen,
  Text,
} from '@/ui';

/** Days of tracking as of the moment the query runs. */
const loadDaysNow = (
  ...args: Parameters<typeof loadTrackingDays> extends [...infer A, number] ? A : never
) => loadTrackingDays(...args, Date.now());

/** Stats per loaded week, derived once per load (the same array until the data changes). */
const statsCache = new WeakMap<DayInput[], { settings: Settings; stats: DayStats[] }>();
function statsOf(days: DayInput[], settings: Settings) {
  const cached = statsCache.get(days);
  if (cached && sameForDerivation(cached.settings, settings)) return cached.stats;
  const stats = days.map((d) => dayStats(d, settings));
  statsCache.set(days, { settings, stats });
  return stats;
}

/**
 * Weekly review (design/screens/10, restyled): success rate from week 1, the week's stats against
 * last week, one rule-based change, next week's quotas. Opens on this week from its last day,
 * last week before that; earlier weeks by the arrows. Sick, leave and rest days aren't judged.
 */
export default function ReviewScreen() {
  // Loads on the first visit, not at launch (see useVisited).
  return useVisited() ? (
    <ReviewScreenContent />
  ) : (
    <View style={{ flex: 1, backgroundColor: colors.background }} />
  );
}

function ReviewScreenContent() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const today = useToday();
  const { source } = useTracking();
  const habitsData = useDbQuery(
    `review-habits:${today}`,
    (db) => loadReviewHabits(db, settings, '0000-01-01', today),
    ['habits', 'logs', 'answers', 'sessions', 'settings'],
  );
  const thisWeek = weekStart(today, settings.weekStartsOn);
  const startWeek = habitsData
    ? firstWeek({ ...habitsData, today, weekStartsOn: settings.weekStartsOn })
    : null;
  // From the week's last day, this week; before that, last week, unless that's before the
  // first habit (week 1 still going): then this week so far.
  const reviewable = reviewWeek(today, settings.weekStartsOn);
  const latest = startWeek && reviewable < startWeek ? thisWeek : reviewable;
  const [picked, setPicked] = useState<Day | null>(null);
  const week = picked && picked <= latest ? picked : latest;
  const prev = addDays(week, -7);
  const end = addDays(week, 6);
  const nextWeek = addDays(thisWeek, 7);
  const soFar = week === thisWeek && end > today;
  const trackingDays = useDbQuery(
    // Waits for the habits: until they're in, `week` may still change (week 1 opens on this week).
    `review-tracking:${source.device}:${habitsData ? week : 'wait'}:${today}`,
    (db) =>
      habitsData
        ? loadDaysNow(
            db,
            source,
            settings,
            [...weekDays(prev), ...weekDays(week)].filter((d) => d <= today),
          )
        : Promise.resolve([]),
    // A week that ended before yesterday has final events: only tag / Not Junk changes reload it.
    end < addDays(today, -1)
      ? ['history', 'sessions', 'answers', 'settings']
      : ['tracking', 'history', 'sessions', 'answers', 'settings'],
  );
  const reasons = useDbQuery(`review-reasons:${week}`, (db) => loadReasons(db, prev, end), [
    'checks',
    'journal',
  ]);

  const input: HabitWeekInput | null = habitsData
    ? { ...habitsData, today, weekStartsOn: settings.weekStartsOn }
    : null;
  const stats = trackingDays ? statsOf(trackingDays, settings) : [];
  const thisStats = stats.filter((s) => s.day >= week);
  const lastStats = stats.filter((s) => s.day < week);
  const track = trackingWeek(thisStats);
  const trackLast = trackingWeek(lastStats);
  const names = useAppNames(
    [track.topTrigger, trackLast.topTrigger].filter((a): a is string => a !== null),
  );
  const appLabel = (app: string) => names.get(app) ?? app.split('.').at(-1) ?? app;
  const topReason = mostCommon((reasons ?? []).filter((r) => r.day >= week).map((r) => r.reason));
  const topReasonLast = mostCommon(
    (reasons ?? []).filter((r) => r.day < week).map((r) => r.reason),
  );

  const first = input ? firstWeek(input) : null;
  const series = input ? successSeries(input, latest) : [];
  const kept = input ? weekKept(input, week) : null;
  const keptLast = input ? weekKept(input, prev) : null;
  const quotas = input ? quotaTotals(input, week) : [];
  const quotasLast = input ? quotaTotals(input, prev) : [];
  const bedtime = input ? protocolKept(input, week, 'bedtime_off') : null;
  const bedtimeLast = input ? protocolKept(input, prev, 'bedtime_off') : null;
  const change = oneChange({ quotas, tracking: track, topReason, appLabel, nextWeek });
  const choice = settings.reviewChoices[week] ?? null;
  const isLatest = week === latest;
  const startRate = series.find((w) => w.rate !== null)?.rate ?? null;

  const apply = async (c: OneChange) => {
    await setSetting(db, 'reviewChoices', { ...settings.reviewChoices, [week]: 'applied' });
    if (c.kind === 'quota') await setQuotaFrom(db, c.habitId, nextWeek, c.to);
    await addEntry(db, {
      type: 'rule',
      source: 'review',
      day: today,
      text: c.rule,
      meta: { week, ...c },
    });
  };

  // Phone tracking stats only where there is phone tracking (not on iOS).
  const tracked = source.available;
  const stat = (s: StatProps & { phone?: boolean }) =>
    s.phone && !tracked ? null : <Stat key={s.label} {...s} />;
  const cards: React.ReactNode[] = input
    ? [
        stat({
          phone: true,
          label: 'FIRST JUNK EARNED',
          value: String(track.earned),
          unit: `/${track.earned + track.slips}`,
          line: [
            `${track.slips} SLIP`,
            delta(track.earned, trackLast.earned, 'up', String, trackLast.days),
          ],
        }),
        stat({
          phone: true,
          label: 'AFTER WAKE',
          value: track.firstJunkAfterWake === null ? '–' : formatMinutes(track.firstJunkAfterWake),
          line: [
            delta(
              track.firstJunkAfterWake,
              trackLast.firstJunkAfterWake,
              'up',
              formatMinutes,
              trackLast.days,
            ),
          ],
        }),
        stat({
          label: 'FOCUS',
          value: formatMinutes(track.focus),
          line: [delta(track.focus, trackLast.focus, 'up', formatMinutes, lastStats.length)],
        }),
        stat({
          phone: true,
          label: 'JUNK',
          value: formatMinutes(track.junk),
          color: colors.offTask,
          line: [delta(track.junk, trackLast.junk, 'down', formatMinutes, trackLast.days)],
        }),
        ...quotas.map((q) => {
          const last = quotasLast.find((l) => l.habit.id === q.habit.id);
          const fmt = (n: number) => amount(q.habit, n);
          const bare = (n: number) => (q.habit.type === 'timed' ? formatMinutes(n) : String(n));
          return stat({
            label: q.habit.name.toUpperCase(),
            value: bare(q.total),
            unit: `/${fmt(q.target)}`,
            color: q.total >= q.target ? colors.good : undefined,
            line: [delta(q.total, last ? last.total : null, 'up', fmt)],
          });
        }),
        ...(bedtime
          ? [
              stat({
                label: 'BEDTIME KEPT',
                value: String(bedtime.kept),
                unit: `/${bedtime.scheduled}`,
                line: [delta(bedtime.kept, bedtimeLast?.kept ?? null, 'up', String)],
              }),
            ]
          : []),
        stat({
          phone: true,
          label: 'TOP TRIGGER',
          value: track.topTrigger ? appLabel(track.topTrigger) : '–',
          small: true,
          line: [trackLast.topTrigger ? `LAST · ${appLabel(trackLast.topTrigger)}` : null],
        }),
        stat({
          label: 'TOP REASON',
          value: topReason ? reasonLabel(topReason) : '–',
          small: true,
          line: [topReasonLast ? `LAST · ${reasonLabel(topReasonLast)}` : null],
        }),
      ]
    : [];
  // Two to a row; a lone last card keeps half the width.
  const shown = cards.filter(Boolean);
  const rows = Array.from({ length: Math.ceil(shown.length / 2) }, (_, i) =>
    shown.slice(i * 2, i * 2 + 2),
  );

  return (
    <Screen contentStyle={styles.content}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <Text size={13} color={colors.muted}>
            {soFar ? `${formatWeekRange(week)} · so far` : formatWeekRange(week)}
          </Text>
          <Text serif size={34} style={styles.title}>
            {input ? `Week ${weekNumber(input, week)}` : ' '}
          </Text>
        </View>
        <Arrow
          label="Earlier week"
          disabled={!first || prev < first}
          onPress={() => setPicked(prev)}>
          <ChevronLeftIcon color={colors.text} />
        </Arrow>
        <Arrow label="Later week" disabled={isLatest} onPress={() => setPicked(addDays(week, 7))}>
          <ChevronRightIcon color={colors.text} />
        </Arrow>
      </View>

      {input && input.habits.length === 0 ? (
        <Text size={14} color={colors.muted} style={styles.note}>
          NO HABITS YET
        </Text>
      ) : null}

      {input && input.habits.length > 0 ? (
        <>
          <Card style={styles.rateCard}>
            <View style={styles.rateHead}>
              <Text size={12} color={colors.muted} style={[styles.caps, styles.flex]}>
                SUCCESS RATE
              </Text>
              <Text serif size={42} style={styles.rate}>
                {kept?.rate === null || !kept ? '–' : Math.round(kept.rate * 100)}
                <Text size={18} color={colors.muted}>
                  {kept?.rate === null ? '' : '%'}
                </Text>
              </Text>
            </View>
            <SuccessLine
              rates={series.map((w) => w.rate)}
              selected={series.findIndex((w) => w.start === week)}
            />
            <Text size={12} color={colors.muted} tabular>
              {[
                kept ? `${kept.kept} OF ${kept.scheduled} KEPT` : null,
                startRate !== null && series.length > 1
                  ? `WEEK 1 · ${Math.round(startRate * 100)}%`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              {kept?.rate != null && keptLast?.rate != null ? (
                <Text size={12} color={kept.rate >= keptLast.rate ? colors.good : colors.offTask}>
                  {` · ${kept.rate >= keptLast.rate ? '↑' : '↓'} ${Math.abs(Math.round((kept.rate - keptLast.rate) * 100))} PTS`}
                </Text>
              ) : null}
            </Text>
          </Card>

          <View style={styles.grid}>
            {rows.map((row, i) => (
              <View key={i} style={styles.gridRow}>
                {row}
                {row.length === 1 ? <View style={styles.flex} /> : null}
              </View>
            ))}
          </View>

          <ChangeCard
            change={change}
            choice={choice}
            canChoose={isLatest}
            onApply={apply}
            onSkip={() =>
              setSetting(db, 'reviewChoices', { ...settings.reviewChoices, [week]: 'skipped' })
            }
          />

          {isLatest && quotas.length > 0 ? (
            <NextWeek habits={quotas.map((q) => q.habit)} input={input} nextWeek={nextWeek} />
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

/** "↑ 40m", "↓ 2", "= 0"; null without last week's number. Green when better, orange when worse. */
function delta(
  now: number | null,
  last: number | null,
  better: 'up' | 'down',
  fmt: (n: number) => string,
  lastDays = 1,
): DeltaText | null {
  if (now === null || last === null || lastDays === 0) return null;
  const diff = now - last;
  if (diff === 0) return { text: '= LAST WEEK', color: colors.muted };
  const good = better === 'up' ? diff > 0 : diff < 0;
  return {
    text: `${diff > 0 ? '↑' : '↓'} ${fmt(Math.abs(diff))}`,
    color: good ? colors.good : colors.offTask,
  };
}

type DeltaText = { text: string; color: string };

const amount = (habit: Habit, n: number) =>
  habit.type === 'timed' ? formatMinutes(n) : `${n}${habit.unit ? ` ${habit.unit}` : ''}`;

type StatProps = {
  label: string;
  value: string;
  unit?: string;
  color?: string;
  /** Smaller value text (app names, reasons). */
  small?: boolean;
  line: (string | DeltaText | null)[];
};

function Stat({ label, value, unit, color, small, line }: StatProps) {
  const parts = line.filter((p) => p !== null);
  return (
    <Card style={styles.stat}>
      <Text size={12} color={colors.muted} style={styles.caps} numberOfLines={1}>
        {label}
      </Text>
      <Text serif size={small ? 24 : 32} color={color} numberOfLines={1} style={styles.statValue}>
        {value}
        {unit ? (
          <Text size={16} color={colors.muted}>
            {unit}
          </Text>
        ) : null}
      </Text>
      <Text size={12} color={colors.muted} tabular numberOfLines={1}>
        {parts.length === 0
          ? ' '
          : parts.map((p, i) => (
              <Text key={i} size={12} color={typeof p === 'string' ? colors.muted : p.color}>
                {i > 0 ? ' · ' : ''}
                {typeof p === 'string' ? p : p.text}
              </Text>
            ))}
      </Text>
    </Card>
  );
}

function Arrow({
  label,
  disabled,
  onPress,
  children,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[styles.arrow, disabled && styles.disabled]}>
      {children}
    </PressableScale>
  );
}

function ChangeCard({
  change,
  choice,
  canChoose,
  onApply,
  onSkip,
}: {
  change: OneChange | null;
  choice: 'applied' | 'skipped' | null;
  canChoose: boolean;
  onApply: (c: OneChange) => Promise<void>;
  onSkip: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const title =
    choice === 'applied'
      ? 'APPLIED'
      : choice === 'skipped'
        ? 'SKIPPED'
        : change
          ? 'ONE CHANGE · NEXT WEEK'
          : 'ONE CHANGE';
  const titleColor =
    choice === 'applied' ? colors.good : choice === 'skipped' ? colors.muted : colors.action;
  return (
    <Card style={styles.changeCard}>
      <Text size={12} color={titleColor} weight={600} style={styles.caps}>
        {title}
      </Text>
      {change ? (
        <Text size={12} color={colors.muted} style={styles.caps} tabular>
          {change.why}
        </Text>
      ) : null}
      <Text size={17} style={styles.changeText}>
        {change ? change.text : 'None · the week held'}
      </Text>
      {change && choice === null && canChoose ? (
        <View style={styles.buttons}>
          <Button
            label="Apply"
            disabled={busy}
            style={styles.flex}
            onPress={async () => {
              setBusy(true);
              await onApply(change);
              setBusy(false);
            }}
          />
          <Button label="Skip" variant="actionSoft" style={styles.flex} onPress={onSkip} />
        </View>
      ) : null}
    </Card>
  );
}

/** Next week's quotas, one stepper per timed or count habit; saved as a change from next week. */
function NextWeek({
  habits,
  input,
  nextWeek,
}: {
  habits: Habit[];
  input: HabitWeekInput;
  nextWeek: Day;
}) {
  return (
    <Card style={styles.nextCard}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        {`NEXT WEEK · ${formatWeekRange(nextWeek).toUpperCase()}`}
      </Text>
      {habits.map((habit) => (
        <QuotaStepper
          key={habit.id}
          habit={habit}
          quota={quotaOn(habit, input.changes, nextWeek) ?? 1}
          current={quotaOn(habit, input.changes, input.today) ?? 1}
          nextWeek={nextWeek}
        />
      ))}
    </Card>
  );
}

const SAVE_AFTER_MS = 700;

function QuotaStepper({
  habit,
  quota,
  current,
  nextWeek,
}: {
  habit: Habit;
  quota: number;
  current: number;
  nextWeek: Day;
}) {
  const db = useSQLiteContext();
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const value = draft ?? quota;
  const step = habit.type === 'timed' ? 5 : 1;
  const min = habit.type === 'timed' ? 5 : 1;

  // Saves once the taps settle, so a run of taps writes one change; leaving the screen first
  // saves it then, rather than dropping it.
  const pending = useRef<number | null>(null);
  // Sent to the database, waiting for the reload: the draft shows until then (no flash back).
  const [sent, setSent] = useState<number | null>(null);
  const save = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (next === null) return;
    if (next === quota) {
      setDraft(null);
      return;
    }
    setSent(next);
    void setQuotaFrom(db, habit.id, nextWeek, next);
  };
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => () => saveRef.current(), []);
  if (sent !== null && quota === sent) {
    setSent(null);
    if (draft === sent) setDraft(null);
  }
  const set = (next: number) => {
    setDraft(next);
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_AFTER_MS);
  };
  const per = habit.schedule.kind === 'weekly' ? `${habit.schedule.timesPerWeek}× A WEEK` : null;

  return (
    <View style={styles.stepperRow}>
      <View style={styles.flex}>
        <Text size={15} numberOfLines={1}>
          {habit.name}
        </Text>
        {value !== current || per ? (
          <Text size={12} color={colors.muted} style={styles.caps} tabular>
            {[value !== current ? `NOW ${amount(habit, current)}` : null, per]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        ) : null}
      </View>
      <StepButton
        label={`Less ${habit.name}`}
        disabled={value <= min}
        onPress={() => set(Math.max(min, value - step))}>
        <MinusIcon color={colors.text} size={16} />
      </StepButton>
      <Text size={16} tabular numberOfLines={1} style={styles.stepValue}>
        {amount(habit, value)}
      </Text>
      <StepButton label={`More ${habit.name}`} disabled={false} onPress={() => set(value + step)}>
        <PlusIcon color={colors.text} size={16} />
      </StepButton>
    </View>
  );
}

function StepButton({
  label,
  disabled,
  onPress,
  children,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.step, disabled && styles.disabled]}>
      {children}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: 12,
    paddingBottom: 120,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 4,
  },
  title: {
    lineHeight: 37,
  },
  flex: {
    flex: 1,
  },
  caps: {
    letterSpacing: 1.2,
  },
  note: {
    paddingHorizontal: 4,
    letterSpacing: 1.2,
  },
  arrow: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  disabled: {
    opacity: 0.35,
  },
  rateCard: {
    gap: 12,
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  rateHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  rate: {
    lineHeight: 44,
  },
  grid: {
    gap: 12,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 12,
  },
  stat: {
    flex: 1,
    gap: 2,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  statValue: {
    lineHeight: 38,
  },
  changeCard: {
    gap: 10,
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  changeText: {
    lineHeight: 24,
  },
  buttons: {
    flexDirection: 'row',
    gap: 8,
  },
  nextCard: {
    gap: 12,
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  step: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  stepValue: {
    width: 84,
    textAlign: 'center',
  },
});
