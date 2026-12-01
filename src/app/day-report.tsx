import { type ReactNode, useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from 'expo-router';
import Svg, { Circle, Path } from 'react-native-svg';

import { DayCarousel } from '@/components/day-report/day-carousel';
import { Delta } from '@/components/day-report/delta';
import {
  afterWake,
  appName,
  duration,
  downtimeMinutes,
  nowMinute,
  focusAmount,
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
import { appRows, asOfSameTime, longestFocus, medianScreenSession } from '@/tracking/report';
import { type DayReport, useAppNames, useDayReport } from '@/tracking/use-day-report';
import { formatClock, formatDayLabel } from '@/time';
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

/** Placeholder for App Usage below the Timeline, about its real height. */
function DetailsSkeleton() {
  return (
    <Breathing>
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

/**
 * Below the Timeline, today only: App Usage and calls / hotspot. Renders once the sheet is up.
 * The week-shaped sections (trend, heatmap, First-Junk Impact, Session Profile) are the Review's.
 */
function Details({ report }: { report: Ready }) {
  const { timeZone } = useSettings();
  const { stats, avg, today, history } = report;
  const hasAvg = avg.days > 0 && stats.dayType === 'normal';
  // Each app against earlier days up to the same time of day.
  const apps = appRows(
    today,
    history.slice(0, 7).map((h) => asOfSameTime(h.input, today)),
  );
  // Names only for the apps this report shows.
  const names = useAppNames(apps.map((a) => a.app));

  return (
    <>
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
  if (chill.status === 'earned' || chill.status === 'slip' || chill.status === 'unknown') {
    const app = appName(names, chill.app);
    const at = formatClock(chill.at, settings.timeZone);
    // Unknown: a would-be Slip with no answer. Neutral, never a Slip by default.
    tone = chill.status === 'earned' ? 'good' : chill.status === 'slip' ? 'bad' : 'neutral';
    title = chill.status === 'earned' ? 'Earned' : chill.status === 'slip' ? 'Slip' : 'Unknown';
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
    // A would-be Slip's answer: DID WORK FIRST made it Earned.
    if (chill.reason) detail += ` · ${REASON_LABEL[chill.reason]}`;
    if (chill.status === 'unknown') progress = 0;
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

const REASON_LABEL = { work: 'DID WORK FIRST', groggy: 'GROGGY', bored: 'BORED' } as const;

const CLASS_LABEL = { growth: 'Growth', neutral: 'Neutral', junk: 'Junk' } as const;
const CLASS_COLOR = {
  growth: colors.goodSoftText,
  neutral: colors.muted,
  junk: colors.offTaskSoftText,
} as const;

function sessionLength(msValue: number) {
  const s = Math.round(msValue / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** '15:00 → 16:40'. */
function shortRange(start: number, end: number, timeZone: string) {
  return `${formatClock(start, timeZone)} → ${formatClock(end, timeZone)}`;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    // A sheet on the phone; a page on the Mac, black like the rest.
    backgroundColor: Platform.OS === 'web' ? colors.background : colors.card,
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
  // Numbers on the page, no boxes (the redesign): a divider above each row of two.
  tile: {
    width: '48.8%',
    flexGrow: 1,
    flexBasis: '45%',
    gap: 4,
    paddingVertical: 12,
    paddingHorizontal: 2,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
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
  sectionTitleGap: {
    marginBottom: 8,
  },
  utility: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(91,155,245,0.10)',
  },
  utilityDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(91,155,245,0.6)',
  },
});
