// Mock tracking runs on a throwaway copy of the database, so playing a scenario (its events,
// auto-marks, anything tapped meanwhile) never touches real habits and logs. The mode lives
// in a small file, not the database, because it decides which database to open.

import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { defaultDatabaseDirectory, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { snapshot } from '@/db/backup';
import { DATABASE_NAME } from '@/db/migrate';

export type MockScenario = 'good' | 'slip' | 'sick' | 'heavyJunk' | 'noData' | 'noPermission';

/** Mock tracking is on: which day it plays and which scratch database the app is using. */
export type MockMode = { scenario: MockScenario; database: string };

const MOCK_PREFIX = 'mock-';

const modeFile = () => new File(Paths.document, 'mock-tracking.json');

function databaseDir() {
  const dir: string = defaultDatabaseDirectory;
  return new Directory(dir.startsWith('file://') ? dir : `file://${encodeURI(dir)}`);
}

/** The current mock mode, or null for real data. Dev builds only. */
export function readMockMode(): MockMode | null {
  if (!__DEV__) return null;
  try {
    const file = modeFile();
    return file.exists ? (JSON.parse(file.textSync()) as MockMode) : null;
  } catch {
    return null;
  }
}

/**
 * Starts (or restarts) mock tracking with a fresh copy of the real database, so each scenario
 * begins from your real habits with nothing left over from the last one.
 */
export async function startMockMode(
  scenario: MockScenario,
  current: SQLiteDatabase,
  currentMode: MockMode | null,
): Promise<MockMode> {
  const database = `${MOCK_PREFIX}${Date.now()}.db`;
  const target = new File(databaseDir(), database);
  if (currentMode === null) {
    await snapshot(current, target);
  } else {
    const real = await openDatabaseAsync(DATABASE_NAME, { useNewConnection: true });
    try {
      await snapshot(real, target);
    } finally {
      await real.closeAsync();
    }
  }
  const mode = { scenario, database };
  modeFile().write(JSON.stringify(mode));
  return mode;
}

/** Back to real data. The scratch copy is deleted by the next cleanup. */
export function stopMockMode() {
  const file = modeFile();
  if (file.exists) file.delete();
}

/** Deletes scratch databases other than the one in use. */
export function cleanupMockDatabases(keep: string | null) {
  if (Platform.OS === 'web') return; // the Mac's databases live in its local server
  try {
    for (const entry of databaseDir().list()) {
      if (!(entry instanceof File) || !entry.name.startsWith(MOCK_PREFIX)) continue;
      if (keep && entry.name.startsWith(keep)) continue;
      entry.delete();
    }
  } catch (error) {
    console.warn('Mock database cleanup failed', error);
  }
}
