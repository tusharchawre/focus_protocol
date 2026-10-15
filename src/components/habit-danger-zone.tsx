import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { archiveHabit, countHabitLogs, deleteHabitPermanently } from '@/db/repos/habits';
import { useDbQuery } from '@/db/use-db-query';
import type { Habit } from '@/habits/model';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { BottomSheet, Button, colors, Text, haptic } from '@/ui';

/**
 * Bottom of Edit habit. Archive is the normal way to remove a habit (history kept, restorable);
 * Delete permanently is the one place logs are removed, behind a confirm sheet.
 */
export function HabitDangerZone({ habit }: { habit: Habit }) {
  const db = useSQLiteContext();
  const logCount = useDbQuery(`log-count:${habit.id}`, (db) => countHabitLogs(db, habit.id), [
    'logs',
  ]);
  const [confirming, setConfirming] = useState(false);
  const [deleted, setDeleted] = useState(false);

  const { run } = useSingleFlight();
  const archive = () =>
    run(async () => {
      await archiveHabit(db, habit.id);
      // Pop back to the Manage habits screen underneath (not a new copy on top, which would
      // make its Back return here). It shows an Undo toast for this id.
      router.dismissTo({
        pathname: '/manage-habits',
        params: { archived: habit.id },
      });
    });

  const remove = () =>
    run(async () => {
      await deleteHabitPermanently(db, habit.id);
      haptic.warning();
      setDeleted(true);
      setConfirming(false);
    });

  const logs = logCount ?? 0;

  return (
    <View style={styles.zone}>
      <Button label="Archive habit" variant="tonal" size="tall" onPress={archive} />
      <Text size={12} color={colors.muted} style={styles.note}>
        Hides it from Habits and Today. History and stats stay, and you can restore it from Manage
        habits.
      </Text>
      <Button
        label="Delete permanently"
        variant="ghost"
        size="tall"
        onPress={() => setConfirming(true)}
      />

      <BottomSheet
        visible={confirming}
        onClose={() => setConfirming(false)}
        // Leave only once the sheet has animated away.
        onClosed={() => {
          if (deleted) router.dismissTo('/manage-habits');
        }}>
        <Text size={17} weight={600}>
          Delete {habit.name}?
        </Text>
        <Text size={15} color={colors.muted}>
          Delete {habit.name} and its {logs} {logs === 1 ? 'log' : 'logs'}? This can&apos;t be
          undone. Archive keeps the history instead.
        </Text>
        <Button
          label="Delete permanently"
          variant="tonal"
          size="xl"
          labelColor={colors.offTask}
          onPress={remove}
        />
        <Button label="Cancel" variant="ghost" size="tall" onPress={() => setConfirming(false)} />
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  zone: {
    gap: 8,
    marginTop: 16,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  note: {
    paddingHorizontal: 4,
    textAlign: 'center',
  },
});
