// Every user-tunable value lives here, stored in the `settings` table. Pure TS.

import { type DayConfig, deviceTimeZone, type WeekStartsOn } from '../time';

/** Local time of day, 'HH:MM' (24h). */
export type TimeOfDay = string;

export type TimeRange = { start: TimeOfDay; end: TimeOfDay };

export type Settings = {
  /** Local hour a new day starts. The day runs wake → this hour. */
  dayBoundaryHour: number;
  /** IANA timezone used for all day math. */
  timeZone: string;
  wakeTarget: TimeOfDay;
  /** The wake-up routine stays open on Habits for this many hours after wakeTarget. */
  wakeRoutineOpenHours: number;
  /** The night routine opens on Habits this many minutes before bedtimeProtocol. */
  nightRoutineLeadMinutes: number;
  /** A focus session counts as a focus block from this many minutes… */
  focusBlockMinMinutes: number;
  /** …and at least this % on task. */
  focusBlockOnTaskPct: number;
  /** Minutes of entertainment credit earned per focus hour. */
  chillCreditPerFocusHour: number;
  freeBlock: TimeRange;
  /** Phone off by this time. */
  bedtimeProtocol: TimeOfDay;
  vessifyCap: TimeRange;
  weekStartsOn: WeekStartsOn;
  /** Automatic daily backups kept in the app's documents folder. */
  dailyBackupsToKeep: number;
};

export type SettingKey = keyof Settings;

/** Defaults written on first run. timeZone comes from the device at that moment. */
export function defaultSettings(): Settings {
  return {
    dayBoundaryHour: 4,
    timeZone: deviceTimeZone(),
    wakeTarget: '11:00',
    wakeRoutineOpenHours: 4,
    nightRoutineLeadMinutes: 120,
    focusBlockMinMinutes: 45,
    focusBlockOnTaskPct: 70,
    chillCreditPerFocusHour: 15,
    freeBlock: { start: '00:00', end: '02:00' },
    bedtimeProtocol: '04:00',
    vessifyCap: { start: '19:00', end: '22:00' },
    weekStartsOn: 1,
    dailyBackupsToKeep: 7,
  };
}

export function dayConfig(settings: Pick<Settings, 'dayBoundaryHour' | 'timeZone'>): DayConfig {
  return { boundaryHour: settings.dayBoundaryHour, timeZone: settings.timeZone };
}
