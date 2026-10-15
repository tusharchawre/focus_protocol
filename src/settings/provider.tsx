import { createContext, type ReactNode, use, useState } from 'react';

import { getSettings } from '@/db/repos/settings';
import { useDbQuery } from '@/db/use-db-query';

import { sameSettings, type Settings } from './model';

const SettingsContext = createContext<Settings | null>(null);

/**
 * Loads settings from the DB (and reloads when they change). Children render once they're in.
 * The same object is handed on until a setting the screens use really changes (a sync writing
 * its bookkeeping doesn't count), so everything keyed on it stays cached.
 */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const loaded = useDbQuery('settings', getSettings, ['settings']);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [seen, setSeen] = useState<Settings | undefined>(undefined);
  if (loaded !== seen) {
    setSeen(loaded);
    if (loaded && (!settings || !sameSettings(settings, loaded))) setSettings(loaded);
  }
  if (!settings) return null;
  return <SettingsContext value={settings}>{children}</SettingsContext>;
}

export function useSettings(): Settings {
  const settings = use(SettingsContext);
  if (!settings) throw new Error('useSettings must be used inside <SettingsProvider>');
  return settings;
}
