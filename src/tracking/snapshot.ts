// What Today showed last, kept in a small file so the next launch can draw it on the first
// frame (no dashes, no skeleton) while the database loads; fresh numbers then roll in. Only the
// card data is kept: raw events and history stay in SQLite.

import { File, Paths } from 'expo-file-system';

import type { DayInput } from './derive';

type Ready = {
  status: 'ready';
  today: DayInput;
  history: unknown[];
  heat: number[][];
  pastUnconfirmed: unknown[];
};

/** Bumped when the report's shape changes, so an older snapshot is ignored, not misread. */
const VERSION = 3;

type Snapshot<T> = { version: number; device: string; day: string; report: T };

const file = () => new File(Paths.document, 'today-snapshot.json');

let loaded: Snapshot<unknown> | null | undefined;
let lastSaved = '';

/** The last snapshot for this device and day, read from disk once per launch. */
export function readSnapshot<T extends Ready>(device: string, day: string): T | null {
  if (loaded === undefined) {
    try {
      const f = file();
      loaded = f.exists ? (JSON.parse(f.textSync()) as Snapshot<unknown>) : null;
    } catch {
      loaded = null;
    }
  }
  if (!loaded || loaded.version !== VERSION || loaded.device !== device || loaded.day !== day) {
    return null;
  }
  const report = loaded.report as T;
  // Maps don't survive JSON; nothing on Today reads the rules, but keep the shape honest.
  return { ...report, today: { ...report.today, rules: new Map() } };
}

/** Saves what Today shows now, minus raw events and history. */
export function saveSnapshot<T extends Ready>(device: string, report: T) {
  const slim: Snapshot<T> = {
    version: VERSION,
    device,
    day: report.today.day,
    report: {
      ...report,
      today: { ...report.today, events: [], rules: new Map() },
      history: [],
      heat: [],
      pastUnconfirmed: [],
    },
  };
  const text = JSON.stringify(slim);
  if (text === lastSaved) return;
  try {
    file().write(text);
    lastSaved = text;
    loaded = slim;
  } catch (error) {
    console.warn('Saving the Today snapshot failed', error);
  }
}
