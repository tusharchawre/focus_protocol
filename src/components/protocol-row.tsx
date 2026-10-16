import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { AvoidOutcome } from '@/db/repos/logs';
import type { HabitDayState } from '@/habits/model';
import {
  CheckIcon,
  ChevronRightIcon,
  colors,
  motion,
  radius,
  Text,
  PressableScale,
  haptic,
} from '@/ui';

/** Plain config object: worklets can only capture serializable values, not the motion module. */
const SNAP_BACK = motion.springs.settle;

/** Share of the row width a swipe must pass to commit. */
const COMMIT_AT = 0.4;

type ProtocolRowProps = {
  habit: HabitDayState;
  /** Last row in the card: no divider underneath. */
  last: boolean;
  onMark: (outcome: AvoidOutcome | null) => void;
  onRepair: () => void;
  /** Unmarked and its check time is still ahead today: "tonight" or "at 13:00". */
  pendingLabel?: string | null;
  /** The fix saved by mess-up recovery for today's miss, if it was repaired. */
  repairedFix?: string | null;
};

const outcomeOf = (habit: HabitDayState): AvoidOutcome | null =>
  habit.done ? 'kept' : habit.missed ? 'missed' : null;

/**
 * One protocol (design/screens/11-protocols.html, README-protocols.md): swipe right = kept,
 * left = missed, tap cycles kept → missed → clear. A miss adds a quiet Repair line.
 */
export function ProtocolRow({
  habit,
  last,
  onMark,
  onRepair,
  pendingLabel,
  repairedFix,
}: ProtocolRowProps) {
  const outcome = outcomeOf(habit);
  const width = useSharedValue(0);
  const tx = useSharedValue(0);

  const commit = (next: AvoidOutcome) => {
    if (next === 'kept') haptic.success();
    else haptic.warning();
    onMark(next);
  };
  const cycle = () => {
    onMark(outcome === null ? 'kept' : outcome === 'kept' ? 'missed' : null);
  };

  // Horizontal only after clear intent, so vertical scrolling still works.
  const pan = Gesture.Pan()
    .activeOffsetX([-16, 16])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      tx.set(e.translationX);
    })
    .onEnd(() => {
      const w = width.get();
      if (w > 0 && Math.abs(tx.get()) > w * COMMIT_AT) {
        scheduleOnRN(commit, tx.get() > 0 ? 'kept' : 'missed');
      }
      tx.set(withSpring(0, SNAP_BACK));
    });
  const tap = Gesture.Tap().onEnd((_e, success) => {
    if (success) scheduleOnRN(cycle);
  });

  // Full-strength colour and label as soon as the row moves; the row sliding over it is what
  // makes the revealed strip grow with distance.
  const frontStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.get() }],
  }));
  const keptStyle = useAnimatedStyle(() => ({ opacity: tx.get() > 0 ? 1 : 0 }));
  const missedStyle = useAnimatedStyle(() => ({
    opacity: tx.get() < 0 ? 1 : 0,
  }));
  const keptReleaseStyle = useAnimatedStyle(() => ({
    opacity: width.get() > 0 && tx.get() > width.get() * COMMIT_AT ? 1 : 0,
  }));
  const missedReleaseStyle = useAnimatedStyle(() => ({
    opacity: width.get() > 0 && -tx.get() > width.get() * COMMIT_AT ? 1 : 0,
  }));

  const days = habit.recent.filter((d) => d.day >= habit.createdDay);
  const kept = days.filter((d) => d.value >= 1).length;

  return (
    <View style={!last && styles.divider}>
      <View
        onLayout={(e) => {
          width.set(e.nativeEvent.layout.width);
        }}>
        {/* Revealed under the row while dragging. */}
        <Animated.View style={[styles.under, styles.underKept, keptStyle]}>
          <CheckIcon color={colors.goodSoftText} strokeWidth={2.8} />
          <Text size={14} weight={600} color={colors.goodSoftText}>
            Kept
          </Text>
          <Animated.View style={keptReleaseStyle}>
            <Text size={13} color={colors.goodSoftText}>
              · release to mark
            </Text>
          </Animated.View>
        </Animated.View>
        <Animated.View style={[styles.under, styles.underMissed, missedStyle]}>
          <Animated.View style={missedReleaseStyle}>
            <Text size={13} color={colors.offTaskSoftText}>
              release to mark ·
            </Text>
          </Animated.View>
          <Text size={14} weight={600} color={colors.offTaskSoftText}>
            Missed
          </Text>
          <View style={styles.dash} />
        </Animated.View>

        <GestureDetector gesture={Gesture.Exclusive(pan, tap)}>
          <Animated.View
            style={[styles.row, outcome === 'missed' && styles.rowMissed, frontStyle]}
            accessible
            accessibilityRole="button"
            accessibilityLabel={`${habit.name}, ${outcome ?? 'not marked'} today`}
            accessibilityHint="Swipe right for kept, left for missed, or tap to cycle."
            accessibilityActions={[
              { name: 'kept', label: 'Mark kept' },
              { name: 'missed', label: 'Mark missed' },
              { name: 'clear', label: 'Clear' },
            ]}
            onAccessibilityAction={(e) => {
              const name = e.nativeEvent.actionName;
              onMark(name === 'clear' ? null : (name as AvoidOutcome));
            }}>
            <View style={styles.info}>
              <Text size={15} numberOfLines={2}>
                {habit.name}
              </Text>
              <View style={styles.history}>
                <HistoryDots habit={habit} />
                <Text size={12} color={colors.muted} style={styles.historyNote}>
                  {outcome === 'missed'
                    ? "that's okay"
                    : !outcome && pendingLabel
                      ? pendingLabel
                      : `${kept} of ${days.length}`}
                </Text>
              </View>
            </View>
            {outcome ? <OutcomeChip outcome={outcome} /> : null}
          </Animated.View>
        </GestureDetector>
      </View>

      {outcome === 'missed' ? (
        <PressableScale
          onPress={onRepair}
          accessibilityRole="link"
          accessibilityLabel={
            repairedFix ? `Repaired: ${repairedFix}` : "Repair: one small fix so it doesn't repeat"
          }
          style={[styles.repair]}>
          <View style={[styles.repairBar, repairedFix ? { backgroundColor: colors.good } : null]} />
          <Text size={13} color={colors.muted} numberOfLines={1} style={styles.flex}>
            {repairedFix ? `FIX · ${repairedFix}` : "One small fix so it doesn't repeat"}
          </Text>
          <Text size={13} weight={600} color={repairedFix ? colors.good : colors.action}>
            {repairedFix ? 'Repaired' : 'Repair'}
          </Text>
          <ChevronRightIcon
            size={14}
            color={repairedFix ? colors.good : colors.action}
            strokeWidth={2.4}
          />
        </PressableScale>
      ) : null}
    </View>
  );
}

/**
 * Last 7 days as dots: filled = kept, orange ring = missed, grey ring = not marked. Today is one
 * slightly larger mark (white ring while unmarked), not a second ring around the dot.
 */
function HistoryDots({ habit }: { habit: HabitDayState }) {
  const today = habit.recent[habit.recent.length - 1].day;
  return (
    <View style={styles.dots}>
      {habit.recent
        .filter((d) => d.day >= habit.createdDay)
        .map(({ day, value }) => (
          <View
            key={day}
            style={[
              styles.dot,
              value >= 1 ? styles.dotKept : value <= -1 ? styles.dotMissed : styles.dotOpen,
              day === today && styles.dotToday,
              day === today && value === 0 && styles.dotTodayOpen,
            ]}
          />
        ))}
    </View>
  );
}

function OutcomeChip({ outcome }: { outcome: AvoidOutcome }) {
  const kept = outcome === 'kept';
  return (
    <View style={[styles.chip, kept ? styles.chipKept : styles.chipMissed]}>
      {kept ? (
        <CheckIcon size={14} color={colors.goodSoftText} strokeWidth={2.8} />
      ) : (
        <View style={styles.chipDash} />
      )}
      <Text size={13} weight={600} color={kept ? colors.goodSoftText : colors.offTaskSoftText}>
        {kept ? 'Kept' : 'Missed'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  under: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
  },
  underKept: {
    backgroundColor: colors.goodSoftBg,
  },
  underMissed: {
    backgroundColor: colors.offTaskSoftBg,
    justifyContent: 'flex-end',
  },
  dash: {
    width: 12,
    height: 2,
    borderRadius: 2,
    backgroundColor: colors.offTask,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 72,
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: colors.card,
  },
  rowMissed: {
    minHeight: 64,
    paddingBottom: 10,
  },
  info: {
    flex: 1,
    minWidth: 0,
    gap: 7,
  },
  history: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  historyNote: {
    marginLeft: 8,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: radius.pill,
  },
  dotKept: {
    backgroundColor: colors.good,
  },
  dotMissed: {
    borderWidth: 1.5,
    borderColor: colors.offTask,
  },
  // A dashed border breaks into stray arcs at 8px, so "not marked" is a plain grey ring.
  dotOpen: {
    borderWidth: 1.5,
    borderColor: '#555555',
  },
  dotToday: {
    width: 11,
    height: 11,
  },
  dotTodayOpen: {
    borderColor: colors.text,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
  },
  chipKept: {
    backgroundColor: colors.goodSoftBg,
  },
  chipMissed: {
    paddingVertical: 6,
    backgroundColor: colors.offTaskSoftBg,
    borderWidth: 1,
    borderColor: colors.offTask,
  },
  chipDash: {
    width: 10,
    height: 2,
    borderRadius: 2,
    backgroundColor: colors.offTask,
  },
  repair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  repairBar: {
    width: 2,
    height: 22,
    borderRadius: 2,
    backgroundColor: colors.chipBorder,
  },
  flex: {
    flex: 1,
  },
});
