import { View } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import { colors, fonts } from '@/ui';

import { hourLabel } from './format';
import { batchByFill, circle, roundedRect } from './paths';
import { useChartWidth } from './use-chart-width';

const font = { fontFamily: fonts.sans400, fontSize: 10 };
const HOUR = 60;
const DOT = 'rgba(245,245,245,0.42)';

export type ScatterPoint = {
  /** Minutes from waking to the first Junk. */
  afterWake: number;
  junk: number;
  today?: boolean;
  /**
   * Hollow and left out of the averages: no night found (the wake is assumed), or Unknown (a
   * would-be Slip never answered).
   */
  hollow?: boolean;
};

/**
 * Minutes from waking to the first Junk (x) against that day's Junk total (y), with the
 * earned-after-waking line dashed and the average Junk on each side of it when there's enough
 * data.
 */
export function JunkScatter({
  points,
  cutoff,
  averages,
  inset = 36,
}: {
  points: ScatterPoint[];
  /** Minutes after waking. */
  cutoff: number;
  averages: { before: number; after: number } | null;
  /** Horizontal padding around the chart, for its first-frame width. */
  inset?: number;
}) {
  const { width, onLayout } = useChartWidth(inset);
  const height = 150;
  const left = 30;
  const right = 8;
  const bottom = 128;
  const top = 6;
  const toHour = Math.max(
    4,
    Math.ceil(Math.max(...points.map((p) => p.afterWake), cutoff) / HOUR / 2) * 2,
  );
  const xOf = (m: number) =>
    left + 6 + (Math.min(m, toHour * HOUR) / (toHour * HOUR)) * (width - left - right - 6);
  const yMaxHours = Math.max(
    4,
    Math.ceil(Math.max(...points.map((p) => p.junk / HOUR), 0) / 2) * 2,
  );
  const yOf = (junkMinutes: number) =>
    bottom - (junkMinutes / HOUR / yMaxHours) * (bottom - top - 20);
  const cut = xOf(cutoff);
  const hourTicks = Array.from({ length: toHour / 2 + 1 }, (_, i) => i * 2);
  const today = points.find((p) => p.today);
  const dots = (hollow: boolean, r: number) =>
    points
      .filter((p) => !p.today && !!p.hollow === hollow)
      .map((p) => circle(xOf(p.afterWake), yOf(p.junk), r))
      .join('');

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
              {`+${h}h`}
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
          {/* All earlier days in two paths: filled dots, and hollow ones for sleepless and Unknown days. */}
          <Path d={dots(false, 4)} fill={DOT} />
          <Path d={dots(true, 3.5)} fill="none" stroke={DOT} strokeWidth={1.5} />
          {today ? (
            <>
              <Circle
                cx={xOf(today.afterWake)}
                cy={yOf(today.junk)}
                r={6}
                fill="#000"
                stroke={colors.text}
                strokeWidth={2}
                strokeDasharray={today.hollow ? '3 2' : undefined}
              />
              <SvgText
                x={xOf(today.afterWake) + (xOf(today.afterWake) > width - 60 ? -10 : 10)}
                y={yOf(today.junk) + 4}
                textAnchor={xOf(today.afterWake) > width - 60 ? 'end' : 'start'}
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

/**
 * Fill for a heatmap cell: none is a faint square, 45+ minutes is full orange. Shades step by
 * 0.05 so cells share a handful of fills (one path each).
 */
const cellFill = (minutes: number, muted = false) => {
  if (minutes < 0.5) return 'rgba(245,245,245,0.06)';
  const alpha = Math.round((0.15 + (0.85 * Math.min(minutes, 45)) / 45) * 20) / 20;
  // A sick day or a day off: still shown, in grey, and left out of the stats.
  return muted
    ? `rgba(245,245,245,${(alpha * 0.35).toFixed(2)})`
    : `rgba(255,159,67,${alpha.toFixed(2)})`;
};

/**
 * Junk minutes per hour, one row per day, with a bracket under the heaviest stretch. Muted rows
 * (sick days, days off) are grey.
 */
export function JunkHeatmap({
  rows,
  boundaryHour,
  cluster,
  inset = 36,
}: {
  rows: { label: string; today: boolean; hours: number[]; muted?: boolean }[];
  boundaryHour: number;
  cluster: { startHour: number; endHour: number } | null;
  /** Horizontal padding around the chart, for its first-frame width. */
  inset?: number;
}) {
  const { width, onLayout } = useChartWidth(inset);
  const labelWidth = 46;
  const rowStep = 18;
  const height = rows.length * rowStep + 18;
  const step = (width - labelWidth) / 24;
  const cell = Math.max(step - 2, 1);
  const xOf = (hour: number) => labelWidth + hour * step;
  const bracketY = rows.length * rowStep + 1;
  // All cells of one shade are one path (8 days × 24 hours would be 192 views otherwise).
  const batch = batchByFill();
  rows.forEach((row, r) =>
    row.hours.forEach((m, h) =>
      batch.add(cellFill(m, row.muted), roundedRect(xOf(h), r * rowStep, cell, 16, 3)),
    ),
  );
  const cellPaths = batch.paths();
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
            <SvgText
              key={row.label}
              x={0}
              y={r * rowStep + 12}
              fill={row.today ? colors.text : colors.muted}
              {...font}>
              {row.label}
            </SvgText>
          ))}
          {cellPaths.map(([fill, d]) => (
            <Path key={fill} d={d} fill={fill} />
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
