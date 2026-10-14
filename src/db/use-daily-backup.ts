import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';

import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';

import { runDailyBackup } from './backup';

/** Makes today's automatic backup on launch and when the day rolls over. */
export function useDailyBackup() {
  const db = useSQLiteContext();
  const today = useToday();
  const { dailyBackupsToKeep } = useSettings();

  useEffect(() => {
    runDailyBackup(db, today, dailyBackupsToKeep).catch((error: unknown) =>
      console.warn('Daily backup failed', error),
    );
  }, [db, today, dailyBackupsToKeep]);
}
