import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { loadDayMarks, markDay, undoDayMark } from '@/db/repos/answers';
import { useDbQuery } from '@/db/use-db-query';
import { type DayType, dayTypeOf } from '@/tracking/focus';
import type { Day } from '@/time';
import { BottomSheet, Button, colors, motion, Text, UndoToast } from '@/ui';

const TOAST_MS = 4000;

export const DAY_TYPES: { type: DayType; label: string }[] = [
  { type: 'normal', label: 'Normal' },
  { type: 'sick', label: 'Sick' },
  { type: 'leave', label: 'Leave' },
  { type: 'rest', label: 'Rest' },
];

/** "SICK DAY", "LEAVE DAY", "REST DAY"; null for a normal day. */
export const dayTypeLabel = (type: DayType) =>
  type === 'normal' ? null : `${type.toUpperCase()} DAY`;

/** The day's type (normal until marked). */
export function useDayType(day: Day): DayType {
  const marks = useDbQuery(`day-marks:${day}`, (db) => loadDayMarks(db, day, day), ['answers']);
  return marks ? dayTypeOf(marks, day) : 'normal';
}

/**
 * Marks the day sick, leave, rest or normal from a sheet, with an Undo toast. Render `sheet`
 * anywhere and `toast` at the screen's root.
 */
export function useDayTypeMenu(day: Day, current: DayType) {
  const db = useSQLiteContext();
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState<{ id: number; type: DayType } | null>(null);
  const pending = useRef<DayType | null>(null);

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

  const sheet = (
    <BottomSheet
      visible={open}
      onClose={() => setOpen(false)}
      onClosed={() => {
        const type = pending.current;
        pending.current = null;
        if (type) mark(type);
      }}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        DAY TYPE
      </Text>
      <View style={styles.options}>
        {DAY_TYPES.map(({ type, label }) => (
          <Button
            key={type}
            label={label}
            size="lg"
            variant={type === current ? 'good' : 'tonal'}
            onPress={() => {
              pending.current = type;
              setOpen(false);
            }}
          />
        ))}
      </View>
      <Text size={13} color={colors.muted}>
        Sick, leave, rest: no verdict · no debt · streaks skip · quotas paused
      </Text>
    </BottomSheet>
  );

  const toast = last ? (
    <Animated.View entering={motion.toastIn} exiting={motion.toastOut}>
      <UndoToast
        key={last.id}
        durationMs={TOAST_MS}
        onDismiss={() => setLast(null)}
        message={`Marked ${DAY_TYPES.find((d) => d.type === last.type)!.label.toLowerCase()} day`}
        onUndo={() => {
          undoDayMark(db, last.id);
          setLast(null);
        }}
      />
    </Animated.View>
  ) : null;

  return { open: () => setOpen(true), mark, sheet, toast };
}

const styles = StyleSheet.create({
  caps: {
    letterSpacing: 1.2,
  },
  options: {
    gap: 10,
  },
});
