import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';

import type { HourBar } from '@/tracking/report';
import { colors, fonts } from '@/ui';

import { dayMinuteClock, hourLabel } from './format';

/** Stack order from the bottom, and colours (design/day-report/screens/16-today-card.html). */
export const BAR_COLORS = {
  utility: 'rgba(91,155,245,0.6)',
  focus: colors.good,
  other: 'rgba(245,245,245,0.42)',
  junk: colors.offTask,
} as const;
const STACK = ['utility', 'focus', 'other', 'junk'] as const;

const HEIGHT = 110;
const TOP = 16;
const MID = 54;
const BASE = 92;
const MAX_BAR = BASE - TOP;
const GAP = 3;

/**
 * 24 bars from the day's start, each the minutes used that hour (0–60), stacked by category.
 * A white line marks the first Junk, a dashed line the 7-day average first Junk.
 */
export function HourChart({
  bars,
  boundaryHour,
  firstJunkMinute,
  avgMinute,
}: {
  bars: HourBar[];
  boundaryHour: number;
  /** Minutes after the day's start. */
  firstJunkMinute: number | null;
  avgMinute: number | null;
}) {
  const [width, setWidth] = useState(0);
  const step = width / 24;
  const barWidth = Math.max(step - GAP, 1);
  const xOf = (minute: number) => (minute / 1440) * width;
  const font = { fontFamily: fonts.sans400, fontSize: 10 };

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

  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: HEIGHT }}>
      {width > 0 ? (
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
          <Line x1={0} x2={width} y1={BASE} y2={BASE} stroke={colors.cardBorder} strokeWidth={1} />
          {bars.map((bar, i) => {
            const x = i * step;
            const total = STACK.reduce((sum, key) => sum + bar[key], 0);
            if (total < 0.5) {
              return (
                <Rect
                  key={i}
                  x={x}
                  y={BASE - 2}
                  width={barWidth}
                  height={2}
                  rx={1}
                  fill="rgba(245,245,245,0.14)"
                />
              );
            }
            let bottom = BASE - 1;
            return STACK.map((key) => {
              const h = (Math.min(bar[key], 60) / 60) * MAX_BAR;
              if (h < 0.5) return null;
              const rect = (
                <Rect
                  key={`${i}-${key}`}
                  x={x}
                  y={bottom - h}
                  width={barWidth}
                  height={Math.max(h - 1, 1)}
                  rx={2}
                  fill={BAR_COLORS[key]}
                />
              );
              bottom -= h;
              return rect;
            });
          })}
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
      ) : null}
    </View>
  );
}
