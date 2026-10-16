// Periodic background sync on Android, so a week away from the app doesn't lose events
// (Android keeps only about 7 days of usage history). Defined at module load, as the task
// manager requires; registered from the tracking provider once the real source is in use.
import * as BackgroundTask from 'expo-background-task';
import { openDatabaseAsync } from 'expo-sqlite';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';

import { BUSY_TIMEOUT_MS, DATABASE_NAME } from '@/db/migrate';
import { getSettings } from '@/db/repos/settings';

import { androidSource } from './android';
import { readMockMode } from './mode';
import { loadTrackingDays } from './load';
import { syncTracking } from './sync';
import { pushWatcher, saveNudgeNotJunk, todayFor, watcherConfig, watcherDay } from './watcher';

const TASK = 'focus-protocol-tracking-sync';
/** Minutes between runs; Android treats it as a minimum and batches it with other work. */
const EVERY_MINUTES = 180;

const source = androidSource();

if (source) {
  TaskManager.defineTask(TASK, async () => {
    // A mock scenario is on: the real data isn't the database in use, so leave it alone.
    if (readMockMode()) return BackgroundTask.BackgroundTaskResult.Success;
    // The app is open: it syncs on its own, so don't open a second connection beside it.
    if (AppState.currentState === 'active') return BackgroundTask.BackgroundTaskResult.Success;
    // A connection of its own: without useNewConnection, expo-sqlite hands back the app's open
    // one (same name) when the app is alive in the background, and closing it below would
    // close the app's database under it ("Access to closed resource" on the next sync).
    const db = await openDatabaseAsync(DATABASE_NAME, { useNewConnection: true });
    try {
      await db.execAsync(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
      await saveNudgeNotJunk(db);
      const settings = await getSettings(db);
      await syncTracking(db, source, settings);
      // Keep the First-Junk watcher's view of today current (waking, focus) while the app is
      // closed, so its nudge judges like the app would.
      const now = Date.now();
      const [today] = await loadTrackingDays(db, source, settings, [todayFor(settings, now)], now);
      if (today) {
        pushWatcher(
          watcherConfig(settings, today.rules, today.browsers ?? new Set()),
          watcherDay(today, settings),
        );
      }
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch (error) {
      console.warn('Background tracking sync failed', error);
      return BackgroundTask.BackgroundTaskResult.Failed;
    } finally {
      await db.closeAsync();
    }
  });
}

/** Registers the periodic sync once (Android build with the module only). */
export async function registerBackgroundSync() {
  if (!source) return;
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
    if (await TaskManager.isTaskRegisteredAsync(TASK)) return;
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: EVERY_MINUTES });
  } catch (error) {
    console.warn('Background sync registration failed', error);
  }
}
