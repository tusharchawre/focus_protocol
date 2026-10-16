import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { push } from '@/navigation';
import { useSettings } from '@/settings/provider';
import { dayWindow } from '@/tracking/derive';
import { useTracking } from '@/tracking/provider';
import { type DayReport, useAppNames } from '@/tracking/use-day-report';
import { formatClock } from '@/time';
import { loadPhoneOnChecks } from '@/db/repos/junk';
import { useDbQuery } from '@/db/use-db-query';
import { Button, Card, ChevronRightIcon, colors, PressableScale, Rolling, Text } from '@/ui';

import { dayTypeLabel } from '../day-type';
import { LogFocusSheet, useLogFocusBefore } from '../log-focus-sheet';
import {
  UnconfirmedRows,
  useVisibleWindows,
  type useWindowAnswers,
  windowAt,
} from '../unconfirmed';
import { Delta } from './delta';
import {
  afterWake,
  appName,
  dayMinuteClock,
  downtimeMinutes,
  nowMinute,
  duration,
  focusAmount,
} from './format';
import { HourChart } from './hour-chart';

type Answers = ReturnType<typeof useWindowAnswers>;

/** Unconfirmed rows shown on the card; the rest are in the Activity sheet. */
const MAX_ROWS = 2;

/** The card's gap between its parts. */
const CARD_GAP = 12;

// After an answer the Timeline dips and rises into its new bars (in place: nothing remounts).
const DIP = { duration: 90, reduceMotion: ReduceMotion.System };
const RISE = { duration: 260, reduceMotion: ReduceMotion.System };

/**
 * Today's top card (design/day-report/16, 17): when the first Junk came, the hours of the day
 * as stacked bars, and today against the last 7 days. No verdict here; that lives in the report.
 * Unconfirmed windows get their answer rows under the Timeline. On a sick, leave or rest day the
 * day's type stands in for the comparisons.
 */
export function FirstJunkCard({ report, answers }: { report: DayReport; answers: Answers }) {
  if (report.status === 'loading') return <LoadingCard />;
  if (report.status === 'permission') return <PermissionCard />;
  if (report.status === 'unavailable') {
    return (
      <Card style={styles.card}>
        <Text size={12} color={colors.muted} style={styles.label}>
          FOCUS TODAY
        </Text>
        <Text serif size={36} tabular>
          {duration(report.focus)}
        </Text>
        <Text size={13} color={colors.muted}>
          Junk tracking · Android only
        </Text>
      </Card>
    );
  }
  if (!report.stats.hasData) {
    return (
      <Card style={styles.card}>
        <Text size={12} color={colors.muted} style={styles.label}>
          FIRST JUNK
        </Text>
        <Text serif size={26} color="#C7C7CC">
          No usage data yet
        </Text>
      </Card>
    );
  }
  // No focus yet: offer to log it, unless the day has work-block windows (the same question,
  // asked about the actual idle time; answered ones too, so answering doesn't swap the card)
  // or the day isn't judged.
  if (
    report.stats.firstJunk &&
    report.stats.focus === 0 &&
    report.stats.dayType === 'normal' &&
    report.windows.unconfirmed.length === 0 &&
    report.windows.answered.length === 0
  ) {
    return <NoFocusCard report={report} />;
  }
  return (
    <PressableScale
      onPress={() => push('/day-report')}
      pressedScale={0.99}
      accessibilityRole="button"
      accessibilityHint="Opens the day report">
      <FullCard report={report} answers={answers} />
    </PressableScale>
  );
}

type Ready = Extract<DayReport, { status: 'ready' }>;

function FullCard({ report, answers }: { report: Ready; answers: Answers }) {
  const { timeZone, dayBoundaryHour, earnedAfterWakeMin } = useSettings();
  const cutoff = afterWake(earnedAfterWakeMin);
  const { stats, avg, avgSoFar, today, windows } = report;
  const typeLabel = dayTypeLabel(stats.dayType);
  const hasAvg = avg.days > 0 && !typeLabel;
  const junk = stats.firstJunk;
  const names = useAppNames(junk ? [junk.app] : []);
  const items = useVisibleWindows(
    windows.unconfirmed.map((window) => ({ day: today.day, window })),
    (item) => item.day === today.day,
  );
  const dayStart = dayWindow(today.day, today.config).start;

  const barsKey = `${windows.answered.length}:${windows.unconfirmed.length}`;
  const bars = useSharedValue(1);
  const lastBarsKey = useRef(barsKey);
  useEffect(() => {
    if (lastBarsKey.current === barsKey) return;
    lastBarsKey.current = barsKey;
    bars.set(withSequence(withTiming(0.45, DIP), withTiming(1, RISE)));
  }, [barsKey, bars]);
  const barsStyle = useAnimatedStyle(() => ({ opacity: bars.get() }));

  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <View>
          <Text size={12} color={colors.muted} style={styles.label}>
            FIRST JUNK
          </Text>
          {junk ? (
            <View style={styles.time}>
              <Text serif size={44} tabular style={styles.big}>
                {formatClock(junk.at, timeZone)}
              </Text>
              <Text size={14}>{appName(names, junk.app)}</Text>
            </View>
          ) : (
            <Text serif size={44} color="#C7C7CC" style={[styles.big, styles.time]}>
              None yet
            </Text>
          )}
        </View>
        <View style={styles.side}>
          {junk ? (
            <>
              <Text size={13} tabular>
                {focusAmount(stats.focusBefore)} <Text color={colors.muted}>focus before</Text>
              </Text>
              {typeLabel ? (
                <Text size={12} color={colors.muted} style={styles.label}>
                  {typeLabel}
                </Text>
              ) : hasAvg && avg.firstJunkMinute !== null && stats.firstJunkMinute !== null ? (
                <Delta
                  value={stats.firstJunkMinute - avg.firstJunkMinute}
                  better="up"
                  format={duration}
                  suffix="vs avg"
                />
              ) : null}
            </>
          ) : (
            <>
              <Text size={13} tabular>
                {focusAmount(stats.focus)} <Text color={colors.muted}>focus so far</Text>
              </Text>
              <Text size={13} color={colors.muted} tabular>
                {typeLabel ?? `phone on ${duration(stats.screen)}`}
              </Text>
            </>
          )}
        </View>
      </View>

      <Animated.View style={barsStyle}>
        <HourChart
          bars={report.bars}
          boundaryHour={dayBoundaryHour}
          firstJunkMinute={stats.firstJunkMinute}
          avgMinute={typeLabel ? null : avg.firstJunkMinute}
          downtime={downtimeMinutes(report.night, report.today)}
          tail={stats.tail}
          inset={70}
          reveal="today"
          muted={!!typeLabel}
          nowMinute={nowMinute(report.today)}
          onPressMinute={
            items.length > 0
              ? (minute) => {
                  // Hatched bars ask about their window; anywhere else opens the report.
                  const item = windowAt(items, dayStart, minute);
                  if (item) answers.ask(item);
                  else push('/day-report');
                }
              : undefined
          }
        />
      </Animated.View>

      <UnconfirmedRows
        items={items}
        answers={answers}
        max={MAX_ROWS}
        onMore={() => push('/day-report')}
        gap={CARD_GAP}
      />

      {junk ? (
        <View style={styles.stats}>
          <Stat label="FOCUS" value={duration(stats.focus)}>
            {hasAvg ? (
              <Delta value={stats.focus - avgSoFar.focus} better="up" format={duration} />
            ) : null}
          </Stat>
          <Stat label="JUNK" value={duration(stats.junk)}>
            {hasAvg ? (
              <Delta value={stats.junk - avgSoFar.junk} better="down" format={duration} />
            ) : null}
          </Stat>
          <Stat label="SCREEN" value={duration(stats.screen)}>
            {hasAvg ? (
              <Delta value={stats.screen - avgSoFar.screen} better="down" format={duration} />
            ) : null}
          </Stat>
          <Stat label="PICKUPS" value={String(stats.pickups)}>
            {hasAvg ? (
              <Delta value={stats.pickups - avgSoFar.pickups} better="down" format={String} />
            ) : null}
          </Stat>
        </View>
      ) : avg.firstJunkMinute !== null ? (
        <View style={styles.insight}>
          <Text size={13} color={colors.muted} style={styles.insightText} tabular>
            Avg first Junk{' '}
            <Text size={13}>{dayMinuteClock(avg.firstJunkMinute, dayBoundaryHour)}</Text>
            {report.earlyCost ? ` · ${earlyCostSentence(report.earlyCost, cutoff)}` : ''}
          </Text>
        </View>
      ) : null}
      <CheckRow report={report} />
    </Card>
  );
}

/** "Junk/day: first < +2h 4h 08m · ≥ +2h 2h 19m". */
function earlyCostSentence({ before, after }: { before: number; after: number }, cutoff: string) {
  return `Junk/day: first < ${cutoff} ${duration(before)} · ≥ ${cutoff} ${duration(after)}`;
}

function Stat({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children?: React.ReactNode;
}) {
  return (
    <View style={styles.stat}>
      <Text size={11} color={colors.muted} style={styles.statLabel}>
        {label}
      </Text>
      <Rolling value={value} distance={6}>
        <Text serif size={22} tabular style={styles.statValue}>
          {value}
        </Text>
      </Rolling>
      {children}
    </View>
  );
}

/** First Junk happened but no focus was logged: offer to log what was done before it. */
function NoFocusCard({ report }: { report: Ready }) {
  const { timeZone } = useSettings();
  const junk = report.stats.firstJunk!;
  const names = useAppNames([junk.app]);
  const time = formatClock(junk.at, timeZone);
  const { maxMinutes, log } = useLogFocusBefore(report.today.day, junk.at);
  const [sheet, setSheet] = useState({ open: false, key: 0 });
  const pending = useRef<number | null>(null);
  return (
    <Card style={[styles.card, styles.compact]}>
      <View style={styles.header}>
        <View>
          <Text size={12} color={colors.muted} style={styles.label}>
            FIRST JUNK
          </Text>
          <View style={styles.time}>
            <Text serif size={44} tabular style={styles.big}>
              {time}
            </Text>
            <Text size={14}>{appName(names, junk.app)}</Text>
          </View>
        </View>
        <Text size={13} color={colors.muted} style={styles.side}>
          0m focus logged
        </Text>
      </View>
      <PressableScale
        onPress={() => setSheet((s) => ({ open: true, key: s.key + 1 }))}
        accessibilityRole="button"
        style={styles.logButton}>
        <Text size={14}>Log focus before {time}</Text>
      </PressableScale>
      <LogFocusSheet
        key={sheet.key}
        visible={sheet.open}
        title={`Focus before ${time}`}
        maxMinutes={maxMinutes}
        onClose={() => setSheet((s) => ({ ...s, open: false }))}
        onSubmit={(minutes) => {
          pending.current = minutes;
          setSheet((s) => ({ ...s, open: false }));
        }}
        onClosed={() => {
          const minutes = pending.current;
          pending.current = null;
          if (minutes) log(minutes);
        }}
      />
      <CheckRow report={report} />
    </Card>
  );
}

/**
 * After a Slip with no reason saved yet: the way back to the phone-on check (the nudge may
 * have been missed or dismissed).
 */
function CheckRow({ report }: { report: Ready }) {
  const { phoneOnCheckEnabled, timeZone } = useSettings();
  const day = report.today.day;
  const checks = useDbQuery(`checks:${day}`, (db) => loadPhoneOnChecks(db, day, day), ['checks']);
  const chill = report.stats.chill;
  if (!phoneOnCheckEnabled || chill.status !== 'slip' || checks === undefined) return null;
  if (checks.some((c) => c.reason !== null)) return null;
  return (
    <PressableScale
      onPress={() => push('/phone-on-check')}
      accessibilityRole="button"
      accessibilityLabel="Phone-on check"
      style={styles.checkRow}>
      <Text size={12} color={colors.offTaskSoftText} weight={600} style={styles.label}>
        PHONE-ON CHECK
      </Text>
      <Text size={13} color={colors.muted} tabular style={styles.checkText}>
        {formatClock(chill.at, timeZone)} · no reason
      </Text>
      <ChevronRightIcon color={colors.muted} size={14} />
    </PressableScale>
  );
}

function PermissionCard() {
  const { grant } = useTracking();
  return (
    <Card style={[styles.card, styles.compact]}>
      <Text size={12} color={colors.muted} style={styles.label}>
        FIRST JUNK
      </Text>
      <Text size={15} style={styles.insightText}>
        Needs usage access to see when apps open. Everything stays on this phone.
      </Text>
      <Button label="Grant access" size="tall" onPress={grant} />
    </Card>
  );
}

function LoadingCard() {
  return (
    <Card style={[styles.card, styles.compact]}>
      <View style={[styles.skeleton, { width: 90, height: 12, borderRadius: 6 }]} />
      <View style={[styles.skeleton, { width: 170, height: 40 }]} />
      <View style={[styles.skeleton, styles.skeletonDim, { height: 76 }]} />
      <View style={[styles.skeleton, styles.skeletonDim, { height: 40 }]} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    paddingVertical: 16,
    paddingHorizontal: 18,
    gap: CARD_GAP,
  },
  compact: {
    gap: 10,
  },
  label: {
    letterSpacing: 1.2,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    gap: 12,
  },
  time: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 4,
  },
  big: {
    lineHeight: 48,
  },
  side: {
    alignItems: 'flex-end',
    gap: 3,
    paddingBottom: 3,
  },
  stats: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  stat: {
    flex: 1,
    gap: 3,
  },
  statLabel: {
    letterSpacing: 1,
  },
  statValue: {
    lineHeight: 26,
  },
  insight: {
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  insightText: {
    lineHeight: 22,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  checkText: {
    flex: 1,
  },
  logButton: {
    alignSelf: 'flex-start',
    minHeight: 44,
    paddingHorizontal: 16,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  skeleton: {
    height: 12,
    borderRadius: 10,
    backgroundColor: '#222222',
  },
  skeletonDim: {
    backgroundColor: '#1C1C1C',
  },
});
