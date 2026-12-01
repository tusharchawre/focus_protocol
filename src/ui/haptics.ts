import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * Haptics are for moments that matter, not every tap: select = landing on a new option,
 * commit = a hold or drag taking effect,
 * success = finishing something (a routine, a quota, a session), warning = a miss or a delete.
 */
// The Mac app (web) has no haptics: every call is a no-op there.
const web = Platform.OS === 'web';
const none = async () => {};

export const haptic = {
  /** A tick: a picker or carousel landing on a new option. */
  select: web ? none : () => Haptics.selectionAsync(),
  commit: web ? none : () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  success: web ? none : () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: web ? none : () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
};
