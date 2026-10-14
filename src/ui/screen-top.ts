import { Platform } from 'react-native';

/**
 * Top padding for a pushed, header-less screen (Live session, Add habit, …). On iOS the stack
 * already lays the screen out below the status bar; Android draws edge to edge, so add the
 * status bar inset there.
 */
export function screenTop(insetTop: number, padding: number) {
  return Platform.OS === 'android' ? insetTop + padding : padding;
}
