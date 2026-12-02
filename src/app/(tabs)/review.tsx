import { useDeferredValue, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useIsFocused } from 'expo-router';

import { duration } from '@/components/day-report/format';
import { ExportSheet } from '@/components/export-sheet';
import { WeekSections, WeekSectionsSkeleton } from '@/components/review/week-sections';
import { push } from '@/navigation';
import { loadReviewHabits } from '@/db/repos/review';
import { useDbQuery } from '@/db/use-db-query';
import type { Habit } from '@/habits/model';
import { useToday } from '@/hooks/use-today';
import { useVisited } from '@/hooks/use-visited';
import { type DayDot, reviewWeeks, shownWeek, weekDays, weekRows } from '@/review/week';
import type { WeekTotals } from '@/review/week-report';
import { useWeekReport } from '@/review/use-week-report';
import { parseState } from '@/blocker/model';
import { useSettings } from '@/settings/provider';
import { addDays, type Day, formatMinutes, formatWeekRange } from '@/time';
import {
  Button,
  Card,
  ChevronLeftIcon,
  ChevronRightIcon,
  colors,
  PressableScale,
  Screen,
  Text,
} from '@/ui';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "19 Oct – 25 Oct": the week's first and last day. */
const weekTitle = (start: Day) => {
  const day = (d: Day) =>
    `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1].charAt(0)}${MONTHS[Number(d.slice(5, 7)) - 1].slice(1).toLowerCase()}`;
  return `${day(start)} – ${day(addDays(start, 6))}`;
};

/**
 * The week, as Activity is the day: a week switcher, the week's stat line, one row per habit
 * (NAME · total so far · target, with a dot per day), then 7-DAY TREND, JUNK HEATMAP, FIRST-JUNK
 * IMPACT and SESSION PROFILE for the week shown. Opens on this week; earlier weeks back to the
 * first habit's. The top draws on the first frame; the sections after it, with sized skeletons.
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
  const settings = useSettings();
  const today = useToday();
  // Native tabs stay mounted: out of sight, nothing here reads or derives (a sync would
  // otherwise reload two weeks of tracking behind Today's back).
  const paused = !useIsFocused();
  const data = useDbQuery(
    `review-habits:${today}`,
    (db) => loadReviewHabits(db, settings, '0000-01-01', today),
    ['habits', 'logs', 'answers', 'sessions', 'routines', 'settings'],
    { paused },
  );
  const input = data ? { ...data, today, weekStartsOn: settings.weekStartsOn } : null;
  const range = reviewWeeks({
    habits: data?.habits ?? [],
    weekStartsOn: settings.weekStartsOn,
    today,
  });
  const [picked, setPicked] = useState<Day | null>(null);
  const [exporting, setExporting] = useState<{ open: boolean; key: number } | null>(null);
  const week = shownWeek(range, picked);
  const rows = input ? weekRows(input, week) : [];
  const report = useWeekReport(week, range, paused);
  // Blocker passes taken this week (both devices: the blocker state syncs), shown honestly.
  const blocker = useDbQuery(
    'review-blocker',
    (db) => db.getFirstAsync<{ value: string }>("SELECT value FROM settings WHERE key = 'blocker'"),
    ['settings'],
    { paused },
  );
  const weekStartMs = new Date(`${week}T00:00:00`).getTime();
  const passes = blocker
    ? (parseState(blocker.value, settings.timeZone).passes?.filter(
        (p) => p.made >= weekStartMs && p.made < weekStartMs + 7 * 86_400_000,
      ).length ?? 0)
    : 0;
  const mounted = useAfterFirstFrame();
  // The charts follow a step behind: a week switch draws the top at once, the charts next.
  const charts = useDeferredValue(report);

  return (
    <Screen contentStyle={styles.content}>
      <View style={styles.switcher}>
        <View style={styles.weekLabel}>
          <Text size={12} color={colors.muted} style={styles.caps}>
            WEEK OF
          </Text>
          <Text serif size={34} tabular numberOfLines={1}>
            {weekTitle(week)}
          </Text>
        </View>
        <Arrow
          label="Earlier week"
          disabled={week <= range.first}
          onPress={() => setPicked(addDays(week, -7))}>
          <ChevronLeftIcon color={colors.text} />
        </Arrow>
        <Arrow
          label="Later week"
          disabled={week >= range.latest}
          onPress={() => setPicked(addDays(week, 7))}>
          <ChevronRightIcon color={colors.text} />
        </Arrow>
      </View>

      {report !== null ? <StatLine totals={report?.totals ?? null} passes={passes} /> : null}

      {input && rows.length === 0 ? (
        <Text size={12} color={colors.muted} style={[styles.caps, styles.empty]}>
          NO HABITS THIS WEEK
        </Text>
      ) : null}

      {rows.length > 0 ? (
        <Card style={styles.card}>
          {rows.map(({ habit, days, total, target }, i) => (
            <View key={habit.id} style={[styles.row, i > 0 && styles.divider]}>
              <View style={styles.flex}>
                <Text size={15} numberOfLines={1}>
                  {habit.name}
                </Text>
                <Dots week={week} days={days} />
              </View>
              <Text
                size={15}
                tabular
                color={total >= target ? colors.good : colors.text}
                style={styles.total}>
                {amount(habit, total)}
              </Text>
              <Text size={13} color={colors.muted} tabular style={styles.target}>
                {amount(habit, target, true)}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}

      {/* The weekly loop with Claude: export the data, talk it through, import the reply. */}
      <Card style={styles.claude}>
        <Text size={12} color={colors.muted} style={styles.caps}>
          CLAUDE REVIEW
        </Text>
        <View style={styles.claudeButtons}>
          <Button
            label="Export"
            size="lg"
            style={styles.flex}
            onPress={() => setExporting((e) => ({ open: true, key: (e?.key ?? 0) + 1 }))}
          />
          <Button
            label="Import reply"
            variant="secondary"
            size="lg"
            style={styles.flex}
            onPress={() => push('/import')}
          />
        </View>
      </Card>
      {exporting ? (
        <ExportSheet
          key={exporting.key}
          visible={exporting.open}
          today={today}
          week={week}
          weekLabel={formatWeekRange(week)}
          firstDay={range.first}
          onClose={() => setExporting((e) => (e ? { ...e, open: false } : e))}
          onClosed={() => setExporting(null)}
        />
      ) : null}

      {charts === null ? null : mounted && charts ? (
        <WeekSections report={charts} />
      ) : (
        <WeekSectionsSkeleton />
      )}
    </Screen>
  );
}

/** False on the first frame, true from the next: what's below the fold waits for it. */
function useAfterFirstFrame() {
  const [after, setAfter] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAfter(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return after;
}

/**
 * FOCUS 18h 20m · JUNK 9h 05m · EARNED 4/7 · SLIP 2 · UNKNOWN 1, over the week's normal days so
 * far. Dashes until the week is derived; the same two lines either way, so nothing moves.
 */
function StatLine({ totals, passes }: { totals: WeekTotals | null; passes: number }) {
  const t = totals;
  const big: [string, string, string][] = [
    ['FOCUS', t ? duration(t.focus) : '–', colors.good],
    ['JUNK', t ? duration(t.junk) : '–', colors.offTask],
  ];
  const small: [string, string][] = [
    ['EARNED', t ? `${t.earned}/${t.judged}` : '–'],
    ['SLIPS', t ? String(t.slip) : '–'],
    ['UNKNOWN', t ? String(t.unknown) : '–'],
  ];
  const extra =
    [
      t && t.marked > 0 ? `${t.marked} ${t.marked === 1 ? 'day' : 'days'} marked out` : null,
      passes > 0 ? `${passes} blocker ${passes === 1 ? 'pass' : 'passes'} taken` : null,
    ]
      .filter(Boolean)
      .join(' · ') || null;
  return (
    <View style={styles.stats} accessibilityRole="summary">
      <View style={styles.statRow}>
        {big.map(([label, value, color]) => (
          <View key={label} style={styles.stat}>
            <Text size={12} color={colors.muted} style={styles.caps}>
              {label}
            </Text>
            <Text serif size={40} color={t ? color : colors.muted} tabular>
              {value}
            </Text>
          </View>
        ))}
      </View>
      <View style={styles.statRow}>
        {small.map(([label, value]) => (
          <View key={label} style={styles.stat}>
            <Text size={12} color={colors.muted} style={styles.caps}>
              {label}
            </Text>
            <Text serif size={28} tabular>
              {value}
            </Text>
          </View>
        ))}
      </View>
      {extra ? (
        <Text size={12} color={colors.muted}>
          {extra}
        </Text>
      ) : null}
    </View>
  );
}

const DOT_LABEL: Record<DayDot, string> = {
  done: 'done',
  partial: 'partly done',
  missed: 'missed',
  paused: 'paused',
  open: 'open',
};

/** Mon–Sun: done (green), partial (outlined), missed (grey), paused (dash), open (empty). */
function Dots({ week, days }: { week: Day; days: DayDot[] }) {
  const dates = weekDays(week);
  return (
    <View
      style={styles.dots}
      accessible
      accessibilityLabel={days
        .map((d, i) => `${WEEKDAYS[new Date(`${dates[i]}T00:00:00Z`).getUTCDay()]} ${DOT_LABEL[d]}`)
        .join(', ')}>
      {days.map((d, i) => (
        <View key={i} style={styles.dotCell}>
          <View style={DOT_STYLE[d]} />
        </View>
      ))}
    </View>
  );
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Minutes as 2h 10m; counts as a number (the target with its unit); days done as a number. */
function amount(habit: Habit, n: number, withUnit = false) {
  if (habit.type === 'timed') return formatMinutes(n);
  if (withUnit && habit.type === 'count' && habit.unit) return `${n} ${habit.unit}`;
  if (withUnit && habit.type === 'check') return `${n}d`;
  return String(n);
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

const DOT = 8;
const DOT_STYLE = StyleSheet.create({
  done: { width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.good },
  partial: {
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: 1.5,
    borderColor: colors.good,
  },
  missed: { width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: '#48484A' },
  paused: { width: DOT, height: 2, borderRadius: 1, backgroundColor: colors.muted },
  open: {
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
});

const styles = StyleSheet.create({
  claude: {
    gap: 12,
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  claudeButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  content: {
    gap: 12,
    paddingBottom: 120,
  },
  switcher: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  weekLabel: {
    flex: 1,
    gap: 2,
    paddingHorizontal: 4,
  },
  caps: {
    letterSpacing: 1.2,
  },
  empty: {
    paddingHorizontal: 4,
  },
  flex: {
    flex: 1,
  },
  arrow: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  disabled: {
    opacity: 0.35,
  },
  card: {
    gap: 0,
    paddingVertical: 4,
    paddingHorizontal: 18,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingVertical: 8,
  },
  stats: {
    gap: 16,
    paddingHorizontal: 4,
    paddingBottom: 18,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  statRow: {
    flexDirection: 'row',
    gap: 12,
  },
  stat: {
    flex: 1,
    gap: 2,
  },
  dots: {
    flexDirection: 'row',
    marginTop: 7,
  },
  dotCell: {
    width: 14,
    height: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  total: {
    minWidth: 56,
    textAlign: 'right',
  },
  target: {
    minWidth: 64,
    textAlign: 'right',
  },
});
