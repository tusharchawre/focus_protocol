import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import Animated from 'react-native-reanimated';

import { loadDayMarks, markDay, undoDayMark } from '@/db/repos/answers';
import { useDbQuery } from '@/db/use-db-query';
import { type DayType, dayTypeOf } from '@/tracking/focus';
import type { Day } from '@/time';
import { motion, UndoToast } from '@/ui';

const TOAST_MS = 4000;

/** In carousel order: the judged day first. */
export const DAY_TYPES: { type: DayType; name: string }[] = [
  { type: 'normal', name: 'Judged day' },
  { type: 'sick', name: 'Sick day' },
  { type: 'off', name: 'Day off' },
];

/** "Sick day", "Day off"; "Judged day" for a normal day. */
export const dayTypeName = (type: DayType) => DAY_TYPES.find((d) => d.type === type)!.name;

/** "SICK DAY", "DAY OFF"; null for a normal day. */
export const dayTypeLabel = (type: DayType) =>
  type === 'normal' ? null : dayTypeName(type).toUpperCase();

/** The day's type (normal until marked). */
export function useDayType(day: Day): DayType {
  const marks = useDbQuery(`day-marks:${day}`, (db) => loadDayMarks(db, day, day), ['answers']);
  return marks ? dayTypeOf(marks, day) : 'normal';
}

/**
 * Marks the day with an Undo toast (the day-off suggestion on Today). Render `toast` at the
 * screen's root. The Activity sheet's day carousel marks days itself: swiping back is its undo.
 */
export function useMarkDay(day: Day, current: DayType) {
  const db = useSQLiteContext();
  const [last, setLast] = useState<{ id: number; type: DayType } | null>(null);

  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => setLast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [last]);

  const mark = async (type: DayType) => {
    if (type === current) return;
    const id = await markDay(db, day, type);
    setLast({ id, type });
  };

  const toast = last ? (
    <Animated.View entering={motion.toastIn} exiting={motion.toastOut}>
      <UndoToast
        key={last.id}
        durationMs={TOAST_MS}
        onDismiss={() => setLast(null)}
        message={
          last.type === 'normal'
            ? 'Back to a judged day'
            : `Marked ${dayTypeName(last.type).toLowerCase()}`
        }
        onUndo={() => {
          undoDayMark(db, last.id);
          setLast(null);
        }}
      />
    </Animated.View>
  ) : null;

  return { mark, toast };
}
