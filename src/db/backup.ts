import { Directory, File, Paths } from 'expo-file-system';
import { backupDatabaseAsync, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import * as Sharing from 'expo-sharing';

import type { Day } from '@/time';

import { notifyDbChanged } from './events';
import { checkBackup } from './backup-check';
import { BUSY_TIMEOUT_MS, migrate } from './migrate';

export { InvalidBackupError } from './backup-check';

const DAILY_PREFIX = 'daily-';
const PRE_RESTORE_PREFIX = 'pre-restore-';

/** SQLite wants a plain filesystem path, not a file:// URI. */
function toPath(uri: string) {
  return decodeURI(uri.replace(/^file:\/\//, ''));
}

function backupsDir() {
  const dir = new Directory(Paths.document, 'backups');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/**
 * Consistent copy of the open database (works while it's in use, WAL included). VACUUM can't
 * run inside a transaction, and the app's connection may be in one (a sync writing events), so
 * the copy is made through a connection of its own, opened and closed around it.
 */
export async function snapshot(db: SQLiteDatabase, file: File) {
  if (file.exists) file.delete();
  const path = db.databasePath;
  const slash = path.lastIndexOf('/');
  const own = await openDatabaseAsync(
    path.slice(slash + 1),
    { useNewConnection: true },
    path.slice(0, slash),
  );
  try {
    await own.execAsync(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
    await own.execAsync(`VACUUM INTO '${toPath(file.uri).replace(/'/g, "''")}'`);
  } finally {
    await own.closeAsync();
  }
}

function filesStartingWith(dir: Directory, prefix: string) {
  return dir
    .list()
    .filter((entry): entry is File => entry instanceof File && entry.name.startsWith(prefix))
    .sort((a, b) => b.name.localeCompare(a.name));
}

/** Snapshot to a temporary file and open the share sheet (Files, AirDrop, Drive…). */
export async function exportBackup(db: SQLiteDatabase, day: Day) {
  const file = new File(Paths.cache, `focus-protocol-${day}.db`);
  await snapshot(db, file);
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/vnd.sqlite3',
    UTI: 'public.database',
    dialogTitle: 'Export backup',
  });
}

/** The daily backup in progress, so a second call (a re-mount) waits for it instead of racing. */
let dailyRun: Promise<void> | null = null;

/** One automatic copy per logical day in Documents/backups, keeping the newest `keep`. */
export function runDailyBackup(db: SQLiteDatabase, day: Day, keep: number) {
  dailyRun ??= makeDailyBackup(db, day, keep).finally(() => {
    dailyRun = null;
  });
  return dailyRun;
}

async function makeDailyBackup(db: SQLiteDatabase, day: Day, keep: number) {
  const dir = backupsDir();
  const file = new File(dir, `${DAILY_PREFIX}${day}.db`);
  if (!file.exists) await snapshot(db, file);
  for (const old of filesStartingWith(dir, DAILY_PREFIX).slice(keep)) old.delete();
}

export type BackupInfo = { day: Day; size: number | null };

/** Automatic daily backups, newest first. */
export function listDailyBackups(): BackupInfo[] {
  return filesStartingWith(backupsDir(), DAILY_PREFIX).map((file) => ({
    day: file.name.slice(DAILY_PREFIX.length, -'.db'.length),
    size: file.size,
  }));
}

/**
 * Replaces all data with the backup at `uri`. The file is checked first, the current data is
 * saved to Documents/backups/pre-restore-*.db, then the backup is copied into the open
 * database and migrated to the current schema.
 */
export async function restoreFromFile(db: SQLiteDatabase, uri: string) {
  const workDir = new Directory(Paths.cache, 'restore');
  if (workDir.exists) workDir.delete();
  workDir.create({ intermediates: true });
  new File(uri).copy(new File(workDir, 'restore.db'));

  const restored = await openDatabaseAsync(
    'restore.db',
    { useNewConnection: true },
    toPath(workDir.uri),
  );
  try {
    await checkBackup(restored);
    const dir = backupsDir();
    for (const old of filesStartingWith(dir, PRE_RESTORE_PREFIX)) old.delete();
    await snapshot(db, new File(dir, `${PRE_RESTORE_PREFIX}${Date.now()}.db`));
    await backupDatabaseAsync({ sourceDatabase: restored, destDatabase: db });
  } finally {
    await restored.closeAsync();
    workDir.delete();
  }
  await migrate(db);
  notifyDbChanged();
}
