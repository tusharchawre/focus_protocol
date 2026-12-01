import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';
import { whenIdle } from '@/hooks/when-idle';

import { runDailyBackup } from './backup';

/** How long after launch settles the daily backup waits. */
const BACKUP_DELAY_MS = 3000;

/** Makes today's automatic backup soon after launch and when the day rolls over. */
export function useDailyBackup() {
  const db = useSQLiteContext();
  const today = useToday();
  const { dailyBackupsToKeep } = useSettings();

  // After launch has settled, when the JS thread is idle: copying the database mustn't compete
  // with the first screens.
  useEffect(() => {
    // The Mac app (web) keeps its database in the Mac's local server; no file copies from here.
    if (Platform.OS === 'web') return;
    let idle: number | undefined;
    const timer = setTimeout(() => {
      idle = whenIdle(() => {
        runDailyBackup(db, today, dailyBackupsToKeep).catch((error: unknown) =>
          console.warn('Daily backup failed', error),
        );
      });
    }, BACKUP_DELAY_MS);
    return () => {
      clearTimeout(timer);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [db, today, dailyBackupsToKeep]);
}
