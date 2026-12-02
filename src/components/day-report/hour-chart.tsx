import { Platform, Pressable, View } from 'react-native';
import Svg, { Defs, Line, Path, Pattern, Rect, Text as SvgText } from 'react-native-svg';

import type { HourBar } from '@/tracking/report';
import { colors, fonts } from '@/ui';

import { dayMinuteClock, duration, hourLabel } from './format';
import { ChartReveal } from './chart-reveal';
import { batchByFill, roundedRect } from './paths';
import { useChartWidth } from './use-chart-width';

/** Stack order from the bottom, and colours (design/day-report/screens/16-today-card.html). */
export const BAR_COLORS = {
  utility: 'rgba(91,155,245,0.6)',
  focus: colors.good,
  other: 'rgba(245,245,245,0.42)',
  junk: colors.offTask,
} as const;
const STACK = ['utility', 'focus', 'other', 'junk'] as const;
/** Idle work-block time, drawn as outlines on top of what was used: never a solid colour. */
const OUTLINED = ['unconfirmed', 'off'] as const;
export const OUTLINE_COLORS = {
  /** No answer yet: faint green hatching, green-ish edge. */
  unconfirmed: { stroke: 'rgba(61,210,107,0.55)', hatch: 'rgba(61,210,107,0.32)' },
  /** Answered "not focus": a neutral outline, like Downtime. */
  off: { stroke: 'rgba(245,245,245,0.28)' },
} as const;

const HEIGHT = 110;
const TOP = 16;
const MID = 54;
const BASE = 92;
const MAX_BAR = BASE - TOP;
const GAP = 3;
const EMPTY_BAR = 'rgba(245,245,245,0.14)';

/**
 * 24 bars from the day's start, each the minutes used that hour (0–60), stacked by category.
 * A white line marks the first Junk, a dashed line the 7-day average first Junk. Last night's
 * idle stretch is an outlined Downtime block up to waking; Junk before waking (the Tail) is
 * hatched. Idle work-block time is outlined on top: hatched green while Unconfirmed, plain once
 * answered "not focus". Tapping it (with `onPressMinute`) asks about that window.
 */
export function HourChart({
  bars,
  boundaryHour,
  firstJunkMinute,
  avgMinute,
  downtime = null,
  tail = 0,
  inset = 36,
  reveal,
  muted = false,
  nowMinute = null,
  onPressMinute,
  surface,
}: {
  bars: HourBar[];
  boundaryHour: number;
  /** Minutes after the day's start. */
  firstJunkMinute: number | null;
  avgMinute: number | null;
  /** Last night's idle stretch within the day, in minutes after the day's start. */
  downtime?: { from: number; to: number } | null;
  /** Junk minutes before waking. */
  tail?: number;
  /** Horizontal padding around the chart, for its first-frame width. */
  inset?: number;
  /** Draw itself left to right the first time it shows this launch (an id per placement). */
  reveal?: string;
  /** Greyed (a sick day or a day off): still shown, not judged. */
  muted?: boolean;
  /**
   * Today: minutes after the day's start now. Hours still ahead get no placeholder, and a thin
   * line marks now, so a quiet stretch reads as "nothing yet", not "stopped at 12:15".
   */
  nowMinute?: number | null;
  /** A tap on the chart, as minutes after the day's start. */
  onPressMinute?: (minute: number) => void;
  /** What the chart sits on (its reveal wipes in that colour): a card, or the page. */
  surface?: string;
}) {
  const { width, onLayout } = useChartWidth(inset);
  const step = width / 24;
  const barWidth = Math.max(step - GAP, 1);
  const xOf = (minute: number) => (minute / 1440) * width;
  const font = { fontFamily: fonts.sans400, fontSize: 10 };

  // Every bar segment of one colour is one path.
  const batch = batchByFill();
  const outlines = { unconfirmed: '', off: '' };
  bars.forEach((bar, i) => {
    const x = i * step;
    const total = [...STACK, ...OUTLINED].reduce((sum, key) => sum + bar[key], 0);
    if (total < 0.5) {
      if (nowMinute === null || i * 60 <= nowMinute) {
        batch.add(EMPTY_BAR, roundedRect(x, BASE - 2, barWidth, 2, 1));
      }
      return;
    }
    let bottom = BASE - 1;
    for (const key of STACK) {
      const h = (Math.min(bar[key], 60) / 60) * MAX_BAR;
      if (h < 0.5) continue;
      // Junk before waking (the Tail) is hatched, under the rest of the hour's Junk.
      const tail = key === 'junk' ? (Math.min(bar.tail, bar.junk) / bar.junk) * h : 0;
      const parts =
        tail >= 0.5
          ? [
              { h: tail, fill: 'url(#tail)' },
              { h: h - tail, fill: BAR_COLORS.junk },
            ]
          : [{ h, fill: BAR_COLORS[key] }];
      for (const part of parts) {
        if (part.h < 0.5) continue;
        batch.add(part.fill, roundedRect(x, bottom - part.h, barWidth, Math.max(part.h - 1, 1), 2));
        bottom -= part.h;
      }
    }
    for (const key of OUTLINED) {
      const h = (Math.min(bar[key], 60) / 60) * MAX_BAR;
      if (h < 1.5) continue;
      // Half-pixel inset keeps the 1px outline crisp and inside the bar.
      outlines[key] += roundedRect(x + 0.5, bottom - h + 0.5, barWidth - 1, h - 2, 2);
      bottom -= h;
    }
  });
  const barPaths = batch.paths();

  const markers: { x: number; label: string; color: string; dashed: boolean }[] = [];
  if (avgMinute !== null) {
    markers.push({
      x: xOf(avgMinute),
      label: `your avg ${dayMinuteClock(avgMinute, boundaryHour)}`,
      color: colors.muted,
      dashed: true,
    });
  }
  if (firstJunkMinute !== null) {
    markers.push({
      x: xOf(firstJunkMinute),
      label: 'first junk',
      color: colors.text,
      dashed: false,
    });
  }
  // Labels point away from each other: the earlier marker's label goes left of its line.
  const sorted = [...markers].sort((a, b) => a.x - b.x);
  const anchors = new Map(
    sorted.map((m, i) => [
      m,
      sorted.length === 2 ? (i === 0 ? 'end' : 'start') : m.x > width - 90 ? 'end' : 'start',
    ]),
  );

  const chart = (
    <View onLayout={onLayout} style={{ height: HEIGHT, opacity: muted ? 0.4 : 1 }}>
      {width > 0 ? (
        <MaybeReveal id={reveal} width={width} surface={surface}>
          <Svg width={width} height={HEIGHT}>
            <Line x1={0} x2={width} y1={TOP} y2={TOP} stroke={colors.cardBorder} strokeWidth={1} />
            <Line
              x1={0}
              x2={width}
              y1={MID}
              y2={MID}
              stroke={colors.cardBorder}
              strokeWidth={1}
              strokeDasharray="2 3"
            />
            <Line
              x1={0}
              x2={width}
              y1={BASE}
              y2={BASE}
              stroke={colors.cardBorder}
              strokeWidth={1}
            />
            <Defs>
              <Pattern
                id="tail"
                width={4}
                height={4}
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)">
                <Rect width={2} height={4} fill={colors.offTask} />
              </Pattern>
              {/* Diagonal lines drawn in the tile (corner stubs keep them continuous); a rotated
                  tile renders as dots on iOS. */}
              <Pattern id="unconfirmed" width={6} height={6} patternUnits="userSpaceOnUse">
                <Path
                  d="M0 6L6 0M-1 1L1 -1M5 7L7 5"
                  stroke={OUTLINE_COLORS.unconfirmed.hatch}
                  strokeWidth={1.2}
                />
              </Pattern>
            </Defs>
            {downtime && downtime.to > downtime.from ? (
              <>
                <Rect
                  x={xOf(downtime.from) + 0.5}
                  y={TOP + 4}
                  width={Math.max(xOf(downtime.to) - xOf(downtime.from) - 1, 1)}
                  height={BASE - TOP - 6}
                  rx={4}
                  fill="none"
                  stroke="rgba(245,245,245,0.22)"
                  strokeWidth={1}
                  strokeDasharray="2 3"
                />
                {xOf(downtime.to) - xOf(downtime.from) > 64 ? (
                  <SvgText x={xOf(downtime.from) + 6} y={TOP + 16} fill={colors.muted} {...font}>
                    {tail > 0 ? `downtime · tail ${duration(tail)}` : 'downtime'}
                  </SvgText>
                ) : null}
              </>
            ) : null}
            {barPaths.map(([fill, d]) => (
              <Path key={fill} d={d} fill={fill} />
            ))}
            {outlines.off ? (
              <Path
                d={outlines.off}
                fill="none"
                stroke={OUTLINE_COLORS.off.stroke}
                strokeWidth={1}
              />
            ) : null}
            {outlines.unconfirmed ? (
              <Path
                d={outlines.unconfirmed}
                fill="url(#unconfirmed)"
                stroke={OUTLINE_COLORS.unconfirmed.stroke}
                strokeWidth={1}
              />
            ) : null}
            {nowMinute !== null ? (
              <Line
                x1={xOf(nowMinute)}
                x2={xOf(nowMinute)}
                y1={TOP + 2}
                y2={BASE}
                stroke={colors.action}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            ) : null}
            {markers.map((m) => {
              const anchor = anchors.get(m) as 'start' | 'end';
              return [
                <Line
                  key={`${m.label}-line`}
                  x1={m.x}
                  x2={m.x}
                  y1={14}
                  y2={BASE}
                  stroke={m.color}
                  strokeWidth={1.5}
                  strokeDasharray={m.dashed ? '3 3' : undefined}
                />,
                <SvgText
                  key={`${m.label}-text`}
                  x={anchor === 'end' ? m.x - 4 : m.x + 4}
                  y={10}
                  textAnchor={anchor}
                  fill={m.color}
                  {...font}>
                  {m.label}
                </SvgText>,
              ];
            })}
            {[0, 6, 12, 18, 24].map((h) => (
              <SvgText
                key={h}
                x={h === 24 ? width : h * step}
                y={108}
                textAnchor={h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}
                fill={colors.muted}
                {...font}>
                {hourLabel(h % 24, boundaryHour)}
              </SvgText>
            ))}
          </Svg>
        </MaybeReveal>
      ) : null}
    </View>
  );
  if (!onPressMinute || width === 0) return chart;
  return (
    <Pressable
      onPress={(e) => onPressMinute((e.nativeEvent.locationX / width) * 1440)}
      accessibilityRole="button"
      accessibilityHint="Asks about the idle time you tapped">
      {chart}
    </Pressable>
  );
}

function MaybeReveal({
  id,
  width,
  surface,
  children,
}: {
  id: string | undefined;
  width: number;
  surface?: string;
  children: React.ReactNode;
}) {
  if (!id) return children;
  return (
    <ChartReveal
      id={id}
      width={width}
      background={surface ?? (Platform.OS === 'web' ? colors.background : colors.card)}>
      {children}
    </ChartReveal>
  );
}
