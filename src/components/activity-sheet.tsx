import { StyleSheet, View } from 'react-native';

import type { Habit, HabitDayState } from '@/habits/model';
import { targetOf } from '@/habits/progress';
import { BottomSheet, CheckIcon, colors, PressableScale, Text } from '@/ui';

type ActivitySheetProps = {
  visible: boolean;
  activities: Habit[];
  currentId: number;
  /** Today's state per habit, for "3/45m today". */
  today: HabitDayState[] | undefined;
  onPick: (habitId: number) => void;
  onClose: () => void;
};

/** Switch the live session's activity: every timed habit with today's progress. */
export function ActivitySheet({
  visible,
  activities,
  currentId,
  today,
  onPick,
  onClose,
}: ActivitySheetProps) {
  return (
    <BottomSheet visible={visible} onClose={onClose} gap={6}>
      <Text size={17} weight={600} style={styles.title}>
        Switch activity
      </Text>
      {activities.map((habit) => {
        const current = habit.id === currentId;
        const logged = today?.find((h) => h.id === habit.id)?.value ?? 0;
        const target = targetOf(habit);
        return (
          <PressableScale
            key={habit.id}
            onPress={() => onPick(habit.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected: current }}
            style={[styles.row, current && styles.rowCurrent]}>
            <View style={styles.text}>
              <Text size={16} weight={current ? 600 : 400}>
                {habit.name}
              </Text>
              <Text size={13} color={logged >= target ? colors.good : colors.muted}>
                {logged >= target ? 'quota met today' : `${logged}/${target}m today`}
                {habit.pillar ? ` · ${habit.pillar}` : ''}
              </Text>
            </View>
            {current ? <CheckIcon color={colors.text} /> : null}
          </PressableScale>
        );
      })}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  title: {
    marginBottom: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingHorizontal: 14,
    borderRadius: 16,
  },
  rowCurrent: {
    backgroundColor: colors.chip,
  },
  text: {
    flex: 1,
    gap: 2,
  },
});
