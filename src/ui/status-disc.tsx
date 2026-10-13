import { StyleSheet, View } from 'react-native';

import { CheckIcon, ClockIcon } from './icons';
import { colors, radius } from './tokens';

export type DiscKind = 'kept' | 'missed' | 'unmarked' | 'later';

type StatusDiscProps = {
  kind: DiscKind;
  size?: number;
  /** White ring around it, e.g. "today" in the 7-day strip. */
  ringed?: boolean;
};

/**
 * Round status mark. Shape carries the meaning as well as colour: kept = green with a check,
 * missed = orange ring with a dash, unmarked = dashed grey ring, later = grey with a clock.
 */
export function StatusDisc({ kind, size = 36, ringed = false }: StatusDiscProps) {
  return (
    <View
      style={[
        styles.disc,
        { width: size, height: size },
        ringed && styles.ring,
        kind === 'kept' && styles.kept,
        kind === 'missed' && styles.missed,
        kind === 'unmarked' && styles.unmarked,
        kind === 'later' && styles.later,
      ]}>
      {kind === 'kept' ? (
        <CheckIcon size={size / 2} color={colors.onLight} strokeWidth={size < 30 ? 3.2 : 3} />
      ) : kind === 'missed' ? (
        <View style={[styles.dash, { width: size * 0.3 }]} />
      ) : kind === 'later' ? (
        <ClockIcon size={size / 2} color={colors.muted} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  disc: {
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kept: {
    backgroundColor: colors.good,
  },
  missed: {
    borderWidth: 2,
    borderColor: colors.offTask,
  },
  unmarked: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#555555',
  },
  later: {
    backgroundColor: colors.chip,
  },
  dash: {
    height: 2,
    borderRadius: 2,
    backgroundColor: colors.offTask,
  },
  // Outline sits outside the disc, so a ringed disc keeps its size (box-shadow ring in the HTML).
  ring: {
    outlineWidth: 1.5,
    outlineColor: colors.text,
    outlineOffset: 2,
    outlineStyle: 'solid',
  },
});
