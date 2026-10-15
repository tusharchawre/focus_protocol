import * as Haptics from 'expo-haptics';

/**
 * Haptics are for moments that matter, not every tap: select = landing on a new option,
 * commit = a hold or drag taking effect,
 * success = finishing something (a routine, a quota, a session), warning = a miss or a delete.
 */
export const haptic = {
  /** A tick: a picker or carousel landing on a new option. */
  select: () => Haptics.selectionAsync(),
  commit: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
};
