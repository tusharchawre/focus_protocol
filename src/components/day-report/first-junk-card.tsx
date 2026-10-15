import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { push } from '@/navigation';
import { useSettings } from '@/settings/provider';
import { useTracking } from '@/tracking/provider';
import { type DayReport, useAppNames } from '@/tracking/use-day-report';
import { clockParts, formatTimeOfDay } from '@/time';
import { Button, Card, colors, PressableScale, Text } from '@/ui';

import { LogFocusSheet, useLogFocusBefore } from '../log-focus-sheet';
import { Delta } from './delta';
import { appName, dayMinuteClock, duration, focusAmount } from './format';
import { HourChart } from './hour-chart';

/**
 * Today's top card (design/day-report/16, 17): when the first Junk came, the hours of the day
 * as stacked bars, and today against the last 7 days. No verdict here; that lives in the report.
 */
export function FirstJunkCard({ report }: { report: DayReport }) {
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
          iPhone doesn&apos;t share app usage with apps, so Junk timing isn&apos;t available.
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
          No app use reported yet.
        </Text>
      </Card>
    );
  }
  if (report.stats.firstJunk && report.stats.focus === 0) return <NoFocusCard report={report} />;
  return (
    <PressableScale
      onPress={() => push('/day-report')}
      pressedScale={0.99}
      accessibilityRole="button"
      accessibilityHint="Opens the day report">
      <FullCard report={report} />
    </PressableScale>
  );
}

type Ready = Extract<DayReport, { status: 'ready' }>;

function FullCard({ report }: { report: Ready }) {
  const { timeZone, dayBoundaryHour, earnedAfterTime } = useSettings();
  const cutoff = formatTimeOfDay(earnedAfterTime);
  const { stats, avg, avgSoFar } = report;
  const hasAvg = avg.days > 0;
  const junk = stats.firstJunk;
  const names = useAppNames(junk ? [junk.app] : []);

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
                {clockParts(junk.at, timeZone).time}
                <Text serif size={18} color={colors.muted}>
                  {` ${clockParts(junk.at, timeZone).period}`}
                </Text>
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
              {hasAvg && avg.firstJunkMinute !== null && stats.firstJunkMinute !== null ? (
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
                phone on {duration(stats.screen)}
              </Text>
            </>
          )}
        </View>
      </View>

      <HourChart
        bars={report.bars}
        boundaryHour={dayBoundaryHour}
        firstJunkMinute={stats.firstJunkMinute}
        avgMinute={avg.firstJunkMinute}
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
          <Text size={15} style={styles.insightText} tabular>
            Your average first junk was {dayMinuteClock(avg.firstJunkMinute, dayBoundaryHour)}.
            {report.earlyCost ? ` ${earlyCostSentence(report.earlyCost, cutoff)}` : ''}
          </Text>
        </View>
      ) : null}
    </Card>
  );
}

/** "On days it came after 1 PM, Junk totalled 2h 19m; before 1 PM, 4h 08m." */
export function earlyCostSentence(
  { before, after }: { before: number; after: number },
  cutoff: string,
) {
  return `On days it came after ${cutoff}, Junk totalled ${duration(after)}; before ${cutoff}, ${duration(before)}.`;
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
      <Text serif size={22} tabular style={styles.statValue}>
        {value}
      </Text>
      {children}
    </View>
  );
}

/** First Junk happened but no focus was logged: offer to log what was done before it. */
function NoFocusCard({ report }: { report: Ready }) {
  const { timeZone } = useSettings();
  const junk = report.stats.firstJunk!;
  const names = useAppNames([junk.app]);
  const { time, period } = clockParts(junk.at, timeZone);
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
              <Text serif size={18} color={colors.muted}>
                {` ${period}`}
              </Text>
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
        <Text size={14}>Log work I did before {time}</Text>
      </PressableScale>
      <LogFocusSheet
        key={sheet.key}
        visible={sheet.open}
        title={`Focus before ${time} ${period}`}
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
    </Card>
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
    gap: 12,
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
