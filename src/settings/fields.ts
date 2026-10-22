// What the Settings screen can edit, and how: one entry per setting, grouped as shown. Pure, so
// the clamping and formatting can be tested; the editor sheet only renders what's here.

import { formatMinutes, formatTimeOfDay, parseTimeOfDay } from '@/time';

import type { SettingKey, Settings, TimeOfDay, TimeRange } from './model';

export type Field =
  | { kind: 'text'; key: 'name' | 'anchor'; label: string; help?: string; maxLength: number }
  | {
      kind: 'minutes' | 'hours' | 'count';
      key: NumberKey;
      label: string;
      help?: string;
      min: number;
      max: number;
      step: number;
    }
  | { kind: 'time'; key: TimeKey; label: string; help?: string }
  | { kind: 'range'; key: RangeKey; label: string; help?: string }
  | { kind: 'boundary'; key: 'dayBoundaryHour'; label: string; help?: string }
  | { kind: 'weekStart'; key: 'weekStartsOn'; label: string; help?: string }
  | { kind: 'timeZone'; key: 'timeZone'; label: string; help?: string };

type KeysOf<T> = { [K in SettingKey]: Settings[K] extends T ? K : never }[SettingKey];
export type NumberKey = Exclude<KeysOf<number>, 'dayBoundaryHour' | 'weekStartsOn'>;
export type TimeKey = KeysOf<TimeOfDay> & ('wakeTarget' | 'bedtimeProtocol' | 'suggestRestAfter');
export type RangeKey = KeysOf<TimeRange>;

export type FieldGroup = { title: string; fields: Field[] };

/** Every editable setting, in the order Settings shows them. */
export const FIELD_GROUPS: FieldGroup[] = [
  {
    title: 'You',
    fields: [
      { kind: 'text', key: 'name', label: 'Name', help: 'In the greeting on Today', maxLength: 30 },
      {
        kind: 'text',
        key: 'anchor',
        label: 'Anchor',
        help: 'The line under the greeting',
        maxLength: 80,
      },
    ],
  },
  {
    title: 'Day',
    fields: [
      {
        kind: 'boundary',
        key: 'dayBoundaryHour',
        label: 'Day starts at',
        help: 'Late nights count toward the day before, until this hour',
      },
      { kind: 'timeZone', key: 'timeZone', label: 'Time zone' },
      { kind: 'weekStart', key: 'weekStartsOn', label: 'Week starts on' },
      {
        kind: 'time',
        key: 'wakeTarget',
        label: 'Wake target',
        help: 'Assumed wake on a day with no night found',
      },
      {
        kind: 'hours',
        key: 'wakeRoutineOpenHours',
        label: 'Wake-up routine open for',
        min: 1,
        max: 12,
        step: 1,
      },
      {
        kind: 'minutes',
        key: 'nightRoutineLeadMinutes',
        label: 'Night routine opens before bedtime',
        min: 0,
        max: 360,
        step: 15,
      },
      { kind: 'time', key: 'bedtimeProtocol', label: 'Phone off by' },
    ],
  },
  {
    title: 'First Junk',
    fields: [
      {
        kind: 'minutes',
        key: 'focusMinutesBeforeChill',
        label: 'Focus before First Junk',
        help: 'Earned with this much focus done before it',
        min: 5,
        max: 480,
        step: 5,
      },
      {
        kind: 'minutes',
        key: 'earnedAfterWakeMin',
        label: 'No focus: earned after waking +',
        min: 15,
        max: 600,
        step: 15,
      },
      {
        kind: 'minutes',
        key: 'junkGraceMin',
        label: 'Browser counts as Junk after',
        help: 'A shorter browser session is Other apps',
        min: 0,
        max: 30,
        step: 1,
      },
    ],
  },
  {
    title: 'Sleep',
    fields: [
      {
        kind: 'minutes',
        key: 'overnightMinMinutes',
        label: 'Night = idle for at least',
        min: 60,
        max: 600,
        step: 15,
      },
      {
        kind: 'range',
        key: 'sleepWindow',
        label: 'Night has to overlap',
        help: 'So an afternoon nap isn’t a new day',
      },
      {
        kind: 'minutes',
        key: 'glanceMaxMinutes',
        label: 'Glances ignored under',
        min: 0,
        max: 15,
        step: 1,
      },
    ],
  },
  {
    title: 'Focus',
    fields: [
      {
        kind: 'range',
        key: 'priceLabsBlock',
        label: 'PriceLabs block',
        help: 'Idle time inside a work block is asked about',
      },
      { kind: 'range', key: 'vessifyCap', label: 'Vessify block' },
      {
        kind: 'minutes',
        key: 'unconfirmedMinMin',
        label: 'Ask about idle work time from',
        min: 5,
        max: 120,
        step: 5,
      },
      {
        kind: 'time',
        key: 'suggestRestAfter',
        label: 'Suggest a day off from',
      },
      {
        kind: 'minutes',
        key: 'suggestRestIdleMin',
        label: '…when idle at least',
        min: 60,
        max: 720,
        step: 30,
      },
    ],
  },
  {
    title: 'Backup',
    fields: [
      {
        kind: 'count',
        key: 'dailyBackupsToKeep',
        label: 'Daily backups kept',
        min: 1,
        max: 30,
        step: 1,
      },
    ],
  },
];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The day can start at midnight or in the small hours, not later (habits would land on the
 *  wrong day). */
export const BOUNDARY_HOURS = [0, 1, 2, 3, 4, 5, 6] as const;

const range = (r: TimeRange) => `${formatTimeOfDay(r.start)}–${formatTimeOfDay(r.end)}`;

/** The value as a row shows it. */
export function formatField(field: Field, s: Settings): string {
  switch (field.kind) {
    case 'text':
      return s[field.key] || '—';
    case 'minutes':
      return formatMinutes(s[field.key]);
    case 'hours':
      return `${s[field.key]}h`;
    case 'count':
      return String(s[field.key]);
    case 'time':
      return formatTimeOfDay(s[field.key]);
    case 'range':
      return range(s[field.key]);
    case 'boundary':
      return `${String(s.dayBoundaryHour).padStart(2, '0')}:00`;
    case 'weekStart':
      return WEEKDAYS[s.weekStartsOn];
    case 'timeZone':
      return s.timeZone;
  }
}

/** A number kept within the field's bounds, on its step. */
export function clampNumber(
  value: number,
  { min, max, step }: { min: number; max: number; step: number },
) {
  const stepped = Math.round(value / step) * step;
  return Math.min(max, Math.max(min, stepped));
}

/** 'HH:MM' moved by `minutes`, wrapping round midnight. */
export function shiftTime(time: TimeOfDay, minutes: number): TimeOfDay {
  const total = (((parseTimeOfDay(time) + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Whether a range can be saved: it has some length (start and end differ). */
export function validRange(r: TimeRange) {
  return parseTimeOfDay(r.start) !== parseTimeOfDay(r.end);
}

/** A text setting as saved: trimmed, within its length. */
export function cleanText(value: string, maxLength: number) {
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}
