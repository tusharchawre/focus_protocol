import { useState } from 'react';
import { type LayoutChangeEvent, useWindowDimensions } from 'react-native';

/** Measured widths per inset, so a chart drawn before knows its width on the first frame. */
const measured = new Map<number, number>();

/**
 * A chart's width from its first frame: the last measured width for this inset, or the
 * window width minus `inset` (the horizontal padding around it). Layout corrects it if off.
 */
export function useChartWidth(inset: number) {
  const window = useWindowDimensions().width;
  const [width, setWidth] = useState(() => measured.get(inset) ?? window - inset);
  return {
    width,
    onLayout: (e: LayoutChangeEvent) => {
      const next = Math.round(e.nativeEvent.layout.width);
      measured.set(inset, next);
      if (next !== width) setWidth(next);
    },
  };
}
