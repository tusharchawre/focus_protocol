import { useEffect } from 'react';

import { useSettings } from '@/settings/provider';
import { useTracking } from '@/tracking/provider';
import { useDayReport } from '@/tracking/use-day-report';
import {
  askForNotificationsOnce,
  pushWatcher,
  watcherConfig,
  watcherDay,
} from '@/tracking/watcher';

/**
 * Keeps the native First-Junk watcher current while the app is open: rules (tags, browsers,
 * settings) and today's state (waking, focus, day type, decided). Renders nothing. Real phone
 * tracking only: never the mock.
 */
export function WatcherBridge() {
  const { source, permitted } = useTracking();
  const settings = useSettings();
  const report = useDayReport();
  const phone = source.device === 'phone' && permitted === true;

  useEffect(() => {
    if (phone && settings.phoneOnCheckEnabled) askForNotificationsOnce();
  }, [phone, settings.phoneOnCheckEnabled]);

  useEffect(() => {
    if (!phone || report.status !== 'ready') return;
    const { today } = report;
    pushWatcher(
      watcherConfig(settings, today.rules, today.browsers ?? new Set()),
      watcherDay(today, settings),
    );
  }, [phone, report, settings]);

  return null;
}
