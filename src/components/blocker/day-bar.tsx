import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';

import { type BlockWindow, windowSegments } from '@/blocker/model';
import { minuteOfDay } from '@/time';
import { colors, fonts } from '@/ui';

const HEIGHT = 46;
const TRACK_Y = 8;
const TRACK_H = 14;
const LABEL_Y = 42;

/**
 * The day from its start (04:00) to the next: the open window in orange (when the sites
 * open), blocked time dark, and a line at now.
 */
export function DayBar({
  window,
  now,
  timeZone,
  boundaryHour,
}: {
  window: BlockWindow | null;
  now: number;
  timeZone: string;
  boundaryHour: number;
}) {
  const [width, setWidth] = useState(0);
  const x = (minutes: number) => (minutes / 1440) * width;
  const nowX = x((((minuteOfDay(now, timeZone) - boundaryHour * 60) % 1440) + 1440) % 1440);
  const ticks = [0, 6, 12, 18, 24].map((h) => ({
    x: x(h * 60),
    label: `${String((boundaryHour + h) % 24).padStart(2, '0')}:00`,
  }));

  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{ height: HEIGHT }}
      accessible
      accessibilityLabel={
        window ? `Sites open ${window.start} to ${window.end}` : 'Sites never open'
      }>
      {width > 0 ? (
        <Svg width={width} height={HEIGHT}>
          <Rect
            x={0.5}
            y={TRACK_Y}
            width={width - 1}
            height={TRACK_H}
            rx={TRACK_H / 2}
            fill={colors.chip}
            stroke={colors.chipBorder}
            strokeWidth={1}
          />
          {windowSegments(window, boundaryHour).map(([from, to]) => (
            <Rect
              key={from}
              x={x(from)}
              y={TRACK_Y}
              width={Math.max(x(to) - x(from), 3)}
              height={TRACK_H}
              rx={Math.min(TRACK_H / 2, (x(to) - x(from)) / 2)}
              fill={colors.offTask}
            />
          ))}
          <Line
            x1={nowX}
            x2={nowX}
            y1={TRACK_Y - 5}
            y2={TRACK_Y + TRACK_H + 5}
            stroke={colors.text}
            strokeWidth={2}
            strokeLinecap="round"
          />
          {ticks.map((t, i) => (
            <SvgText
              key={i}
              x={t.x}
              y={LABEL_Y}
              fill={colors.muted}
              fontFamily={fonts.sans400}
              fontSize={10}
              textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}>
              {t.label}
            </SvgText>
          ))}
        </Svg>
      ) : null}
    </View>
  );
}
