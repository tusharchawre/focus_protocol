import { memo, type ReactNode } from 'react';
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
import { Breathing, SectionBone } from '@/components/day-report/skeleton';
import type { WeekReport } from '@/review/week-report';
import { useSettings } from '@/settings/provider';
import { formatClock } from '@/time';
import { FRESH_UNLOCK } from '@/tracking/report';
import { useAppNames } from '@/tracking/use-day-report';
import { colors, Text } from '@/ui';

// The Review's week sections: the Activity sheet's own sections, moved as they were (same
// titles, tables, bars and chips), fed the selected week instead of the last seven days.

/** Screen padding (16 × 2): a chart's width on its first frame. */
const INSET = 32;

/** Placeholders for the four sections, about their real heights (as the sheet's were). */
export function WeekSectionsSkeleton() {
  return (
    <View style={styles.top}>
      <Breathing>
        <SectionBone height={300} titleWidth={110} />
        <SectionBone height={190} titleWidth={140} />
        <SectionBone height={170} titleWidth={170} />
        <SectionBone height={140} />
      </Breathing>
    </View>
  );
}

/** Memoised on the report: a week's report is one object until its data changes. */
export const WeekSections = memo(function WeekSections({ report }: { report: WeekReport }) {
  return (
    <View style={[styles.top, styles.sections]}>
      <TrendSection report={report} />
      <HeatmapSection report={report} />
      <ImpactSection report={report} />
      <ProfileSection report={report} />
    </View>
  );
});

function TrendSection({ report }: { report: WeekReport }) {
  const settings = useSettings();
  const { timeZone, dayBoundaryHour } = settings;
  const { avg } = report;
  const hasAvg = avg.days > 0;
  return (
    <View>
      <View style={[styles.tableRow, styles.tableHead]}>
        <Text size={11} color={colors.muted} style={[styles.flex, styles.caps]}>
          7-DAY TREND
        </Text>
        <Text size={11} color={colors.muted} style={[styles.colFirst, styles.caps]}>
          1ST JUNK
        </Text>
        <Text size={11} color={colors.muted} style={[styles.colSmall, styles.caps]}>
          FOCUS
        </Text>
        <Text size={11} color={colors.muted} style={[styles.colSmall, styles.caps]}>
          JUNK
        </Text>
        <Text size={11} color={colors.muted} style={[styles.colScreen, styles.caps]}>
          SCREEN
        </Text>
      </View>
      {report.trend.map(({ day, stats: s }, i) => {
        const today = report.heat[i].today;
        return (
          <View key={day} style={[styles.tableRow, styles.dayLine]}>
            <Text size={13} color={today ? colors.text : colors.muted} style={styles.flex}>
              {today ? 'Today' : shortDay(day)}
            </Text>
            <Text
              size={13}
              tabular
              color={s && s.dayType !== 'normal' ? colors.muted : undefined}
              style={styles.colFirst}>
              {!s
                ? '–'
                : s.dayType !== 'normal'
                  ? s.dayType
                  : s.firstJunk
                    ? formatClock(s.firstJunk.at, timeZone)
                    : s.hasData
                      ? 'none'
                      : '–'}
            </Text>
            <Text
              size={13}
              tabular
              color={
                s && s.focusBefore >= settings.focusMinutesBeforeChill
                  ? colors.goodSoftText
                  : colors.text
              }
              style={styles.colSmall}>
              {s?.hasData ? focusAmount(s.focusBefore) : '–'}
            </Text>
            <Text size={13} tabular style={styles.colSmall}>
              {s?.hasData ? duration(s.junk) : '–'}
            </Text>
            <Text size={13} color={colors.muted} tabular style={styles.colScreen}>
              {s?.hasData ? duration(s.screen) : '–'}
            </Text>
          </View>
        );
      })}
      {hasAvg ? (
        <View style={[styles.tableRow, styles.dayLine, styles.avgLine]}>
          <Text size={13} color={colors.muted} style={styles.flex}>
            Week avg
          </Text>
          <Text size={13} color={colors.muted} tabular style={styles.colFirst}>
            {avg.firstJunkMinute !== null
              ? dayMinuteClock(avg.firstJunkMinute, dayBoundaryHour)
              : '–'}
          </Text>
          <Text size={13} color={colors.muted} tabular style={styles.colSmall}>
            {focusAmount(avg.focusBefore)}
          </Text>
          <Text size={13} color={colors.muted} tabular style={styles.colSmall}>
            {duration(avg.junk)}
          </Text>
          <Text size={13} color={colors.muted} tabular style={styles.colScreen}>
            {duration(avg.screen)}
          </Text>
        </View>
      ) : null}
      <Text size={12} color={colors.muted} style={styles.footnote}>
        Focus = before first Junk · green ≥ {settings.focusMinutesBeforeChill}m
      </Text>
    </View>
  );
}

function HeatmapSection({ report }: { report: WeekReport }) {
  const { dayBoundaryHour } = useSettings();
  const { cluster } = report;
  if (!cluster) return null;
  return (
    <Section title="JUNK HEATMAP · WEEK">
      <JunkHeatmap
        rows={report.heat.map((r) => ({
          label: r.today ? 'Today' : shortDay(r.day),
          today: r.today,
          hours: r.hours,
          muted: r.muted,
        }))}
        boundaryHour={dayBoundaryHour}
        cluster={cluster}
        inset={INSET}
      />
      <Text size={13} color={colors.muted} style={styles.insight} tabular>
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
      </Text>
    </Section>
  );
}

function ImpactSection({ report }: { report: WeekReport }) {
  const settings = useSettings();
  const cutoff = afterWake(settings.earnedAfterWakeMin);
  const { points, earlyCost } = report.impact;
  if (points.length < 3) return null;
  return (
    <Section title="FIRST-JUNK IMPACT · 14D">
      <JunkScatter
        points={points}
        cutoff={settings.earnedAfterWakeMin}
        averages={earlyCost}
        inset={INSET}
      />
      {earlyCost ? (
        <Text size={13} color={colors.muted} style={styles.insight} tabular>
          Avg Junk · first &lt; {cutoff}{' '}
          <Text size={13} color={colors.offTaskSoftText}>
            {duration(earlyCost.before)}
          </Text>
          {' · '}≥ {cutoff}{' '}
          <Text size={13} color={colors.goodSoftText}>
            {duration(earlyCost.after)}
          </Text>
          {` · ${earlyCost.beforeDays}d vs ${earlyCost.afterDays}d`}
        </Text>
      ) : null}
    </Section>
  );
}

function ProfileSection({ report }: { report: WeekReport }) {
  const { buckets, leads } = report.profile;
  const shown = leads.slice(0, 6);
  const names = useAppNames(shown.map((l) => l.app).filter((app) => app !== FRESH_UNLOCK));
  const count = buckets.reduce((s, b) => s + b.count, 0);
  if (count === 0) return null;
  const most = Math.max(...buckets.map((x) => x.minutes), 1);
  return (
    <Section title={`SESSION PROFILE · WEEK · ${count}`}>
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
            {b.minutes}m
          </Text>
        </View>
      ))}

      {shown.length > 0 ? (
        <>
          <Text size={12} color={colors.muted} style={[styles.caps, styles.subTitle]}>
            TRIGGERS
          </Text>
          <View style={styles.chips}>
            {shown.map((l) => (
              <View key={l.app} style={styles.chip}>
                <Text size={13} tabular>
                  {l.app === FRESH_UNLOCK ? 'Fresh unlock' : appName(names, l.app)}{' '}
                  <Text size={13} color={colors.muted}>
                    {l.count}
                  </Text>
                </Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  /** The screen's 12 between blocks + 14: the sheet's 26 above the first section. */
  top: {
    marginTop: 14,
  },
  sections: {
    gap: 26,
  },
  section: {
    gap: 10,
  },
  caps: {
    letterSpacing: 1.2,
  },
  flex: {
    flex: 1,
  },
  insight: {
    lineHeight: 20,
  },
  bucket: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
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
    width: 44,
    textAlign: 'right',
  },
  bucketMinutes: {
    width: 48,
    textAlign: 'right',
  },
  subTitle: {
    marginTop: 8,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tableHead: {
    paddingBottom: 8,
  },
  colFirst: {
    width: 74,
    textAlign: 'right',
  },
  colSmall: {
    width: 52,
    textAlign: 'right',
  },
  colScreen: {
    width: 56,
    textAlign: 'right',
  },
  dayLine: {
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  avgLine: {
    borderTopColor: colors.chipBorder,
  },
  footnote: {
    marginTop: 6,
  },
});
