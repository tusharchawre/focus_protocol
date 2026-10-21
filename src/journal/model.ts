// The journal: typed entries (stored, append-only) and data drops derived from what the app
// already records (First Junk reasons, old phone-on checks, session notes). Pure, so it can be tested.

import { type Day, formatMinutes } from '@/time';

export type EntryType = 'rule' | 'learning' | 'data_drop' | 'problem' | 'purpose';

export const ENTRY_TYPES: { type: EntryType; label: string }[] = [
  { type: 'rule', label: 'Rules' },
  { type: 'learning', label: 'Learnings' },
  { type: 'data_drop', label: 'Data drops' },
  { type: 'problem', label: 'Problems' },
  { type: 'purpose', label: 'Purpose' },
];

/** One journal_entry row. */
export type EntryRow = {
  id: number;
  type: EntryType;
  text: string;
  source: 'typed' | 'recovery' | 'review';
  day: Day;
  ts: number;
  meta: string | null;
  revisesId: number | null;
  reversesId: number | null;
};

/** What a Problem saved by mess-up recovery carries. */
export type ProblemMeta = {
  habitId: number;
  missedDay: Day;
  causes: string[];
  causeNote: string;
  fix: string;
  checks: { longTerm: boolean; doable: boolean; satisfying: boolean };
};

/** An entry as the journal shows it. */
export type JournalItem = {
  /** Stable across revisions: 'entry:<first row id>', 'check:<id>' or 'session:<id>'. */
  key: string;
  type: EntryType;
  text: string;
  ts: number;
  day: Day;
  /**
   * Where it came from ('FIRST JUNK', 'PHONE-ON CHECK', 'SESSION', 'RECOVERY', 'REVIEW'); null
   * if typed.
   */
  origin: string | null;
  /**
   * Its text can be changed: typed entries and Rules from the review. A recovery Problem's text
   * mirrors its saved cause and fix, so it can only be deleted. Derived data drops neither.
   */
  editable: boolean;
  /** The entry's first row (what revisions and the delete point at). */
  rootId: number | null;
  /** A Problem from recovery also counts as a data drop (its cause), without a second row. */
  alsoDataDrop: boolean;
  meta: string | null;
};

/**
 * Typed entries as they stand: each entry's latest revision, deleted ones left out. Rows are
 * never changed; an edit is a row revising the first one, a delete a row reversing it.
 */
export function standingEntries(rows: EntryRow[]): JournalItem[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const deleted = new Set(rows.map((r) => r.reversesId).filter((id) => id !== null));
  const latest = new Map<number, EntryRow>();
  for (const row of rows) {
    if (row.reversesId !== null) continue;
    const root = row.revisesId ?? row.id;
    const current = latest.get(root);
    if (!current || row.ts > current.ts || (row.ts === current.ts && row.id > current.id)) {
      latest.set(root, row);
    }
  }
  const items: JournalItem[] = [];
  for (const [root, row] of latest) {
    if (deleted.has(root)) continue;
    const first = byId.get(root) ?? row;
    items.push({
      key: `entry:${root}`,
      type: row.type,
      text: row.text,
      // Placed where it was first written; an edit doesn't move it to the top.
      ts: first.ts,
      day: first.day,
      origin: row.source === 'recovery' ? 'RECOVERY' : row.source === 'review' ? 'REVIEW' : null,
      editable: row.source !== 'recovery',
      rootId: root,
      alsoDataDrop: row.source === 'recovery',
      meta: row.meta,
    });
  }
  return items;
}

/** Newest first; with a type, only that type (Problems from recovery also show as data drops). */
export function filterJournal(items: JournalItem[], type: EntryType | null): JournalItem[] {
  const shown = type
    ? items.filter((i) => i.type === type || (type === 'data_drop' && i.alsoDataDrop))
    : items;
  return [...shown].sort((a, b) => b.ts - a.ts || a.key.localeCompare(b.key));
}

/** How many of each type (the filter chips). */
export function countByType(items: JournalItem[]): Record<EntryType, number> {
  const counts: Record<EntryType, number> = {
    rule: 0,
    learning: 0,
    data_drop: 0,
    problem: 0,
    purpose: 0,
  };
  for (const item of items) {
    counts[item.type]++;
    if (item.alsoDataDrop) counts.data_drop++;
  }
  return counts;
}

/** The recovery's Problem meta, when the entry has it. */
export function problemMeta(item: Pick<JournalItem, 'meta'>): ProblemMeta | null {
  if (!item.meta) return null;
  try {
    const meta = JSON.parse(item.meta) as Partial<ProblemMeta>;
    return typeof meta.habitId === 'number' && typeof meta.missedDay === 'string'
      ? (meta as ProblemMeta)
      : null;
  } catch {
    return null;
  }
}

// ─── Data drops, derived ─────────────────────────────────────────────────────

/** What a phone-on check needs to become a data drop. */
export type CheckForDrop = {
  id: number;
  day: Day;
  ts: number;
  app: string;
  reason: string | null;
  action: 'session' | 'not_junk' | 'continue';
};

const REASON_LABEL: Record<string, string> = {
  groggy: 'Groggy',
  habit: 'Habit',
  bored: 'Bored',
  real: 'Real need',
};
const ACTION_LABEL = { session: 'Started a session', not_junk: 'Not Junk', continue: 'Continued' };

/** Phone-on checks with a reason, as data drops ("Groggy · Instagram 13:40 · Continued"). */
export function checkDrops(
  checks: CheckForDrop[],
  appLabel: (app: string) => string,
  clock: (ts: number) => string,
): JournalItem[] {
  return checks
    .filter((c) => c.reason !== null)
    .map((c) => ({
      key: `check:${c.id}`,
      type: 'data_drop' as const,
      text: [
        REASON_LABEL[c.reason!] ?? c.reason!,
        `${appLabel(c.app)} ${clock(c.ts)}`,
        ACTION_LABEL[c.action],
      ].join(' · '),
      ts: c.ts,
      day: c.day,
      origin: 'PHONE-ON CHECK',
      editable: false,
      rootId: null,
      alsoDataDrop: false,
      meta: null,
    }));
}

/** A reason row picked on a would-be Slip (first_junk_reason). */
export type ReasonForDrop = {
  id: number;
  day: Day;
  reason: 'work' | 'groggy' | 'bored' | null;
  junkAt: number;
  app: string;
  createdAt: number;
};

const FIRST_JUNK_REASON = { work: 'DID WORK FIRST', groggy: 'GROGGY', bored: 'BORED' };

/**
 * The reason that stood for each day's First Junk, as one data drop a day ("GROGGY · Instagram
 * 13:40"): the latest row written before the day ended. Cleared or unanswered days have none.
 */
export function reasonDrops(
  marks: ReasonForDrop[],
  dayEnd: (day: Day) => number,
  appLabel: (app: string) => string,
  clock: (ts: number) => string,
): JournalItem[] {
  const latest = new Map<Day, ReasonForDrop>();
  for (const m of [...marks].sort((a, b) => a.id - b.id)) {
    if (m.createdAt < dayEnd(m.day)) latest.set(m.day, m);
  }
  return [...latest.values()]
    .filter((m) => m.reason !== null)
    .map((m) => ({
      key: `reason:${m.day}`,
      type: 'data_drop' as const,
      text: `${FIRST_JUNK_REASON[m.reason!]} · ${appLabel(m.app)} ${clock(m.junkAt)}`,
      ts: m.createdAt,
      day: m.day,
      origin: 'FIRST JUNK',
      editable: false,
      rootId: null,
      alsoDataDrop: false,
      meta: null,
    }));
}

/** What a finished session needs to become a data drop. */
export type SessionForDrop = {
  id: number;
  name: string;
  end: number;
  minutes: number;
  energy: number | null;
  note: string | null;
  goal: string | null;
  goalResult: 'done' | 'partly' | 'not_yet' | null;
};

const GOAL_LABEL = { done: 'goal done', partly: 'goal partly', not_yet: 'goal not yet' };

/** Sessions ended with a note or a rating ("Reading 45m · energy 4/5 · goal done · note"). */
export function sessionDrops(sessions: SessionForDrop[], dayOf: (ts: number) => Day) {
  // A session started and stopped straight away (0m) says nothing, unless it has a note.
  return sessions
    .filter((s) => s.minutes >= 1 || (s.note ?? '').trim() !== '')
    .map((s): JournalItem => ({
      key: `session:${s.id}`,
      type: 'data_drop',
      text: [
        `${s.name} ${formatMinutes(s.minutes)}`,
        s.energy !== null ? `energy ${s.energy}/5` : null,
        s.goalResult ? GOAL_LABEL[s.goalResult] : null,
        s.note,
      ]
        .filter(Boolean)
        .join(' · '),
      ts: s.end,
      day: dayOf(s.end),
      origin: 'SESSION',
      editable: false,
      rootId: null,
      alsoDataDrop: false,
      meta: null,
    }));
}

// ─── Layout ──────────────────────────────────────────────────────────────────

/** Rules and Purpose are standing: pinned above the feed instead of scrolling away in it. */
export const PINNED_TYPES: readonly EntryType[] = ['rule', 'purpose'];

/** Items per day, newest day first; each day's items newest first. */
export function groupByDay(items: JournalItem[]): { day: Day; items: JournalItem[] }[] {
  const days = new Map<Day, JournalItem[]>();
  for (const item of [...items].sort((a, b) => b.ts - a.ts || a.key.localeCompare(b.key))) {
    const list = days.get(item.day);
    if (list) list.push(item);
    else days.set(item.day, [item]);
  }
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, list]) => ({ day, items: list }));
}

/** A recovery Problem's parts for its card: protocol, what it cost, causes, the fix. */
export type ProblemCard = {
  protocol: string;
  damage: string | null;
  causes: string[];
  fix: string;
  missedDay: Day;
};

/**
 * Reads a recovery Problem (text "<protocol> · <damage…> · <cause> → <fix>", meta with causes
 * and fix); null for a typed problem, which shows as plain text.
 */
export function problemCard(item: Pick<JournalItem, 'text' | 'meta'>): ProblemCard | null {
  const meta = problemMeta(item);
  if (!meta || !meta.fix) return null;
  const [head] = item.text.split(' → ');
  const parts = head.split(' · ');
  const protocol = parts[0].replace(/ missed$/, '');
  const cause = [...meta.causes, meta.causeNote].filter(Boolean).join(', ');
  const rest = parts.slice(1).filter((p) => p !== cause && !p.startsWith('cause: '));
  return {
    protocol,
    damage: rest.length > 0 ? rest.join(' · ') : null,
    causes: [...meta.causes, ...(meta.causeNote ? [meta.causeNote] : [])],
    fix: meta.fix,
    missedDay: meta.missedDay,
  };
}
