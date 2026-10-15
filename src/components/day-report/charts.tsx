import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { colors, fonts } from '@/ui';

import { hourLabel } from './format';

const font = { fontFamily: fonts.sans400, fontSize: 10 };
const HOUR = 60;

function useWidth() {
  const [width, setWidth] = useState(0);
  return {
    width,
    onLayout: (e: { nativeEvent: { layout: { width: number } } }) =>
      setWidth(e.nativeEvent.layout.width),
  };
}

export type ScatterPoint = { minute: number; junk: number; today?: boolean };

/**
 * First Junk time (x, minutes after the day's start) against that day's Junk total (y), with
 * the cutoff as a dashed line and the average Junk before and after it when there's enough data.
 */
export function JunkScatter({
  points,
  cutoffMinute,
  boundaryHour,
  averages,
}: {
  points: ScatterPoint[];
  cutoffMinute: number;
  boundaryHour: number;
  averages: { before: number; after: number } | null;
}) {
  const { width, onLayout } = useWidth();
  const height = 150;
  const left = 30;
  const bottom = 128;
  const top = 6;
  const minutes = [...points.map((p) => p.minute), cutoffMinute];
  const fromHour = Math.floor((Math.min(...minutes) - 30) / HOUR);
  const toHour = Math.ceil((Math.max(...minutes) + 30) / HOUR);
  const xOf = (m: number) => left + ((m / HOUR - fromHour) / (toHour - fromHour)) * (width - left);
  const yMaxHours = Math.max(
    4,
    Math.ceil(Math.max(...points.map((p) => p.junk / HOUR), 0) / 2) * 2,
  );
  const yOf = (junkMinutes: number) =>
    bottom - (junkMinutes / HOUR / yMaxHours) * (bottom - top - 20);
  const cut = xOf(cutoffMinute);
  const hourTicks = Array.from({ length: toHour - fromHour + 1 }, (_, i) => fromHour + i).filter(
    (_, i, all) => all.length <= 7 || i % 2 === 0,
  );
  const today = points.find((p) => p.today);

  return (
    <View onLayout={onLayout} style={{ height }}>
      {width > 0 ? (
        <Svg width={width} height={height}>
          {Array.from({ length: yMaxHours / 2 + 1 }, (_, i) => i * 2).map((h) => (
            <SvgText
              key={`y${h}`}
              x={24}
              y={yOf(h * HOUR) + 3}
              textAnchor="end"
              fill={colors.muted}
              {...font}>
              {h === 0 ? '0' : `${h}h`}
            </SvgText>
          ))}
          {Array.from({ length: yMaxHours / 2 + 1 }, (_, i) => i * 2).map((h) => (
            <Line
              key={`g${h}`}
              x1={left}
              x2={width}
              y1={yOf(h * HOUR)}
              y2={yOf(h * HOUR)}
              stroke={colors.cardBorder}
            />
          ))}
          <Line
            x1={cut}
            x2={cut}
            y1={top}
            y2={bottom}
            stroke={colors.text}
            strokeOpacity={0.5}
            strokeDasharray="3 3"
          />
          {hourTicks.map((h) => (
            <SvgText
              key={`x${h}`}
              x={xOf(h * HOUR)}
              y={144}
              textAnchor="middle"
              fill={colors.muted}
              {...font}>
              {hourLabel(h, boundaryHour)}
            </SvgText>
          ))}
          {averages ? (
            <>
              <Line
                x1={left}
                x2={cut - 4}
                y1={yOf(averages.before)}
                y2={yOf(averages.before)}
                stroke={colors.offTaskSoftText}
                strokeWidth={1.5}
              />
              <Line
                x1={cut + 4}
                x2={width}
                y1={yOf(averages.after)}
                y2={yOf(averages.after)}
                stroke={colors.goodSoftText}
                strokeWidth={1.5}
              />
            </>
          ) : null}
          {points
            .filter((p) => !p.today)
            .map((p, i) => (
              <Circle
                key={i}
                cx={xOf(p.minute)}
                cy={yOf(p.junk)}
                r={4}
                fill="rgba(245,245,245,0.42)"
              />
            ))}
          {today ? (
            <>
              <Circle
                cx={xOf(today.minute)}
                cy={yOf(today.junk)}
                r={6}
                fill="#000"
                stroke={colors.text}
                strokeWidth={2}
              />
              <SvgText
                x={xOf(today.minute) - 10}
                y={yOf(today.junk) + 4}
                textAnchor="end"
                fill={colors.text}
                {...font}>
                today
              </SvgText>
            </>
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}

/** Opacity for a heatmap cell: none is a faint square, 45+ minutes is full orange. */
const cellFill = (minutes: number) =>
  minutes < 0.5
    ? 'rgba(245,245,245,0.06)'
    : `rgba(255,159,67,${(0.15 + (0.85 * Math.min(minutes, 45)) / 45).toFixed(2)})`;

/** Junk minutes per hour, one row per day, with a bracket under the heaviest stretch. */
export function JunkHeatmap({
  rows,
  boundaryHour,
  cluster,
}: {
  rows: { label: string; today: boolean; hours: number[] }[];
  boundaryHour: number;
  cluster: { startHour: number; endHour: number } | null;
}) {
  const { width, onLayout } = useWidth();
  const labelWidth = 46;
  const rowStep = 18;
  const height = rows.length * rowStep + 18;
  const step = (width - labelWidth) / 24;
  const cell = Math.max(step - 2, 1);
  const xOf = (hour: number) => labelWidth + hour * step;
  const bracketY = rows.length * rowStep + 1;
  const end = cluster
    ? cluster.endHour > cluster.startHour
      ? cluster.endHour
      : cluster.endHour + 24
    : 0;

  return (
    <View onLayout={onLayout} style={{ height }}>
      {width > 0 ? (
        <Svg width={width} height={height}>
          {rows.map((row, r) => (
            <G key={row.label}>
              <SvgText
                x={0}
                y={r * rowStep + 12}
                fill={row.today ? colors.text : colors.muted}
                {...font}>
                {row.label}
              </SvgText>
              {row.hours.map((m, h) => (
                <Rect
                  key={h}
                  x={xOf(h)}
                  y={r * rowStep}
                  width={cell}
                  height={16}
                  rx={3}
                  fill={cellFill(m)}
                />
              ))}
            </G>
          ))}
          {/* A stretch that wraps past the end of the day can't be bracketed in one piece. */}
          {cluster && end <= 24 ? (
            <>
              <Path
                d={`M${xOf(cluster.startHour)} ${bracketY}V${bracketY + 3}H${xOf(end) - 2}V${bracketY}`}
                fill="none"
                stroke={colors.offTaskSoftText}
                strokeWidth={1.2}
              />
              <SvgText
                x={(xOf(cluster.startHour) + xOf(end)) / 2}
                y={bracketY + 15}
                textAnchor="middle"
                fill={colors.offTaskSoftText}
                {...font}>
                {`${hourLabel(cluster.startHour, boundaryHour)}–${hourLabel(cluster.endHour, boundaryHour)}`}
              </SvgText>
            </>
          ) : null}
          {[0, 6, 12].map((h) => (
            <SvgText key={h} x={xOf(h)} y={height - 2} fill={colors.muted} {...font}>
              {hourLabel(h, boundaryHour)}
            </SvgText>
          ))}
        </Svg>
      ) : null}
    </View>
  );
}
