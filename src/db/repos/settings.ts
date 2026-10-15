import type { SQLiteDatabase } from 'expo-sqlite';

import { defaultSettings, type SettingKey, type Settings } from '@/settings/model';

import { notifyDbChanged } from '../events';

/** Inserts any missing keys with their defaults (one statement); existing values are left alone. */
export async function ensureDefaultSettings(db: SQLiteDatabase) {
  const entries = Object.entries(defaultSettings());
  await db.runAsync(
    `INSERT OR IGNORE INTO settings (key, value) VALUES ${entries.map(() => '(?, ?)').join(', ')}`,
    ...entries.flatMap(([key, value]) => [key, JSON.stringify(value)]),
  );
}

export async function getSettings(db: SQLiteDatabase): Promise<Settings> {
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    'SELECT key, value FROM settings',
  );
  const settings: Record<string, unknown> = defaultSettings();
  for (const { key, value } of rows) {
    if (key in settings) settings[key] = JSON.parse(value);
  }
  return settings as Settings;
}

export async function setSetting<K extends SettingKey>(
  db: SQLiteDatabase,
  key: K,
  value: Settings[K],
) {
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    key,
    JSON.stringify(value),
  );
  notifyDbChanged('settings');
}
