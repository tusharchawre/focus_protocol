import { useDbQuery } from '@/db/use-db-query';
import { useNow } from '@/hooks/use-now';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import type { Day } from '@/time';

import {
  chillCredit,
  type ChillCredit,
  dayWindow,
  firstChill,
  type FirstChill,
  type OffWindow,
  overnightOff,
  retroPromptAt,
  type Segment,
  timeline,
} from './derive';
import { loadTrackingDay } from './load';
import { useTracking } from './provider';

export type TrackingDay =
  | { status: 'loading' }
  /** No tracking on this phone yet (real data before the Android module). */
  | { status: 'unavailable' }
  | { status: 'permission' }
  | {
      status: 'ready';
      chill: FirstChill;
      segments: Segment[];
      credit: ChillCredit;
      night: OffWindow | null;
      /** "Phone was off until …. Worked before this?" — when the phone came on, or null. */
      retroAt: number | null;
    };

/** Today's tracking, derived on every render from stored events (nothing derived is stored). */
export function useTrackingDay(day: Day): TrackingDay {
  const settings = useSettings();
  const { source, permitted } = useTracking();
  const now = useNow();
  const loaded = useDbQuery(`tracking:${source.device}:${day}`, (db) =>
    loadTrackingDay(db, source, settings, day, Date.now()),
  );

  if (!source.available) return { status: 'unavailable' };
  if (permitted === false) return { status: 'permission' };
  if (!loaded) return { status: 'loading' };

  const input = { ...loaded, now: Math.max(now, loaded.now) };
  const config = dayConfig(settings);
  const night = overnightOff(input.events, day, config, settings.overnightMinMinutes);
  const chill = firstChill(input, settings);
  const retroAt = retroPromptAt({
    night,
    focus: input.focus,
    chill,
    dismissed: settings.retroPromptDismissedDay === day,
    dayStart: dayWindow(day, config).start,
    now: input.now,
  });

  return {
    status: 'ready',
    chill,
    segments: timeline(input, settings.overnightMinMinutes),
    credit: chillCredit(input, {
      perFocusHour: settings.chillCreditPerFocusHour,
      freeBlock: settings.freeBlock,
    }),
    night,
    retroAt,
  };
}
