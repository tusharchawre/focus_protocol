// The reply format for the Claude review: one fenced block tagged `focus-import v1` holding JSON.
// Everything outside the block is ignored; a wrong version or any malformed item rejects the
// whole reply, so nothing is ever half-applied. Pure, so it can be tested.

import type { HabitCategory, HabitType } from '@/habits/model';
import type { Day } from '@/time';

export const IMPORT_VERSION = 'focus-import v1';

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
type Weekday = (typeof WEEKDAYS)[number];

export type ImportItem =
  | { type: 'learning'; text: string }
  | { type: 'rule'; text: string }
  | {
      type: 'habit';
      name: string;
      kind: Exclude<HabitType, 'avoid'>;
      category: HabitCategory;
      /** Minutes (timed) or count (count); none for check. */
      quota: number | null;
      unit: string | null;
      schedule: { days: Weekday[] } | { timesPerWeek: number };
      routine: 'wake_up' | 'night' | null;
      whenThen: string | null;
    }
  | { type: 'quota'; habit: string; quota: number; from: Day | null }
  | { type: 'archive'; habit: string };

export type ParseResult =
  { ok: true; items: ImportItem[]; note: string | null } | { ok: false; errors: string[] };

/** The format as Claude is asked to reply in it: shown in every export. */
export const FORMAT_EXAMPLE = `\`\`\`${IMPORT_VERSION}
{
  "note": "optional: one line on what this changes",
  "items": [
    { "type": "learning", "text": "Slow-start days still end with 4h focus if work starts by 13:00" },
    { "type": "rule", "text": "Phone charges outside the bedroom" },
    { "type": "habit", "name": "Stretch", "kind": "check", "category": "maintenance",
      "schedule": { "days": ["mon", "wed", "fri"] }, "routine": "wake_up" },
    { "type": "habit", "name": "Writing", "kind": "timed", "category": "growth", "quota": 20,
      "schedule": { "timesPerWeek": 3 } },
    { "type": "quota", "habit": "Reading", "quota": 20, "from": "2026-10-26" },
    { "type": "archive", "habit": "Music" }
  ]
}
\`\`\``;

/** Every block fenced with three or more backticks and its info string. */
function fencedBlocks(text: string) {
  const blocks: { info: string; body: string }[] = [];
  const re = /^(`{3,})[ \t]*([^\n`]*)\n([\s\S]*?)\n\1[ \t]*$/gm;
  for (const m of text.matchAll(re)) blocks.push({ info: m[2].trim(), body: m[3] });
  return blocks;
}

const isText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;
const isDay = (v: unknown): v is Day =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

/**
 * Reads Claude's reply. Exactly one `focus-import v1` block must be there; another version, a
 * second block, bad JSON or any malformed item is an error and nothing is returned to apply.
 */
export function parseImport(text: string): ParseResult {
  const blocks = fencedBlocks(text.replace(/\r\n/g, '\n')).filter((b) =>
    b.info.startsWith('focus-import'),
  );
  if (blocks.length === 0) {
    return { ok: false, errors: [`No \`${IMPORT_VERSION}\` block found.`] };
  }
  if (blocks.length > 1) return { ok: false, errors: ['More than one focus-import block.'] };
  const [block] = blocks;
  if (block.info !== IMPORT_VERSION) {
    return {
      ok: false,
      errors: [`Version "${block.info}" isn't supported; expected ${IMPORT_VERSION}.`],
    };
  }
  let data: unknown;
  try {
    data = JSON.parse(block.body);
  } catch (error) {
    return { ok: false, errors: [`The block isn't valid JSON (${(error as Error).message}).`] };
  }
  if (
    typeof data !== 'object' ||
    data === null ||
    !Array.isArray((data as { items?: unknown }).items)
  ) {
    return { ok: false, errors: ['The block needs an "items" list.'] };
  }
  const raw = (data as { items: unknown[]; note?: unknown }).items;
  const note = (data as { note?: unknown }).note;
  const errors: string[] = [];
  const items: ImportItem[] = [];
  raw.forEach((value, index) => {
    const result = parseItem(value);
    if (typeof result === 'string') errors.push(`Item ${index + 1}: ${result}`);
    else items.push(result);
  });
  if (items.length === 0 && errors.length === 0) errors.push('The block has no items.');
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, items, note: isText(note, 300) ? note.trim() : null };
}

/** One item, or why it's malformed. */
function parseItem(value: unknown): ImportItem | string {
  if (typeof value !== 'object' || value === null) return 'not an object';
  const v = value as Record<string, unknown>;
  switch (v.type) {
    case 'learning':
    case 'rule':
      if (!isText(v.text, 500)) return `${v.type} needs "text" (up to 500 characters)`;
      return { type: v.type, text: v.text.trim() };
    case 'habit': {
      if (!isText(v.name, 40)) return 'habit needs a "name" (up to 40 characters)';
      if (v.kind !== 'check' && v.kind !== 'timed' && v.kind !== 'count') {
        return `habit "${v.name}": "kind" must be check, timed or count`;
      }
      if (v.category !== 'growth' && v.category !== 'maintenance') {
        return `habit "${v.name}": "category" must be growth or maintenance`;
      }
      let quota: number | null = null;
      if (v.kind !== 'check') {
        if (
          typeof v.quota !== 'number' ||
          !Number.isInteger(v.quota) ||
          v.quota < 1 ||
          v.quota > 1000
        ) {
          return `habit "${v.name}": a ${v.kind} habit needs a whole-number "quota" (1–1000)`;
        }
        quota = v.quota;
      }
      const schedule = parseSchedule(v.schedule);
      if (typeof schedule === 'string') return `habit "${v.name}": ${schedule}`;
      const routine = v.routine ?? null;
      if (routine !== null && routine !== 'wake_up' && routine !== 'night') {
        return `habit "${v.name}": "routine" must be wake_up, night or left out`;
      }
      if (v.unit !== undefined && v.unit !== null && !isText(v.unit, 20)) {
        return `habit "${v.name}": "unit" must be short text`;
      }
      if (v.whenThen !== undefined && v.whenThen !== null && !isText(v.whenThen, 200)) {
        return `habit "${v.name}": "whenThen" must be text`;
      }
      return {
        type: 'habit',
        name: v.name.trim(),
        kind: v.kind,
        category: v.category,
        quota,
        unit: v.kind === 'count' && typeof v.unit === 'string' ? v.unit.trim() : null,
        schedule,
        routine,
        whenThen: typeof v.whenThen === 'string' ? v.whenThen.trim() : null,
      };
    }
    case 'quota':
      if (!isText(v.habit, 40)) return 'quota needs "habit" (the habit\'s name)';
      if (
        typeof v.quota !== 'number' ||
        !Number.isInteger(v.quota) ||
        v.quota < 1 ||
        v.quota > 1000
      ) {
        return `quota for "${v.habit}": "quota" must be a whole number (1–1000)`;
      }
      if (v.from !== undefined && v.from !== null && !isDay(v.from)) {
        return `quota for "${v.habit}": "from" must be a date like 2026-10-26`;
      }
      return {
        type: 'quota',
        habit: v.habit.trim(),
        quota: v.quota,
        from: (v.from as Day) ?? null,
      };
    case 'archive':
      if (!isText(v.habit, 40)) return 'archive needs "habit" (the habit\'s name)';
      return { type: 'archive', habit: v.habit.trim() };
    default:
      return `unknown type "${String(v.type)}" (learning, rule, habit, quota or archive)`;
  }
}

function parseSchedule(value: unknown): { days: Weekday[] } | { timesPerWeek: number } | string {
  if (value === undefined || value === null) return { days: [...WEEKDAYS] };
  if (typeof value !== 'object')
    return '"schedule" must be { "days": [...] } or { "timesPerWeek": n }';
  const s = value as Record<string, unknown>;
  if (s.timesPerWeek !== undefined) {
    const n = s.timesPerWeek;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 7) {
      return '"timesPerWeek" must be 1–7';
    }
    return { timesPerWeek: n };
  }
  if (Array.isArray(s.days) && s.days.length > 0) {
    const days = s.days.map((d) => (typeof d === 'string' ? d.toLowerCase().slice(0, 3) : ''));
    if (!days.every((d): d is Weekday => (WEEKDAYS as readonly string[]).includes(d))) {
      return '"days" must be weekdays like "mon", "tue"';
    }
    return { days: WEEKDAYS.filter((d) => days.includes(d)) };
  }
  return '"schedule" must be { "days": [...] } or { "timesPerWeek": n }';
}

/** Weekdays as the habit table's bitmask (Monday = bit 0). */
export function daysMask(days: readonly Weekday[]) {
  return days.reduce((mask, d) => mask | (1 << WEEKDAYS.indexOf(d)), 0);
}

/** "Learning · Slow-start days…", for the preview list. */
export function describeItem(
  item: ImportItem,
  /** Existing habits, so a quota reads in its unit ("20m", "10 pages"). */
  habits: readonly { name: string; type: string; unit: string | null }[] = [],
): { kind: string; text: string } {
  switch (item.type) {
    case 'learning':
      return { kind: 'LEARNING', text: item.text };
    case 'rule':
      return { kind: 'RULE', text: item.text };
    case 'habit': {
      const amount =
        item.kind === 'timed'
          ? ` · ${item.quota}m`
          : item.kind === 'count'
            ? ` · ${item.quota}${item.unit ? ` ${item.unit}` : ''}`
            : '';
      const when =
        'timesPerWeek' in item.schedule
          ? `${item.schedule.timesPerWeek}× a week`
          : item.schedule.days.length === 7
            ? 'every day'
            : item.schedule.days.join(' ');
      return {
        kind: 'NEW HABIT',
        text: `${item.name}${amount} · ${item.category} · ${when}${item.routine ? ` · ${item.routine === 'wake_up' ? 'wake-up' : 'night'} routine` : ''}`,
      };
    }
    case 'quota': {
      const habit = habits.find((h) => h.name.trim().toLowerCase() === item.habit.toLowerCase());
      const amount =
        habit?.type === 'timed'
          ? `${item.quota}m`
          : `${item.quota}${habit?.unit ? ` ${habit.unit}` : ''}`;
      return {
        kind: 'QUOTA',
        text: `${habit?.name ?? item.habit} → ${amount} a day${item.from ? ` from ${item.from}` : ''}`,
      };
    }
    case 'archive':
      return { kind: 'ARCHIVE', text: item.habit };
  }
}
