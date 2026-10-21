import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { JunkHeatmap, JunkScatter } from '@/components/day-report/charts';
import {
  afterWake,
  appName,
  dayMinuteClock,
  duration,
  focusAmount,
  hourClock,
  shortDay,
} from '@/components/day-report/format';
import { Bone, Breathing } from '@/components/day-report/skeleton';
import type { WeekReport } from '@/review/week-report';
import { useSettings } from '@/settings/provider';
import { formatClock } from '@/time';
import { FRESH_UNLOCK, MIN_DAYS_PER_SIDE } from '@/tracking/report';
import { useAppNames } from '@/tracking/use-day-report';
import { Card, colors, Text } from '@/ui';

// The Review's week sections, moved from the Activity sheet. Each body has a fixed height (min
// height, for larger text), and its skeleton is the same card with a block of that height, so
// nothing below moves when the charts come in.

/** Screen padding (16 × 2) + card padding (18 × 2) + card border (1 × 2): a chart's first width. */
const INSET = 70;
const INSIGHT = 20;
const IMPACT_CHART = 150;
const HEAT_CHART = 7 * 18 + 18;
const TREND_HEAD = 26;
const TREND_ROW = 34;
const TREND_FOOT = 28;
const BUCKET_ROW = 22;
const BUCKET_GAP = 8;
const CHIP_ROW = 34;

const BODY = {
  trend: TREND_HEAD + 8 * TREND_ROW + TREND_FOOT,
  heat: HEAT_CHART + 10 + INSIGHT,
  impact: IMPACT_CHART + 10 + INSIGHT,
  profile: 4 * BUCKET_ROW + 3 * BUCKET_GAP + 14 + 16 + 8 + CHIP_ROW,
} as const;

const TITLES = {
  trend: '7-DAY TREND',
  heat: 'JUNK HEATMAP · WEEK',
  impact: 'FIRST-JUNK IMPACT · 14D',
  profile: 'SESSION PROFILE · WEEK',
} as const;

type Kind = keyof typeof BODY;

function SectionCard({ kind, title, children }: { kind: Kind; title?: string; children: ReactNode }) {
  return (
    <Card style={styles.card}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        {title ?? TITLES[kind]}
      </Text>
      <View style={{ minHeight: BODY[kind] }}>{children}</View>
    </Card>
  );
}

/** The four sections as placeholders of their real heights. */
export function WeekSectionsSkeleton() {
  return (
    <Breathing gap={12}>
      {(Object.keys(BODY) as Kind[]).map((kind) => (
        <SectionCard key={kind} kind={kind}>
          <Bone height={BODY[kind]} radius={12} />
        </SectionCard>
      ))}
    </Breathing>
  );
}

export function WeekSections({ report }: { report: WeekReport }) {
  return (
    <>
      <TrendSection report={report} />
      <HeatmapSection report={report} />
      <ImpactSection report={report} />
      <ProfileSection report={report} />
    </>
  );
}

/** First Junk, focus before it, Junk and screen per day of the week, and the week's average. */
function TrendSection({ report }: { report: WeekReport }) {
  const settings = useSettings();
  const { timeZone, dayBoundaryHour } = settings;
  const { avg } = report;
  return (
    <SectionCard kind="trend">
      <View style={[styles.tableRow, { height: TREND_HEAD }]}>
        <View style={styles.flex} />
        {(['1ST JUNK', 'FOCUS', 'JUNK', 'SCREEN'] as const).map((label, i) => (
          <Text
            key={label}
            size={11}
            color={colors.muted}
            style={[styles.caps, [styles.colFirst, styles.colSmall, styles.colSmall, styles.colScreen][i]]}>
            {label}
          </Text>
        ))}
      </View>
      {report.trend.map(({ day, stats: s }) => {
        const has = s?.hasData ?? false;
        const marked = has && s!.dayType !== 'normal';
        return (
          <View key={day} style={[styles.tableRow, styles.dayLine]}>
            <Text size={13} color={has ? colors.text : colors.muted} style={styles.flex}>
              {shortDay(day)}
            </Text>
            <Text
              size={13}
              tabular
              color={marked || !has ? colors.muted : undefined}
              style={styles.colFirst}>
              {!has
                ? '–'
                : marked
                  ? s!.dayType
                  : s!.firstJunk
                    ? formatClock(s!.firstJunk.at, timeZone)
                    : 'none'}
            </Text>
            <Text
              size={13}
              tabular
              color={
                has && s!.focusBefore >= settings.focusMinutesBeforeChill
                  ? colors.goodSoftText
                  : colors.text
              }
              style={styles.colSmall}>
              {has ? focusAmount(s!.focusBefore) : '–'}
            </Text>
            <Text size={13} tabular style={styles.colSmall}>
              {has ? duration(s!.junk) : '–'}
            </Text>
            <Text size={13} color={colors.muted} tabular style={styles.colScreen}>
              {has ? duration(s!.screen) : '–'}
            </Text>
          </View>
        );
      })}
      <View style={[styles.tableRow, styles.dayLine, styles.avgLine]}>
        <Text size={13} color={colors.muted} style={styles.flex}>
          Week avg
        </Text>
        <Text size={13} color={colors.muted} tabular style={styles.colFirst}>
          {avg.firstJunkMinute !== null ? dayMinuteClock(avg.firstJunkMinute, dayBoundaryHour) : '–'}
        </Text>
        <Text size={13} color={colors.muted} tabular style={styles.colSmall}>
          {avg.days > 0 ? focusAmount(avg.focusBefore) : '–'}
        </Text>
        <Text size={13} color={colors.muted} tabular style={styles.colSmall}>
          {avg.days > 0 ? duration(avg.junk) : '–'}
        </Text>
        <Text size={13} color={colors.muted} tabular style={styles.colScreen}>
          {avg.days > 0 ? duration(avg.screen) : '–'}
        </Text>
      </View>
      <Text size={12} color={colors.muted} style={styles.footnote}>
        Focus = before first Junk · green ≥ {settings.focusMinutesBeforeChill}m
      </Text>
    </SectionCard>
  );
}

/** Junk per hour for each day of the week, heaviest 4-hour stretch bracketed. */
function HeatmapSection({ report }: { report: WeekReport }) {
  const { dayBoundaryHour } = useSettings();
  const { cluster } = report;
  return (
    <SectionCard kind="heat">
      <JunkHeatmap
        rows={report.heat.map((r) => ({
          label: shortDay(r.day),
          today: r.today,
          hours: r.hours,
          muted: r.muted,
        }))}
        boundaryHour={dayBoundaryHour}
        cluster={cluster}
        inset={INSET}
      />
      <Text size={13} color={colors.muted} style={styles.insight} tabular>
        {cluster ? (
          <>
            Peak{' '}
            <Text size={13} color={colors.text}>
              {hourClock(cluster.startHour, dayBoundaryHour)}–
              {hourClock(cluster.endHour, dayBoundaryHour)}
            </Text>
            {' · '}
            <Text size={13} color={colors.offTaskSoftText}>
              {Math.round(cluster.share * 100)}%
            </Text>{' '}
            of Junk
          </>
        ) : (
          'Not enough Junk for a peak'
        )}
      </Text>
    </SectionCard>
  );
}

/** Minutes from waking to first Junk against the day's Junk, 14 days to the week's end. */
function ImpactSection({ report }: { report: WeekReport }) {
  const settings = useSettings();
  const cutoff = afterWake(settings.earnedAfterWakeMin);
  const { points, earlyCost } = report.impact;
  return (
    <SectionCard kind="impact">
      {points.length >= 3 ? (
        <JunkScatter
          points={points}
          cutoff={settings.earnedAfterWakeMin}
          averages={earlyCost}
          inset={INSET}
        />
      ) : (
        <View style={styles.emptyChart}>
          <Text size={13} color={colors.muted}>
            Not enough days with a first Junk yet
          </Text>
        </View>
      )}
      <Text size={13} color={colors.muted} style={styles.insight} tabular>
        {earlyCost ? (
          <>
            Avg Junk · first &lt; {cutoff}{' '}
            <Text size={13} color={colors.offTaskSoftText}>
              {duration(earlyCost.before)}
            </Text>
            {' · '}≥ {cutoff}{' '}
            <Text size={13} color={colors.goodSoftText}>
              {duration(earlyCost.after)}
            </Text>
            {` · ${earlyCost.beforeDays}d vs ${earlyCost.afterDays}d`}
          </>
        ) : (
          `Averages need ${MIN_DAYS_PER_SIDE} days each side of ${cutoff}`
        )}
      </Text>
    </SectionCard>
  );
}

/** The week's Junk sessions by length, and what came right before them. */
function ProfileSection({ report }: { report: WeekReport }) {
  const { buckets, leads } = report.profile;
  const shown = leads.slice(0, 4);
  const names = useAppNames(shown.map((l) => l.app).filter((app) => app !== FRESH_UNLOCK));
  const most = Math.max(...buckets.map((b) => b.minutes), 1);
  const count = buckets.reduce((sum, b) => sum + b.count, 0);
  return (
    <SectionCard kind="profile" title={`${TITLES.profile} · ${count}`}>
      <View style={styles.buckets}>
        {buckets.map((b) => (
          <View key={b.label} style={styles.bucket}>
            <Text size={13} color={colors.muted} style={styles.bucketLabel}>
              {b.label}
            </Text>
            <View style={styles.bucketTrack}>
              <View style={[styles.bucketFill, { width: `${(b.minutes / most) * 100}%` }]} />
            </View>
            <Text size={13} tabular style={styles.bucketCount}>
              {b.count}×
            </Text>
            <Text size={13} color={colors.muted} tabular style={styles.bucketMinutes}>
              {duration(b.minutes)}
            </Text>
          </View>
        ))}
      </View>
      <Text size={12} color={colors.muted} style={[styles.caps, styles.subTitle]}>
        TRIGGERS
      </Text>
      <View style={styles.chips}>
        {shown.length > 0 ? (
          shown.map((l) => (
            <View key={l.app} style={styles.chip}>
              <Text size={13} tabular numberOfLines={1}>
                {l.app === FRESH_UNLOCK ? 'Fresh unlock' : appName(names, l.app)}{' '}
                <Text size={13} color={colors.muted}>
                  {l.count}
                </Text>
              </Text>
            </View>
          ))
        ) : (
          <Text size={13} color={colors.muted}>
            No Junk this week
          </Text>
        )}
      </View>
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 12,
  },
  caps: {
    letterSpacing: 1.2,
  },
  flex: {
    flex: 1,
  },
  insight: {
    marginTop: 10,
    minHeight: INSIGHT,
    lineHeight: INSIGHT,
  },
  emptyChart: {
    height: IMPACT_CHART,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dayLine: {
    minHeight: TREND_ROW,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  avgLine: {
    borderTopColor: colors.chipBorder,
  },
  footnote: {
    minHeight: TREND_FOOT,
    paddingTop: 10,
  },
  colFirst: {
    width: 70,
    textAlign: 'right',
  },
  colSmall: {
    width: 52,
    textAlign: 'right',
  },
  colScreen: {
    width: 58,
    textAlign: 'right',
  },
  buckets: {
    gap: BUCKET_GAP,
  },
  bucket: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: BUCKET_ROW,
  },
  bucketLabel: {
    width: 54,
  },
  bucketTrack: {
    flex: 1,
    height: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(245,245,245,0.06)',
    overflow: 'hidden',
  },
  bucketFill: {
    height: 10,
    borderRadius: 999,
    backgroundColor: colors.offTask,
  },
  bucketCount: {
    width: 40,
    textAlign: 'right',
  },
  bucketMinutes: {
    width: 56,
    textAlign: 'right',
  },
  subTitle: {
    marginTop: 14,
    minHeight: 16,
  },
  chips: {
    marginTop: 8,
    height: CHIP_ROW,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    overflow: 'hidden',
  },
  chip: {
    flexShrink: 1,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
});
