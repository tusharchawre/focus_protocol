// Applies the items picked in the import preview, in one transaction: all or nothing. Every item
// is checked against the current habits first (names exist, a new name isn't taken), so a reply
// that no longer fits the app is refused before anything is written.

import type { SQLiteDatabase } from 'expo-sqlite';

import { notifyDbChanged } from '@/db/events';
import { createHabit, setQuotaFrom, archiveHabit } from '@/db/repos/habits';
import { addEntry } from '@/db/repos/journal';
import { ensureRoutine } from '@/db/repos/routines';
import type { Habit } from '@/habits/model';
import type { Day } from '@/time';

import { daysMask, type ImportItem } from './import-format';

export type Resolved =
  { ok: true; habitIds: Map<string, number> } | { ok: false; errors: string[] };

const key = (name: string) => name.trim().toLowerCase();

/** Checks the items against the habits as they are now. Pure, so it can be tested. */
export function resolveImport(items: readonly ImportItem[], habits: readonly Habit[]): Resolved {
  const live = habits.filter((h) => !h.archived);
  const byName = new Map(live.map((h) => [key(h.name), h]));
  const errors: string[] = [];
  const added = new Set<string>();
  const archived = new Set<string>();
  for (const item of items) {
    if (item.type === 'habit') {
      if (byName.has(key(item.name)) || added.has(key(item.name))) {
        errors.push(`A habit called "${item.name}" already exists.`);
      }
      added.add(key(item.name));
    }
    if (item.type === 'quota' || item.type === 'archive') {
      const habit = byName.get(key(item.habit));
      if (!habit) {
        errors.push(`No habit called "${item.habit}".`);
        continue;
      }
      if (item.type === 'quota' && habit.type !== 'timed' && habit.type !== 'count') {
        errors.push(`"${habit.name}" has no quota (it's a ${habit.type} habit).`);
      }
      if (item.type === 'archive') {
        if (archived.has(key(item.habit))) errors.push(`"${habit.name}" is archived twice.`);
        archived.add(key(item.habit));
      }
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, habitIds: new Map(live.map((h) => [key(h.name), h.id])) };
}

/** Writes the items. Journal entries are dated `today`; a quota without a date starts today. */
export async function applyImport(
  db: SQLiteDatabase,
  items: readonly ImportItem[],
  habitIds: ReadonlyMap<string, number>,
  { today, note }: { today: Day; note: string | null },
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    for (const item of items) {
      switch (item.type) {
        case 'learning':
        case 'rule':
          await addEntry(tx, {
            type: item.type,
            text: item.text,
            day: today,
            source: 'review',
            meta: { import: true, note },
          });
          break;
        case 'habit':
          await createHabit(tx, {
            name: item.name,
            type: item.kind,
            category: item.category,
            quota: item.quota,
            unit: item.unit,
            whenThen: item.whenThen,
            routineId: item.routine ? await ensureRoutine(tx, item.routine) : null,
            schedule:
              'timesPerWeek' in item.schedule
                ? { kind: 'weekly', timesPerWeek: item.schedule.timesPerWeek }
                : { kind: 'days', days: daysMask(item.schedule.days) },
          });
          break;
        case 'quota':
          await setQuotaFrom(tx, habitIds.get(key(item.habit))!, item.from ?? today, item.quota);
          break;
        case 'archive':
          await archiveHabit(tx, habitIds.get(key(item.habit))!);
          break;
      }
    }
  });
  // The repos' own notices fire inside the transaction, before it commits, so a screen that
  // reloads on them reads the old rows and keeps them. Say it again once the writes are in.
  notifyDbChanged('habits');
  notifyDbChanged('routines');
  notifyDbChanged('journal');
}
