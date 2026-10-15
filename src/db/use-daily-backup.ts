import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';
import { InteractionManager } from 'react-native';

import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';

import { runDailyBackup } from './backup';

/** How long after launch settles the daily backup waits. */
const BACKUP_DELAY_MS = 3000;

/** Makes today's automatic backup soon after launch and when the day rolls over. */
export function useDailyBackup() {
  const db = useSQLiteContext();
  const today = useToday();
  const { dailyBackupsToKeep } = useSettings();

  // After launch has settled: copying the database mustn't compete with the first screens.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const task = InteractionManager.runAfterInteractions(() => {
      timer = setTimeout(() => {
        runDailyBackup(db, today, dailyBackupsToKeep).catch((error: unknown) =>
          console.warn('Daily backup failed', error),
        );
      }, BACKUP_DELAY_MS);
    });
    return () => {
      task.cancel();
      clearTimeout(timer);
    };
  }, [db, today, dailyBackupsToKeep]);
}
