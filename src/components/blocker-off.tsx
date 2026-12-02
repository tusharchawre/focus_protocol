// Today on the phone: a strip when the blocker has run before but its VPN is off now (switched off
// in Settings, or another VPN took over). Tapping it opens Blocking to turn it back on.
import { useEffect, useState } from 'react';
import { AppState, StyleSheet } from 'react-native';

import { UsageTracker } from '../../modules/usage-tracker';
import { push } from '@/navigation';
import { PressableScale, radius, Text } from '@/ui';

const EVERY_MS = 30_000;

export function BlockerOffStrip() {
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (!UsageTracker) return;
    const check = () => {
      const b = UsageTracker?.getBlocker();
      setOff(!!b && b.armedAt > 0 && !b.enabled);
    };
    const first = setTimeout(check, 0);
    const timer = setInterval(check, EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      sub.remove();
    };
  }, []);
  if (!off) return null;
  return (
    <PressableScale
      onPress={() => push('/blocking')}
      accessibilityRole="button"
      style={styles.strip}>
      <Text size={14} color="#FFB86B">
        Blocker is off · tap to turn it back on
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  strip: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: radius.control,
    backgroundColor: '#2A1A08',
  },
});
