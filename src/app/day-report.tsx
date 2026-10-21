import { type ReactNode, useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from 'expo-router';
import Svg, { Circle, Path } from 'react-native-svg';

import { JunkHeatmap, JunkScatter } from '@/components/day-report/charts';
import { DayCarousel } from '@/components/day-report/day-carousel';
import { Delta } from '@/components/day-report/delta';
import {
  afterWake,
  appName,
  duration,
  downtimeMinutes,
  nowMinute,
  focusAmount,
  hourClock,
  dayMinuteClock,
  shortDay,
} from '@/components/day-report/format';
import { BAR_COLORS, HourChart, OUTLINE_COLORS } from '@/components/day-report/hour-chart';
import { Bone, Breathing, SectionBone } from '@/components/day-report/skeleton';
import {
  UnconfirmedRows,
  useVisibleWindows,
  useWindowAnswers,
  type WindowItem,
  windowAt,
} from '@/components/unconfirmed';
import { dayWindow } from '@/tracking/derive';
import { useSettings } from '@/settings/provider';
import {
  appRows,
  asOfSameTime,
  FRESH_UNLOCK,
  junkBuckets,
  junkCluster,
  leadIns,
  longestFocus,
  medianScreenSession,
} from '@/tracking/report';
import { type DayReport, useAppNames, useDayReport } from '@/tracking/use-day-report';
import {
  formatClock,
  formatDayLabel,
  formatTimeOfDay,
  minutesSinceDayStart,
  parseTimeOfDay,
} from '@/time';
import { colors, Text } from '@/ui';

type Ready = Extract<DayReport, { status: 'ready' }>;

/** "Where today went" (design/day-report/18): the verdict and everything behind it. */
export default function DayReportScreen() {
  const report = useDayReport();
  const insets = useSafeAreaInsets();
  const opened = useSheetOpened();
  const answers = useWindowAnswers();
  // The ScrollView stays the sheet's root view (a native form sheet sizes it); the toast floats
  // beside it.
  return (
    <>
      <ScrollView
        style={styles.root}
        nestedScrollEnabled
        contentContainerStyle={[styles.content, { paddingBottom: 30 + insets.bottom }]}>
        {/* iOS draws its own grabber on the sheet. */}
        {Platform.OS === 'android' ? <View style={styles.grabber} /> : null}
        {report.status === 'ready' ? (
          <Report report={report} full={opened} answers={answers} />
        ) : report.status === 'loading' ? (
          <ReportSkeleton />
        ) : (
          <Text size={15} color={colors.muted}>
            No tracking data for today.
          </Text>
        )}
      </ScrollView>
      {answers.sheet}
      {answers.toast}
    </>
  );
}

/**
 * True once the sheet has finished sliding up (or after a short wait if the navigator doesn't
 * say), so the heavy part renders after the animation instead of holding the sheet back.
 */
function useSheetOpened() {
  const navigation = useNavigation();
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const open = () => setOpened(true);
    const unsubscribe = navigation.addListener('transitionEnd' as never, open);
    const fallback = setTimeout(open, 450);
    return () => {
      unsubscribe();
      clearTimeout(fallback);
    };
  }, [navigation]);
  return opened;
}

/** Before the first data: the sheet's shape, so it slides up full instead of empty. */
function ReportSkeleton() {
  return (
    <Breathing>
      <View style={styles.skeletonHeader}>
        <Bone width={110} height={12} radius={4} />
        <Bone width={140} height={30} radius={6} />
      </View>
      <Bone height={96} radius={20} />
      <View style={styles.grid}>
        {Array.from({ length: 6 }, (_, i) => (
          <View key={i} style={styles.tileBone}>
            <Bone height={92} radius={16} />
          </View>
        ))}
      </View>
      <SectionBone height={150} titleWidth={90} />
      <DetailsSkeleton />
    </Breathing>
  );
}

/** Placeholders for the sections below the Timeline, about their real heights. */
function DetailsSkeleton() {
  return (
    <Breathing>
      <SectionBone height={170} titleWidth={170} />
      <SectionBone height={190} titleWidth={140} />
      <SectionBone height={140} />
      <SectionBone height={260} titleWidth={110} />
    </Breathing>
  );
}

function Report({
  report,
  full,
  answers,
}: {
  report: Ready;
  full: boolean;
  answers: ReturnType<typeof useWindowAnswers>;
}) {
  const { timeZone, dayBoundaryHour } = useSettings();
  const { stats, avg, avgSoFar, today } = report;
  const normal = stats.dayType === 'normal';
  // No comparisons on a sick day or a day off.
  const hasAvg = avg.days > 0 && normal;
  const todayItems: WindowItem[] = report.windows.unconfirmed.map((window) => ({
    day: today.day,
    window,
  }));
  const unconfirmed = useVisibleWindows([
    ...todayItems,
    ...report.pastUnconfirmed.map(({ day, window }) => ({ day, window })),
  ]);
  const todayVisible = unconfirmed.filter((i) => i.day === today.day);
  const dayStart = dayWindow(today.day, today.config).start;
  const longest = longestFocus(today);
  const median = medianScreenSession(today);
  const names = useAppNames(stats.firstJunk ? [stats.firstJunk.app] : []);
  const verdict = useVerdict(report, names);

  return (
    <>
      <View>
        <Text size={12} color={colors.muted} style={styles.caps}>
          {formatDayLabel(today.day).toUpperCase()}
        </Text>
        <Text serif size={30} style={styles.title}>
          Activity
        </Text>
      </View>

      <DayCarousel day={today.day} type={stats.dayType} judged={verdict} />

      <View style={styles.grid}>
        <Tile label="FOCUS" value={duration(stats.focus)}>
          {hasAvg ? (
            <Delta
              value={stats.focus - avgSoFar.focus}
              better="up"
              format={duration}
              suffix="vs avg"
            />
          ) : null}
        </Tile>
        <Tile label="JUNK" value={duration(stats.junk)}>
          {hasAvg ? (
            <Delta
              value={stats.junk - avgSoFar.junk}
              better="down"
              format={duration}
              suffix="vs avg"
            />
          ) : null}
        </Tile>
        <Tile label="SCREEN TIME" value={duration(stats.screen)} note="Junk + other apps" />
        <Tile
          label="PICKUPS"
          value={String(stats.pickups)}
          note={median !== null ? `median session ${sessionLength(median)}` : undefined}
        />
        <Tile
          label="DOWNTIME"
          value={report.night ? duration((report.night.end - report.night.start) / 60_000) : '–'}
          note={
            report.night
              ? `${formatClock(report.night.start, timeZone)} → ${formatClock(report.night.end, timeZone)}`
              : stats.wake.status === 'sleepless'
                ? 'no night found'
                : 'not up yet'
          }
        />
        <Tile
          label="LONGEST FOCUS"
          value={longest ? duration(longest.minutes) : '–'}
          note={
            longest
              ? `${shortRange(longest.start, longest.end, timeZone)}, ${longest.source === 'timer' ? 'timer' : 'logged'}`
              : 'no focus yet'
          }
        />
      </View>

      <Section title="TIMELINE">
        <HourChart
          bars={report.bars}
          boundaryHour={dayBoundaryHour}
          firstJunkMinute={stats.firstJunkMinute}
          avgMinute={normal ? avg.firstJunkMinute : null}
          downtime={downtimeMinutes(report.night, today)}
          tail={stats.tail}
          muted={!normal}
          nowMinute={nowMinute(today)}
          onPressMinute={
            todayVisible.length > 0
              ? (minute) => {
                  const item = windowAt(todayVisible, dayStart, minute);
                  if (item) answers.ask(item);
                }
              : undefined
          }
        />
        <View style={styles.legend}>
          {(
            [
              ['focus', 'Focus'],
              ['junk', 'Junk'],
              ['other', 'Other apps'],
              ['utility', 'Call / hotspot'],
            ] as const
          ).map(([key, label]) => (
            <View key={key} style={styles.legendItem}>
              <View style={[styles.legendSwatch, { backgroundColor: BAR_COLORS[key] }]} />
              <Text size={11} color={colors.muted}>
                {label}
              </Text>
            </View>
          ))}
          <View style={styles.legendItem}>
            <View
              style={[
                styles.legendSwatch,
                styles.legendOutline,
                {
                  borderColor: OUTLINE_COLORS.unconfirmed.stroke,
                  backgroundColor: OUTLINE_COLORS.unconfirmed.hatch,
                },
              ]}
            />
            <Text size={11} color={colors.muted}>
              Unconfirmed
            </Text>
          </View>
          <View style={styles.legendItem}>
            <View
              style={[
                styles.legendSwatch,
                styles.legendOutline,
                { borderColor: OUTLINE_COLORS.off.stroke },
              ]}
            />
            <Text size={11} color={colors.muted}>
              Off
            </Text>
          </View>
        </View>
      </Section>

      <UnconfirmedRows
        items={unconfirmed}
        answers={answers}
        showDay
        title={(count) => `UNCONFIRMED · ${count}`}
        gap={26}
      />

      {full ? <Details report={report} /> : <DetailsSkeleton />}
    </>
  );
}

/** Everything below the Timeline: heavier, so it renders once the sheet is up. */
function Details({ report }: { report: Ready }) {
  const settings = useSettings();
  const { timeZone, dayBoundaryHour } = settings;
  const { stats, avg, today, history } = report;
  const hasAvg = avg.days > 0 && stats.dayType === 'normal';
  const week = history.slice(0, 7);
  const cutoff = afterWake(settings.earnedAfterWakeMin);

  const buckets = junkBuckets(today);
  const leads = leadIns(today);
  // Each app against earlier days up to the same time of day.
  const apps = appRows(
    today,
    week.map((h) => asOfSameTime(h.input, today)),
  );
  // Names only for the apps this report shows.
  const names = useAppNames([
    ...apps.map((a) => a.app),
    ...leads.map((l) => l.app).filter((app) => app !== FRESH_UNLOCK),
    ...(stats.firstJunk ? [stats.firstJunk.app] : []),
  ]);
  const heatRows = [
    {
      label: 'Today',
      today: true,
      hours: report.bars.map((b) => b.junk),
      muted: stats.dayType !== 'normal',
    },
    ...week.map((h, i) => ({
      label: shortDay(h.input.day),
      today: false,
      hours: report.heat[i],
      muted: h.stats.dayType !== 'normal',
    })),
  ];
  // Sick days and days off are drawn (grey) but left out of the peak.
  const cluster = junkCluster(heatRows.filter((r) => !r.muted).map((r) => r.hours));
  const scatter = [...history.map((h) => h.stats), { ...stats, today: true }]
    .filter((s) => s.firstJunkAfterWake !== null && s.dayType === 'normal')
    .map((s) => ({
      afterWake: s.firstJunkAfterWake!,
      junk: s.junk,
      today: 'today' in s,
      sleepless: s.wake.status === 'sleepless',
    }));

  return (
    <>
      {scatter.length >= 3 ? (
        <Section title={`FIRST-JUNK IMPACT · ${history.length}D`}>
          <JunkScatter
            points={scatter}
            cutoff={settings.earnedAfterWakeMin}
            averages={report.earlyCost}
          />
          {report.earlyCost ? (
            <Text size={13} color={colors.muted} style={styles.insight} tabular>
              Avg Junk · first &lt; {cutoff}{' '}
              <Text size={13} color={colors.offTaskSoftText}>
                {duration(report.earlyCost.before)}
              </Text>
              {' · '}≥ {cutoff}{' '}
              <Text size={13} color={colors.goodSoftText}>
                {duration(report.earlyCost.after)}
              </Text>
              {` · ${report.earlyCost.beforeDays}d vs ${report.earlyCost.afterDays}d`}
            </Text>
          ) : null}
        </Section>
      ) : null}

      {cluster ? (
        <Section title={`JUNK HEATMAP · ${heatRows.length}D`}>
          <JunkHeatmap rows={heatRows} boundaryHour={dayBoundaryHour} cluster={cluster} />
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
            of Junk · {freeBlockNote(cluster, settings.freeBlock, dayBoundaryHour)}
          </Text>
        </Section>
      ) : null}

      {buckets.some((b) => b.count > 0) ? (
        <Section title={`SESSION PROFILE · ${buckets.reduce((s, b) => s + b.count, 0)}`}>
          {buckets.map((b) => (
            <View key={b.label} style={styles.bucket}>
              <Text size={13} color={colors.muted} style={styles.bucketLabel}>
                {b.label}
              </Text>
              <View style={styles.bucketTrack}>
                <View
                  style={[
                    styles.bucketFill,
                    {
                      width: `${(b.minutes / Math.max(...buckets.map((x) => x.minutes), 1)) * 100}%`,
                    },
                  ]}
                />
              </View>
              <Text size={13} tabular style={styles.bucketCount}>
                {b.count}×
              </Text>
              <Text size={13} color={colors.muted} tabular style={styles.bucketMinutes}>
                {b.minutes}m
              </Text>
            </View>
          ))}

          {leads.length > 0 ? (
            <>
              <Text size={12} color={colors.muted} style={[styles.caps, styles.subTitle]}>
                TRIGGERS
              </Text>
              <View style={styles.chips}>
                {leads.slice(0, 6).map((l) => (
                  <View key={l.app} style={styles.chip}>
                    <Text size={13} tabular>
                      {leadName(names, l.app)}{' '}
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
      ) : null}

      {apps.length > 0 ? (
        <View>
          <View style={[styles.tableRow, styles.tableHead]}>
            <Text size={11} color={colors.muted} style={[styles.flex, styles.caps]}>
              APP USAGE
            </Text>
            <Text size={11} color={colors.muted} style={[styles.colToday, styles.caps]}>
              TODAY
            </Text>
            <Text size={11} color={colors.muted} style={[styles.colOpens, styles.caps]}>
              OPENS
            </Text>
            <Text size={11} color={colors.muted} style={[styles.colAvg, styles.caps]}>
              VS AVG
            </Text>
          </View>
          {apps.map((a) => (
            <View key={a.app} style={[styles.tableRow, styles.tableLine]}>
              <View style={styles.flex}>
                <Text size={14} numberOfLines={1}>
                  {appName(names, a.app)}
                </Text>
                <Text size={11} color={CLASS_COLOR[a.cls]} style={styles.cls}>
                  {CLASS_LABEL[a.cls]}
                </Text>
              </View>
              <Text size={14} tabular style={styles.colToday}>
                {duration(a.minutes)}
              </Text>
              <Text size={14} color={colors.muted} tabular style={styles.colOpens}>
                {a.opens}
              </Text>
              <View style={styles.colAvg}>
                {hasAvg ? (
                  <Delta
                    value={a.vsAvg}
                    better={a.cls === 'growth' ? 'up' : 'down'}
                    format={duration}
                  />
                ) : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}

      <Section title="CHILL CREDIT" gap={0}>
        <Ledger
          label={`Earned · ${duration(stats.focus)} focus × ${settings.chillCreditPerFocusHour}/h`}
          value={`+${report.credit.earned}m`}
          color={colors.goodSoftText}
        />
        <Ledger
          label="Junk outside Free block"
          value={`−${report.credit.spent}m`}
          color={colors.offTaskSoftText}
        />
        <Ledger
          label="Junk inside Free block · not counted"
          value={`${report.credit.insideFree}m`}
          color={colors.muted}
        />
        <View style={styles.balance}>
          <Text size={14}>Balance</Text>
          <Text
            serif
            size={26}
            tabular
            color={
              report.credit.balance < 0
                ? colors.offTaskSoftText
                : report.credit.balance > 0
                  ? colors.goodSoftText
                  : colors.muted
            }>
            {report.credit.balance < 0 ? '−' : report.credit.balance > 0 ? '+' : ''}
            {Math.abs(report.credit.balance)}m
          </Text>
        </View>
      </Section>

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
        {[
          { label: 'Today', stats },
          ...week.slice(0, 6).map((h) => ({ label: shortDay(h.stats.day), stats: h.stats })),
        ].map(({ label, stats: s }, i) => (
          <View key={label} style={[styles.tableRow, styles.dayLine]}>
            <Text size={13} color={i === 0 ? colors.text : colors.muted} style={styles.flex}>
              {label}
            </Text>
            <Text
              size={13}
              tabular
              color={s.dayType !== 'normal' ? colors.muted : undefined}
              style={styles.colFirst}>
              {s.dayType !== 'normal'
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
                s.focusBefore >= settings.focusMinutesBeforeChill
                  ? colors.goodSoftText
                  : colors.text
              }
              style={styles.colSmall}>
              {s.hasData ? focusAmount(s.focusBefore) : '–'}
            </Text>
            <Text size={13} tabular style={styles.colSmall}>
              {s.hasData ? duration(s.junk) : '–'}
            </Text>
            <Text size={13} color={colors.muted} tabular style={styles.colScreen}>
              {s.hasData ? duration(s.screen) : '–'}
            </Text>
          </View>
        ))}
        {hasAvg ? (
          <View style={[styles.tableRow, styles.dayLine, styles.avgLine]}>
            <Text size={13} color={colors.muted} style={styles.flex}>
              7-day avg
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

      {report.utility.map((u) => (
        <View key={`${u.app}-${u.start}`} style={styles.utility}>
          <View style={styles.utilityDot} />
          <Text size={13} color="#C7C7CC" tabular>
            {u.app === 'hotspot' ? 'Hotspot' : 'Call'} at {formatClock(u.start, timeZone)},{' '}
            {duration((u.end - u.start) / 60_000)} · not judged
          </Text>
        </View>
      ))}
    </>
  );
}

/** "Work came first." / "Play came first." with the numbers that decided it. */
/**
 * The verdict for the top card: its tone (the card's colours) and its content (ring, title,
 * the numbers behind it). The day carousel draws the card around it.
 */
function useVerdict(report: Ready, names: Map<string, string>) {
  const settings = useSettings();
  // As a judged day, even when it's marked: swiping back to Judged shows it straight away.
  const stats = report.judged;
  const chill = stats.chill;
  const target = settings.focusMinutesBeforeChill;

  let tone: 'good' | 'bad' | 'neutral' = 'neutral';
  let title = 'Clean';
  let detail = `${focusAmount(stats.focus)} / ${target}m focus · no Junk yet`;
  let progress = Math.min(1, stats.focus / target);
  if (chill.status === 'earned' || chill.status === 'slip') {
    const app = appName(names, chill.app);
    const at = formatClock(chill.at, settings.timeZone);
    tone = chill.status === 'earned' ? 'good' : 'bad';
    title = chill.status === 'earned' ? 'Earned' : 'Slip';
    if (chill.rule.kind === 'focus') {
      detail = `${focusAmount(chill.rule.minutes)} / ${target}m focus · first Junk ${at} · ${app}`;
      progress = Math.min(1, chill.rule.minutes / target);
    } else {
      const sinceWake = afterWake(Math.max(0, Math.round((chill.at - chill.rule.wakeAt) / 60_000)));
      const wake = chill.rule.assumedWake
        ? `assumed wake ${formatClock(chill.rule.wakeAt, settings.timeZone)}`
        : 'after waking';
      detail = `No focus · first Junk ${at} · ${app} · ${sinceWake} ${wake} · limit ${afterWake(chill.rule.afterWakeMin)}`;
      progress = chill.status === 'earned' ? 1 : 0;
    }
    // A would-be Slip's answer: WORK made it Earned.
    if (chill.reason) detail += ` · ${chill.reason.toUpperCase()}`;
  }
  const palette = {
    good: {
      bg: colors.goodSoftBg,
      border: '#1D4A2A',
      ring: colors.good,
      text: colors.goodSoftText,
    },
    bad: {
      bg: colors.offTaskSoftBg,
      border: '#4A2E10',
      ring: colors.offTask,
      text: colors.offTaskSoftText,
    },
    neutral: { bg: colors.chip, border: colors.chipBorder, ring: colors.muted, text: colors.text },
  }[tone];
  const circumference = 2 * Math.PI * 20;

  const content = (
    <View style={styles.verdict}>
      <Svg width={44} height={44} viewBox="0 0 44 44">
        <Circle cx={22} cy={22} r={20} fill="none" stroke={palette.border} strokeWidth={3} />
        <Circle
          cx={22}
          cy={22}
          r={20}
          fill="none"
          stroke={palette.ring}
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray={`${circumference}`}
          strokeDashoffset={circumference * (1 - progress)}
          transform="rotate(-90 22 22)"
        />
        {tone === 'good' ? (
          <Path
            d="M14 22.5l5 5L30 16.5"
            fill="none"
            stroke={palette.text}
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : tone === 'bad' ? (
          <Path d="M15 22h14" stroke={palette.text} strokeWidth={2.6} strokeLinecap="round" />
        ) : null}
      </Svg>
      <View style={styles.flex}>
        <Text serif size={24} color={palette.text} style={styles.verdictTitle}>
          {title}
        </Text>
        <Text size={13} color="#C7C7CC" tabular style={styles.verdictDetail}>
          {detail}
        </Text>
      </View>
    </View>
  );
  return { bg: palette.bg, border: palette.border, content };
}

function Tile({
  label,
  value,
  note,
  children,
}: {
  label: string;
  value: string;
  note?: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.tile}>
      <Text size={11} color={colors.muted} style={styles.tileLabel}>
        {label}
      </Text>
      <Text serif size={26} tabular style={styles.tileValue}>
        {value}
      </Text>
      {children}
      {note ? (
        <Text size={12} color={colors.muted} numberOfLines={1}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

function Section({
  title,
  children,
  gap = 10,
}: {
  title: string;
  children: ReactNode;
  gap?: number;
}) {
  return (
    <View style={{ gap }}>
      <Text
        size={12}
        color={colors.muted}
        style={[styles.caps, gap === 0 && styles.sectionTitleGap]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Ledger({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <View style={styles.ledger}>
      <Text size={14} color={colors.muted} style={styles.flex}>
        {label}
      </Text>
      <Text size={14} color={color} tabular>
        {value}
      </Text>
    </View>
  );
}

const CLASS_LABEL = { growth: 'Growth', neutral: 'Neutral', junk: 'Junk' } as const;
const CLASS_COLOR = {
  growth: colors.goodSoftText,
  neutral: colors.muted,
  junk: colors.offTaskSoftText,
} as const;

const leadName = (names: Map<string, string>, app: string) =>
  app === FRESH_UNLOCK ? 'Fresh unlock' : appName(names, app);

function sessionLength(msValue: number) {
  const s = Math.round(msValue / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** '15:00 → 16:40'. */
function shortRange(start: number, end: number, timeZone: string) {
  return `${formatClock(start, timeZone)} → ${formatClock(end, timeZone)}`;
}

/** Whether the heaviest Junk stretch sits inside the Free block. */
function freeBlockNote(
  cluster: { startHour: number; endHour: number },
  free: { start: string; end: string },
  boundaryHour: number,
) {
  const freeStart = minutesSinceDayStart(parseTimeOfDay(free.start), boundaryHour) / 60;
  const freeEndRaw = minutesSinceDayStart(parseTimeOfDay(free.end), boundaryHour) / 60;
  const freeEnd = freeEndRaw === 0 ? 24 : freeEndRaw;
  const end = cluster.endHour === 0 ? 24 : cluster.endHour;
  const range = `${formatTimeOfDay(free.start)}–${formatTimeOfDay(free.end)}`;
  return cluster.startHour >= freeStart && end <= freeEnd
    ? `inside Free block`
    : `Free block ${range}`;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.card,
  },
  content: {
    paddingTop: Platform.OS === 'ios' ? 24 : 10,
    paddingHorizontal: 18,
    gap: 26,
  },
  grabber: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#3A3A3C',
    alignSelf: 'center',
  },
  caps: {
    letterSpacing: 1.2,
  },
  title: {
    marginTop: 2,
    lineHeight: 34,
  },
  flex: {
    flex: 1,
  },
  verdict: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  verdictTitle: {
    lineHeight: 28,
  },
  verdictDetail: {
    marginTop: 4,
  },
  skeletonHeader: {
    gap: 8,
  },
  tileBone: {
    width: '48.8%',
    flexGrow: 1,
    flexBasis: '45%',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tile: {
    width: '48.8%',
    flexGrow: 1,
    flexBasis: '45%',
    gap: 4,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.background,
  },
  tileLabel: {
    letterSpacing: 1,
  },
  tileValue: {
    lineHeight: 30,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendSwatch: {
    width: 8,
    height: 8,
    borderRadius: 2,
  },
  legendOutline: {
    borderWidth: 1,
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
    width: 40,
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
  tableLine: {
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  cls: {
    marginTop: 2,
  },
  colToday: {
    width: 70,
    textAlign: 'right',
  },
  colOpens: {
    width: 56,
    textAlign: 'right',
  },
  colAvg: {
    width: 62,
    alignItems: 'flex-end',
    textAlign: 'right',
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
  sectionTitleGap: {
    marginBottom: 8,
  },
  ledger: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  balance: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.chipBorder,
  },
  utility: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(91,155,245,0.10)',
  },
  utilityDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(91,155,245,0.6)',
  },
});
