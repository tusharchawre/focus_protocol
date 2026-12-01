// The Mac window snaps to two shapes (mac/app/main.swift): tall 9:16 or wide 16:9. Screens keep
// a readable column in both: phone width when tall, a little wider beside the sidebar when wide.
import { useWindowDimensions } from 'react-native';

export type WindowShape = 'portrait' | 'landscape';

/** The widest a screen's content gets, per shape. */
export const COLUMN: Record<WindowShape, number> = { portrait: 560, landscape: 720 };

export function useWindowShape(): WindowShape {
  const { width, height } = useWindowDimensions();
  return width > height ? 'landscape' : 'portrait';
}
