import { createContext, type ReactNode, use } from 'react';

import { getSettings } from '@/db/repos/settings';
import { useDbQuery } from '@/db/use-db-query';

import type { Settings } from './model';

const SettingsContext = createContext<Settings | null>(null);

/** Loads settings from the DB (and reloads on change). Children render once they're in. */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const settings = useDbQuery('settings', getSettings);
  if (!settings) return null;
  return <SettingsContext value={settings}>{children}</SettingsContext>;
}

export function useSettings(): Settings {
  const settings = use(SettingsContext);
  if (!settings) throw new Error('useSettings must be used inside <SettingsProvider>');
  return settings;
}
