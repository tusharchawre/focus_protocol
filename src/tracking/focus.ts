// Focus needs evidence. Minutes count as focus only from the live timer, a logged session, or
// an Unconfirmed window the user answered. An Unconfirmed window is idle time (phone off or
// screen off) inside a work block. It is derived from events, never stored; only the answer is
// (focus_confirmation, append-only). Pure functions, like derive.ts.

import type { FocusSession } from '@/db/repos/sessions';
import { workBlocks, type TimeRange } from '@/settings/model';
import { type Day, timestampAt } from '@/time';

import {
  type DayInput,
  dayWindow,
  type Interval,
  isFocusNeutral,
  phoneActivity,
  pickedUpAt,
  rangeInDay,
  type SleepSettings,
  wakeFor,
} from './derive';

const MINUTE = 60_000;

// ─── Answers and day marks ───────────────────────────────────────────────────

export type Decision = 'focus' | 'partial' | 'not';

/** One focus_confirmation row. A row with `reversesId` undoes that earlier row. */
export type Confirmation = Interval & {
  id: number;
  day: Day;
  decision: Decision;
  /** Partial: how many minutes, from the window's start. */
  minutes: number | null;
  createdAt: number;
  reversesId: number | null;
};

/**
 * How a day is judged. Sick: nothing is, habits included. Off (a weekend, a holiday): work isn't
 * (no verdict, no debt, no focus quota), but the other habits still count.
 */
export type DayType = 'normal' | 'sick' | 'off';

/** One day_mark row; `reversesId` undoes an earlier one. */
export type DayMark = {
  id: number;
  day: Day;
  type: DayType;
  createdAt: number;
  reversesId: number | null;
};

/** Windows match when they overlap by this share of the longer one. */
export const SAME_WINDOW_OVERLAP = 0.8;

/**
 * Whether two windows are the same window seen at different times: a later sync can move a
 * boundary a little (a late event, a glance), so they're matched by overlap, not timestamps.
 */
export function sameWindow(a: Interval, b: Interval) {
  const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const longer = Math.max(a.end - a.start, b.end - b.start);
  return longer > 0 && overlap >= SAME_WINDOW_OVERLAP * longer;
}

/** Rows that still stand: neither a reversal nor reversed. */
function standing<T extends { id: number; reversesId: number | null }>(rows: T[]): T[] {
  const reversed = new Set(rows.map((r) => r.reversesId).filter((id) => id !== null));
  return rows.filter((r) => r.reversesId === null && !reversed.has(r.id));
}

const newestFirst = <T extends { id: number; createdAt: number }>(a: T, b: T) =>
  b.createdAt - a.createdAt || b.id - a.id;

/** The answers in force: undone ones dropped, and per window only the latest. */
export function decisionsInForce(rows: Confirmation[]): Confirmation[] {
  const kept: Confirmation[] = [];
  for (const row of standing(rows).sort(newestFirst)) {
    if (!kept.some((k) => sameWindow(k, row))) kept.push(row);
  }
  return kept;
}

/** The day's type: the latest mark that still stands, else normal. */
export function dayTypeOf(marks: DayMark[], day: Day): DayType {
  return standing(marks.filter((m) => m.day === day)).sort(newestFirst)[0]?.type ?? 'normal';
}

/** The latest standing mark for `day` (what Undo reverses), or null. */
export function latestMark(marks: DayMark[], day: Day): DayMark | null {
  return standing(marks.filter((m) => m.day === day)).sort(newestFirst)[0] ?? null;
}

// ─── Intervals ───────────────────────────────────────────────────────────────

/** `from` minus every interval in `cut`, as the pieces left (in order). */
export function subtract(from: Interval[], cut: Interval[]): Interval[] {
  let pieces = from.filter((i) => i.end > i.start);
  for (const c of cut) {
    pieces = pieces.flatMap((p) => {
      if (c.end <= p.start || c.start >= p.end) return [p];
      return [
        { start: p.start, end: c.start },
        { start: c.end, end: p.end },
      ].filter((i) => i.end > i.start);
    });
  }
  return pieces.sort((a, b) => a.start - b.start);
}

function intersect(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const x of a) {
    for (const y of b) {
      const start = Math.max(x.start, y.start);
      const end = Math.min(x.end, y.end);
      if (end > start) out.push({ start, end });
    }
  }
  return out.sort((p, q) => p.start - q.start);
}

const lengthMs = (list: Interval[]) => list.reduce((sum, i) => sum + i.end - i.start, 0);

// ─── Focus from answers ──────────────────────────────────────────────────────

/** What an answer credits: the whole window, the first `minutes` of it, or nothing. */
export function creditedSpan(c: Confirmation): Interval | null {
  if (c.decision === 'focus') return { start: c.start, end: c.end };
  if (c.decision === 'partial' && c.minutes) {
    return { start: c.start, end: Math.min(c.end, c.start + c.minutes * MINUTE) };
  }
  return null;
}

/**
 * Focus from answered windows (source 'confirmed'), minus anything a session already covers,
 * so a timer started inside a confirmed window isn't counted twice.
 */
export function confirmedFocus(decisions: Confirmation[], sessions: FocusSession[]) {
  const covered = sessions.filter((s) => s.source !== 'confirmed');
  return decisions.flatMap((c) => {
    const span = creditedSpan(c);
    if (!span) return [];
    return subtract([span], covered).map((piece): FocusSession => ({
      ...piece,
      minutes: Math.round((piece.end - piece.start) / MINUTE),
      source: 'confirmed',
    }));
  });
}

// ─── Unconfirmed windows ─────────────────────────────────────────────────────

export type WindowSettings = SleepSettings & {
  unconfirmedMinMin: number;
  /** Days before this ask nothing (see Settings.unconfirmedFromDay). */
  unconfirmedFromDay?: string;
  priceLabsBlock: TimeRange;
  vessifyCap: TimeRange;
};

/**
 * Idle stretches after waking, up to now: no phone use (screen off or phone off), glances
 * and time in this app ignored. Nothing before waking: that's Downtime, never a window. Empty until the day has
 * started (wake pending).
 */
export function idleSinceWake(input: DayInput, settings: SleepSettings): Interval[] {
  const wake = wakeFor(input, settings);
  if (wake.status === 'pending') return [];
  const window = dayWindow(input.day, input.config);
  const from = wake.status === 'awake' ? Math.max(wake.at, window.start) : window.start;
  const to = Math.min(input.now, window.end);
  if (to <= from) return [];
  // Time in this app (logging, checking) and the home screen on the way doesn't end idle.
  const busy = phoneActivity(
    input.events,
    from,
    input.now,
    settings.glanceMaxMinutes * MINUTE,
    isFocusNeutral,
  );
  return subtract([{ start: from, end: to }], busy);
}

/** Longer than any screen timeout: in hand this long with only this app open, it was put down. */
const IN_HAND_MAX_MS = 5 * MINUTE;

/**
 * Idle time inside a work block, minus what sessions cover, in pieces of at least
 * `unconfirmedMinMin`, once each has ended. Answered or not; `focusWindows` sorts them out.
 */
export function idleWorkWindows(input: DayInput, settings: WindowSettings): Interval[] {
  const blocks = workBlocks(settings).flatMap((b) => rangeInDay(input.day, b, input.config));
  const sessions = input.focus.filter((f) => f.source !== 'confirmed');
  const idle = idleSinceWake(input, settings).filter(
    (i) => i.end - i.start >= settings.unconfirmedMinMin * MINUTE,
  );
  // Picking the phone up ends the stretch, even to open this app (whose use doesn't count as
  // phone use): otherwise opening the app to answer would keep the question from ever showing.
  // In hand for over IN_HAND_MAX_MS with nothing but this app means it was put down with the
  // screen on (a dev build keeps it awake, a screen left on): the stretch runs to now, askable.
  const pickup = pickedUpAt(input.events, input.now);
  const putDown = pickup !== null && input.now - pickup > IN_HAND_MAX_MS;
  return (
    subtract(intersect(idle, blocks), sessions)
      .map((w) =>
        pickup !== null && !putDown && w.end >= input.now && pickup > w.start
          ? { ...w, end: pickup }
          : w,
      )
      .filter((w) => w.end - w.start >= settings.unconfirmedMinMin * MINUTE)
      // Asked once, whole: a stretch still going (phone not picked up yet, block not over) is
      // left until it ends, rather than asked now and again as it grows.
      .filter((w) => w.end < input.now || putDown)
  );
}

export type FocusWindows = {
  /** No answer yet: Off, counts toward nothing, shown hatched with a confirm row. */
  unconfirmed: Interval[];
  /** Answered windows, with the answer that holds. */
  answered: { window: Interval; answer: Confirmation }[];
  /** Answered "not", and the rest of a partial: plain Off. */
  off: Interval[];
};

/**
 * The day's work-block idle windows against its answers. On a sick day or a day off there is
 * nothing to answer.
 */
export function focusWindows(input: DayInput, settings: WindowSettings): FocusWindows {
  const answers = input.confirmations ?? [];
  // A sick day or a day off, or a day before windows could be answered, asks nothing.
  const asks =
    (input.dayType ?? 'normal') === 'normal' &&
    !(settings.unconfirmedFromDay && input.day < settings.unconfirmedFromDay);
  const minMs = settings.unconfirmedMinMin * MINUTE;
  const unconfirmed: Interval[] = [];
  const answered: FocusWindows['answered'] = [];
  for (const window of idleWorkWindows(input, settings)) {
    const answer = answers.find((a) => sameWindow(a, window));
    if (answer) {
      answered.push({ window, answer });
      continue;
    }
    // Part of this stretch was answered earlier and the idle went on (answered, then the phone
    // stayed down): those parts keep their answers; only the rest is asked.
    const within = answers.filter((a) => {
      const overlap = Math.min(a.end, window.end) - Math.max(a.start, window.start);
      return overlap > 0 && overlap >= SAME_WINDOW_OVERLAP * (a.end - a.start);
    });
    for (const a of within) {
      answered.push({
        window: { start: Math.max(a.start, window.start), end: Math.min(a.end, window.end) },
        answer: a,
      });
    }
    if (!asks) continue;
    unconfirmed.push(...subtract([window], within).filter((w) => w.end - w.start >= minMs));
  }
  const confirmed = input.focus.filter((f) => f.source === 'confirmed');
  const off = subtract(
    answered.map((a) => a.window),
    confirmed,
  );
  return { unconfirmed, answered, off };
}

// ─── Rest-day suggestion ─────────────────────────────────────────────────────

/**
 * Idle minutes since waking when the day looks like rest (past `suggestRestAfter`, no focus,
 * idle at least `suggestRestIdleMin`); null otherwise. Only suggested: it never marks the day.
 */
export function restSuggestion(
  input: DayInput,
  settings: SleepSettings & { suggestRestAfter: string; suggestRestIdleMin: number },
): number | null {
  if ((input.dayType ?? 'normal') !== 'normal') return null;
  if (input.now < timestampAt(input.day, settings.suggestRestAfter, input.config)) return null;
  if (input.focus.some((f) => f.minutes > 0)) return null;
  const idle = Math.round(lengthMs(idleSinceWake(input, settings)) / MINUTE);
  return idle >= settings.suggestRestIdleMin ? idle : null;
}

/**
 * The focus list with overlaps merged, so a minute is never focus twice (a timer and a logged
 * session over the same hour, a retro log inside a session). Interval lengths are worked time,
 * so a merged span's minutes are its length. Sorted by start.
 */
export function unionFocus(list: FocusSession[]): FocusSession[] {
  const sorted = [...list].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: FocusSession[] = [];
  for (const f of sorted) {
    const last = merged[merged.length - 1];
    if (last && f.start < last.end) {
      if (f.end > last.end) {
        merged[merged.length - 1] = {
          ...last,
          end: f.end,
          minutes: Math.round((f.end - last.start) / 60_000),
        };
      }
    } else {
      merged.push(f);
    }
  }
  return merged;
}
