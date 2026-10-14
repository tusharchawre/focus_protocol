import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { useTracking } from '@/tracking/provider';
import { Button, Card, colors, Label, Text } from '@/ui';

/** Shown on Today until usage access is granted. Re-checked whenever the app comes back. */
export function PermissionCard() {
  const { grant } = useTracking();
  const [asking, setAsking] = useState(false);
  return (
    <Card style={styles.card}>
      <Label>First chill</Label>
      <Text serif size={28} style={styles.title}>
        See your real day
      </Text>
      <Text size={14} color={colors.muted}>
        Focus Protocol reads app usage and when the phone turns on and off, to show First chill,
        your day timeline and chill credit. All of it stays on this phone.
      </Text>
      <Button
        label={asking ? 'Opening…' : 'Grant access'}
        size="tall"
        disabled={asking}
        onPress={async () => {
          setAsking(true);
          try {
            await grant();
          } finally {
            setAsking(false);
          }
        }}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 10,
  },
  title: {
    lineHeight: 32,
  },
});
