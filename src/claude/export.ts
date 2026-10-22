// The export for a Claude review: one markdown file covering a range of days. It opens with what
// to do with it and the reply format, then Rules (always all of them, so they carry forward),
// Purpose, the habits, one row per day, and the journal for the range. Pure: the caller loads.

import type { Habit } from '@/habits/model';
import { isDone, isScheduledOn, pausedOn } from '@/habits/progress';
import { habitOn, type QuotaChange, quotaOn } from '@/habits/quota';
import type { JournalItem } from '@/journal/model';
import { addDays, type Day, daysBetween, formatMinutes } from '@/time';
import type { DayType } from '@/tracking/focus';
import type { DayStats } from '@/tracking/report';

import { FORMAT_EXAMPLE, IMPORT_VERSION } from './import-format';

export type ExportInput = {
  from: Day;
  to: Day;
  today: Day;
  /** When the file is made, as shown in its header ("22 Oct 2026, 21:40 IST"). */
  madeAt: string;
  name: string;
  habits: Habit[];
  changes: readonly QuotaChange[];
  totals: ReadonlyMap<number, ReadonlyMap<Day, number>>;
  marked: ReadonlyMap<Day, DayType>;
  /** Standing journal entries (all of them: Rules and Purpose carry forward). */
  entries: JournalItem[];
  /** Data drops (First Junk reasons, session notes, old phone-on checks) in the range. */
  drops: JournalItem[];
  /** Per-day tracking, when the phone tracks (absent on iPhone). */
  stats: ReadonlyMap<Day, DayStats> | null;
  clock: (ts: number) => string;
  appName: (app: string) => string;
};

const TYPE_LABEL: Record<JournalItem['type'], string> = {
  rule: 'Rule',
  learning: 'Learning',
  data_drop: 'Data drop',
  problem: 'Problem',
  purpose: 'Purpose',
};

/** Escapes text going into a table cell. */
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n+/g, ' ');

function rangeDays(from: Day, to: Day) {
  return Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
}

const live = (input: ExportInput, habit: Habit, day: Day) =>
  day >= habit.createdDay && !pausedOn(input.marked.get(day), habit);
const valueOn = (input: ExportInput, habit: Habit, day: Day) =>
  input.totals.get(habit.id)?.get(day) ?? 0;

function scheduleText(habit: Habit) {
  if (habit.schedule.kind === 'weekly') return `${habit.schedule.timesPerWeek}× a week`;
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const days = names.filter(
    (_, i) => (habit.schedule.kind === 'days' ? habit.schedule.days : 0) & (1 << i),
  );
  return days.length === 7 ? 'every day' : days.join(' ');
}

function quotaText(habit: Habit, quota: number | null) {
  if (habit.type === 'timed') return quota ? formatMinutes(quota) : '–';
  if (habit.type === 'count') return quota ? `${quota}${habit.unit ? ` ${habit.unit}` : ''}` : '–';
  return '–';
}

/** A habit over the range: what was done against what the range asked for. */
function habitRow(input: ExportInput, habit: Habit, days: Day[]) {
  const counted = days.filter((d) => d <= input.today && live(input, habit, d));
  if (habit.type === 'avoid') {
    const kept = counted.filter((d) => valueOn(input, habit, d) >= 1).length;
    const missed = counted.filter((d) => valueOn(input, habit, d) <= -1).length;
    return `${kept} kept · ${missed} missed`;
  }
  if (habit.type === 'check' || habit.schedule.kind === 'weekly') {
    const done = counted.filter((d) =>
      isDone(habitOn(habit, input.changes, d), valueOn(input, habit, d)),
    ).length;
    const scheduled =
      habit.schedule.kind === 'weekly'
        ? Math.round((counted.length / 7) * habit.schedule.timesPerWeek)
        : counted.filter((d) => isScheduledOn(habit, d)).length;
    return `${done} of ${scheduled} days`;
  }
  const total = counted.reduce((sum, d) => sum + Math.max(0, valueOn(input, habit, d)), 0);
  const target = counted
    .filter((d) => isScheduledOn(habit, d))
    .reduce((sum, d) => sum + (quotaOn(habit, input.changes, d) ?? 0), 0);
  return habit.type === 'timed'
    ? `${formatMinutes(total)} of ${formatMinutes(target)}`
    : `${total} of ${target}${habit.unit ? ` ${habit.unit}` : ''}`;
}

/** One day's habits: done of scheduled (protocols apart, as kept / missed). */
function dayHabits(input: ExportInput, day: Day) {
  const due = input.habits.filter(
    (h) => !h.archived && h.type !== 'avoid' && live(input, h, day) && isScheduledOn(h, day),
  );
  const done = due.filter((h) => isDone(habitOn(h, input.changes, day), valueOn(input, h, day)));
  const protocols = input.habits.filter(
    (h) => !h.archived && h.type === 'avoid' && live(input, h, day),
  );
  const kept = protocols.filter((h) => valueOn(input, h, day) >= 1).length;
  const missed = protocols.filter((h) => valueOn(input, h, day) <= -1).length;
  return {
    done: `${done.length}/${due.length}`,
    protocols: protocols.length ? `${kept} kept · ${missed} missed` : '–',
  };
}

function verdict(stats: DayStats) {
  const c = stats.chill;
  switch (c.status) {
    case 'earned':
    case 'slip':
    case 'unknown':
      return `${c.status[0].toUpperCase()}${c.status.slice(1)}${c.reason ? ` (${c.reason === 'work' ? 'did work first' : c.reason})` : ''}`;
    case 'notYet':
      return 'Clean';
    case 'excused':
      return '–';
    case 'noData':
      return 'no data';
  }
}

export function buildExport(input: ExportInput): string {
  const days = rangeDays(input.from, input.to);
  const lines: string[] = [];
  const push = (...l: string[]) => lines.push(...l);

  push(
    `# Focus Protocol · ${input.from} → ${input.to}`,
    '',
    `${input.name ? `${input.name}'s` : 'My'} habit and phone data for ${days.length} days, exported ${input.madeAt}. The day runs 04:00 → 04:00; First Junk is the first distracting app after waking (Earned with 60m of focus before it, or with no focus 2h+ after waking).`,
    '',
    '## For Claude',
    '',
    'Read this, then talk it through with me: what went well, what slipped and why, and what one or two changes would help most next week. Rules below are what I already committed to; say which held.',
    '',
    `When we agree on changes, end your reply with exactly one \`${IMPORT_VERSION}\` block like the one below. I paste your whole reply into the app; it reads only that block and rejects all of it if anything is malformed, so:`,
    '',
    '- `type` is one of `learning`, `rule`, `habit` (a new one), `quota` (a new daily quota for an existing timed or count habit) or `archive`.',
    '- Refer to existing habits by their exact name from the Habits table.',
    '- `kind` for a new habit: `check`, `timed` (quota in minutes) or `count` (quota as a number, optional `unit`). `category`: `growth` or `maintenance`. Optional `routine`: `wake_up` or `night`. `schedule`: `{ "days": ["mon", …] }` or `{ "timesPerWeek": n }`, every day if left out.',
    "- Dates are `YYYY-MM-DD`; a quota without `from` starts the day it's imported.",
    "- Leave out anything we didn't agree on. No block if nothing should change.",
    '',
    FORMAT_EXAMPLE,
    '',
  );

  const rules = input.entries.filter((e) => e.type === 'rule');
  push('## Rules in force', '');
  if (rules.length === 0) push('_None yet._');
  for (const r of rules) push(`- ${r.text} _(since ${r.day})_`);
  push('');

  const purpose = input.entries.find((e) => e.type === 'purpose');
  if (purpose) push('## Purpose', '', purpose.text, '');

  push(
    '## Habits',
    '',
    '| Habit | Type | Category | Quota now | Schedule | Over the range |',
    '|---|---|---|---|---|---|',
  );
  for (const h of input.habits.filter((h) => !h.archived)) {
    push(
      `| ${cell(h.name)} | ${h.type} | ${h.type === 'avoid' ? 'protocol' : h.category} | ${quotaText(h, quotaOn(h, input.changes, input.today))} | ${scheduleText(h)} | ${habitRow(input, h, days)} |`,
    );
  }
  push('');

  const tracked = input.stats !== null;
  push(
    '## Days',
    '',
    tracked
      ? '| Day | Type | Wake | First Junk | Verdict | Focus | Junk | Screen | Habits | Protocols |'
      : '| Day | Type | Habits | Protocols |',
    tracked ? '|---|---|---|---|---|---|---|---|---|---|' : '|---|---|---|---|',
  );
  for (const day of [...days].reverse()) {
    if (day > input.today) continue;
    const type = input.marked.get(day) ?? 'normal';
    const typeText = type === 'normal' ? '' : type === 'sick' ? 'sick' : 'day off';
    const h = dayHabits(input, day);
    const s = input.stats?.get(day);
    if (!tracked) {
      push(`| ${day} | ${typeText} | ${h.done} | ${h.protocols} |`);
      continue;
    }
    const wake =
      s && s.wake.status === 'awake'
        ? input.clock(s.wake.at)
        : s?.wake.status === 'sleepless'
          ? 'none'
          : '–';
    const junk = s?.firstJunk
      ? `${input.clock(s.firstJunk.at)} ${cell(input.appName(s.firstJunk.app))}`
      : '–';
    push(
      `| ${day} | ${typeText} | ${wake} | ${junk} | ${s ? verdict(s) : '–'} | ${s ? formatMinutes(s.focus) : '–'} | ${s ? formatMinutes(s.junk) : '–'} | ${s ? formatMinutes(s.screen) : '–'} | ${h.done} | ${h.protocols} |`,
    );
  }
  push('');

  const inRange = (i: JournalItem) => i.day >= input.from && i.day <= input.to;
  const journal = [
    ...input.entries.filter((e) => e.type !== 'rule' && e.type !== 'purpose' && inRange(e)),
    ...input.drops.filter(inRange),
  ].sort((a, b) => a.ts - b.ts);
  push('## Journal', '');
  if (journal.length === 0) push('_Nothing in this range._');
  for (const e of journal) {
    push(
      `- **${TYPE_LABEL[e.type]}** · ${e.day} ${input.clock(e.ts)}${e.origin ? ` · ${e.origin.toLowerCase()}` : ''} · ${e.text.replace(/\n+/g, ' ')}`,
    );
  }
  push('');
  return lines.join('\n');
}
