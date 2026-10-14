import type { ReactNode } from 'react';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import { digitIn } from './motion';

type RollingProps = {
  /** When this changes, the children roll in from below. */
  value: string | number;
  children: ReactNode;
  /** How far it travels; default 8. */
  distance?: number;
};

/** Wraps a number so a new value rolls up into place. The first render doesn't animate. */
export function Rolling({ value, children, distance }: RollingProps) {
  return (
    <LayoutAnimationConfig skipEntering>
      <Animated.View key={String(value)} entering={digitIn(distance)}>
        {children}
      </Animated.View>
    </LayoutAnimationConfig>
  );
}
