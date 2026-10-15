import type { SQLiteDatabase } from 'expo-sqlite';

import { EVERY_DAY } from '@/habits/model';
import { dayConfig, type Settings } from '@/settings/model';
import { addDays, dayOf, formatTimeOfDay } from '@/time';

import { notifyDbChanged } from './events';
import { resetDatabase } from './migrate';
import { createHabit, type HabitInput } from './repos/habits';
import { ensureRoutine } from './repos/routines';
import { getSettings } from './repos/settings';

const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_DAYS = 14;

type SeedHabit = HabitInput & {
  routine?: 'wake_up' | 'night';
  /** Days ago (0 = today) the habit was done. */
  doneDaysAgo: number[];
  /** Avoid habits: days ago a protocol was missed (logged as −1). */
  missedDaysAgo?: number[];
  /** Partial progress logged today (count/timed), on top of doneDaysAgo. */
  todayValue?: number;
  tags?: string[];
};

const range = (from: number, to: number, skip: number[] = []) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((n) => !skip.includes(n));

const daily = { kind: 'days', days: EVERY_DAY } as const;

const demoHabits = (settings: Settings): SeedHabit[] => [
  // Wake-up routine
  {
    name: 'Glass of water',
    type: 'check',
    category: 'maintenance',
    routine: 'wake_up',
    schedule: daily,
    doneDaysAgo: range(0, 14),
  },
  {
    name: 'Multivitamin',
    type: 'check',
    category: 'maintenance',
    routine: 'wake_up',
    schedule: daily,
    whenThen: 'After my glass of water, I take the multivitamin',
    doneDaysAgo: range(0, 14, [6]),
  },
  {
    name: 'Face wash + skin care',
    type: 'check',
    category: 'maintenance',
    routine: 'wake_up',
    schedule: daily,
    doneDaysAgo: range(0, 14, [3, 10]),
  },
  {
    name: '10-min walk, no phone',
    type: 'check',
    category: 'maintenance',
    routine: 'wake_up',
    schedule: daily,
    doneDaysAgo: range(1, 14, [2, 5, 9, 12]),
  },
  // Night routine
  {
    name: 'Hair care',
    type: 'check',
    category: 'maintenance',
    routine: 'night',
    schedule: daily,
    doneDaysAgo: range(1, 14, [4]),
  },
  {
    name: 'Skin care',
    type: 'check',
    category: 'maintenance',
    routine: 'night',
    schedule: daily,
    doneDaysAgo: range(1, 14, [4, 11]),
  },
  // Growth
  {
    name: 'Reading',
    pillar: 'Intelligent',
    tags: ['Fiction', 'Non-fiction'],
    type: 'timed',
    category: 'growth',
    quota: 30,
    schedule: daily,
    doneDaysAgo: range(0, 14, [8]),
  },
  {
    // Work. Its minutes (timer or a retro log) decide First chill.
    name: 'Focus',
    pillar: 'Rich',
    type: 'timed',
    category: 'growth',
    isFocus: true,
    quota: 180,
    schedule: daily,
    doneDaysAgo: range(1, 14, [3, 10]),
  },
  {
    name: 'AI course',
    pillar: 'Intelligent',
    tags: ['Lectures', 'Project'],
    type: 'timed',
    category: 'growth',
    quota: 60,
    schedule: { kind: 'weekly', timesPerWeek: 5 },
    doneDaysAgo: [1, 2, 4, 7, 8, 9, 11, 13],
    todayValue: 30,
  },
  {
    name: 'Music',
    pillar: 'Craft',
    tags: ['Write raps', 'Make a beat', 'Theory'],
    type: 'timed',
    category: 'growth',
    quota: 45,
    schedule: { kind: 'weekly', timesPerWeek: 4 },
    doneDaysAgo: [2, 5, 6, 9, 12],
  },
  {
    name: 'Gym',
    pillar: 'Muscular',
    type: 'check',
    category: 'growth',
    schedule: daily,
    doneDaysAgo: range(0, 14, [6, 7, 8, 9]),
  },
  {
    name: 'Think hour',
    type: 'timed',
    category: 'growth',
    pillar: 'Intelligent',
    quota: 60,
    schedule: { kind: 'weekly', timesPerWeek: 2 },
    doneDaysAgo: [3, 10],
  },
  {
    name: 'Pages read',
    unit: 'pages',
    type: 'count',
    category: 'growth',
    pillar: 'Intelligent',
    quota: 20,
    schedule: daily,
    doneDaysAgo: range(1, 14, [5]),
    todayValue: 8,
  },
  {
    name: 'Beats made',
    unit: 'beats',
    type: 'count',
    category: 'growth',
    pillar: 'Craft',
    quota: 3,
    schedule: daily,
    doneDaysAgo: range(0, 14, [3, 4]),
  },
  // Protocols. The first two are checked from tracking; today is left for the auto-check.
  {
    name: 'Phone stays off until work is done',
    type: 'avoid',
    category: 'growth',
    autoCheck: 'off_until_work',
    schedule: daily,
    doneDaysAgo: range(1, 14, [2, 9]),
    missedDaysAgo: [2, 9],
  },
  {
    name: `Phone off by ${formatTimeOfDay(settings.bedtimeProtocol)}`,
    checkAt: settings.bedtimeProtocol,
    type: 'avoid',
    autoCheck: 'bedtime_off',
    category: 'growth',
    schedule: daily,
    doneDaysAgo: range(1, 14, [6]),
    missedDaysAgo: [0, 6],
  },
  {
    name: 'No YouTube before 18:00',
    checkAt: '18:00',
    type: 'avoid',
    category: 'growth',
    schedule: daily,
    doneDaysAgo: range(1, 14, [4, 11]),
    missedDaysAgo: [4, 11],
  },
];

/** Dev only: wipes the database and fills it with demo habits and two weeks of history. */
export async function seedDemoData(db: SQLiteDatabase, now = Date.now()) {
  await resetDatabase(db);
  const settings = await getSettings(db);
  const today = dayOf(now, dayConfig(settings));
  const createdAt = now - (HISTORY_DAYS + 1) * DAY_MS;

  await db.withExclusiveTransactionAsync(async (tx) => {
    const routines = {
      wake_up: await ensureRoutine(tx, 'wake_up'),
      night: await ensureRoutine(tx, 'night'),
    };

    for (const {
      routine,
      doneDaysAgo,
      missedDaysAgo = [],
      todayValue,
      tags = [],
      ...input
    } of demoHabits(settings)) {
      const habitId = await createHabit(
        tx,
        { ...input, routineId: routine ? routines[routine] : null },
        createdAt,
      );
      for (const tag of tags) {
        await tx.runAsync('INSERT INTO activity_tag (habit_id, name) VALUES (?, ?)', habitId, tag);
      }
      const doneValue = input.type === 'timed' || input.type === 'count' ? (input.quota ?? 1) : 1;
      const source = input.type === 'timed' ? 'session' : 'tap';
      const logs: [number, number][] = [
        ...doneDaysAgo.map((daysAgo): [number, number] => [daysAgo, doneValue]),
        ...missedDaysAgo.map((daysAgo): [number, number] => [daysAgo, -1]),
        ...(todayValue ? [[0, todayValue] as [number, number]] : []),
      ];
      for (const [daysAgo, value] of logs) {
        await tx.runAsync(
          'INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (?, ?, ?, ?, ?)',
          habitId,
          addDays(today, -daysAgo),
          value,
          source,
          now - daysAgo * DAY_MS,
        );
      }
    }
  });
  notifyDbChanged();
}
