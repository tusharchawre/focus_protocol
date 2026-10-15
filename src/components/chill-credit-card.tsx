import { StyleSheet } from 'react-native';

import type { DayReport } from '@/tracking/use-day-report';
import { BigNumber, Card, colors, Label, Rolling, Text } from '@/ui';

/** +15m per focus hour, minus Junk outside the Free block. Orange when it goes negative. */
export function ChillCreditCard({ report: tracking }: { report: DayReport }) {
  if (tracking.status !== 'ready') {
    return (
      <Card style={styles.card}>
        <Label>Chill credit</Label>
        <BigNumber value="–" color={colors.muted} />
        <Text size={12} color={colors.muted}>
          {tracking.status === 'permission'
            ? 'needs usage access'
            : tracking.status === 'unavailable'
              ? 'needs phone tracking'
              : ' '}
        </Text>
      </Card>
    );
  }
  const { balance, earned, spent } = tracking.credit;
  const sign = balance > 0 ? '+' : balance < 0 ? '−' : '';
  return (
    <Card style={styles.card}>
      <Label>Chill credit</Label>
      <Rolling value={balance} distance={10}>
        <BigNumber
          value={`${sign}${Math.abs(balance)}`}
          unit="m"
          color={balance < 0 ? colors.offTask : balance === 0 ? colors.muted : undefined}
        />
      </Rolling>
      <Text size={12} color={colors.muted} tabular>
        {earned === 0 && spent === 0 ? '+15m per focus hour' : `earned ${earned} · spent ${spent}`}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    paddingVertical: 16,
    paddingHorizontal: 16,
    gap: 6,
  },
});
