import { StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';

import { loadUnrepairedMisses } from '@/db/repos/journal';
import { useDbQuery } from '@/db/use-db-query';
import { push } from '@/navigation';
import { addDays, type Day } from '@/time';
import { Card, Chip, colors, motion, Text } from '@/ui';

/**
 * Today, the day after a missed protocol: "MISSED · No Junk until work · Repair", one row per
 * protocol, until its recovery is saved. Nothing for a protocol the day paused
 * (a sick day; a day off for the work one).
 */
export function MissedProtocols({ day }: { day: Day }) {
  const yesterday = addDays(day, -1);
  const misses = useDbQuery(
    `unrepaired:${yesterday}`,
    (db) => loadUnrepairedMisses(db, yesterday),
    ['logs', 'journal', 'habits', 'answers'],
  );
  if (!misses || misses.length === 0) return null;
  return misses.map((miss) => (
    <Animated.View key={miss.habitId} entering={motion.enterItem(1)} exiting={motion.fadeOut}>
      <Card style={styles.row}>
        <Text size={12} color={colors.offTask} weight={600} numberOfLines={1} style={styles.label}>
          {`MISSED · ${miss.name}`}
        </Text>
        <Chip
          label="Repair"
          variant="action"
          onPress={() =>
            push({ pathname: '/recovery', params: { habitId: miss.habitId, day: yesterday } })
          }
        />
      </Card>
    </Animated.View>
  ));
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  label: {
    flex: 1,
    letterSpacing: 1.2,
  },
});
