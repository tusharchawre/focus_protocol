import { describe, expect, test } from 'bun:test';

import { problemMeta, standingEntries } from '@/journal/model';

import { testDb } from '../testing/test-db';
import { addEntry, deleteEntry, loadJournalRows, reviseEntry } from './journal';

const DAY = '2026-10-15';

describe('journal entries are append-only', () => {
  test('an edit adds a row; the entry keeps its place and shows the latest text', async () => {
    const { db } = await testDb();
    const id = await addEntry(db, { type: 'learning', text: 'first', day: DAY, ts: 100 });
    await reviseEntry(db, id, { type: 'rule', text: 'second', ts: 200 });
    await reviseEntry(db, id, { type: 'rule', text: 'third', ts: 300 });
    const rows = await loadJournalRows(db);
    expect(rows).toHaveLength(3);
    expect(standingEntries(rows)).toMatchObject([{ text: 'third', type: 'rule', ts: 100 }]);
  });

  test('editing through a revision id still edits the same entry', async () => {
    const { db } = await testDb();
    const id = await addEntry(db, { type: 'learning', text: 'a', day: DAY, ts: 100 });
    await reviseEntry(db, id, { type: 'learning', text: 'b', ts: 200 });
    const revision = (await loadJournalRows(db))[1].id;
    await reviseEntry(db, revision, { type: 'learning', text: 'c', ts: 300 });
    await deleteEntry(db, revision, 400);
    expect(standingEntries(await loadJournalRows(db))).toEqual([]);
  });

  test('a delete is a reversal; deleting twice changes nothing; the rows stay', async () => {
    const { db, raw } = await testDb();
    const id = await addEntry(db, { type: 'purpose', text: 'why', day: DAY });
    await deleteEntry(db, id);
    await deleteEntry(db, id);
    expect(await loadJournalRows(db)).toHaveLength(2);
    expect(standingEntries(await loadJournalRows(db))).toEqual([]);
    expect(() => raw.exec('UPDATE journal_entry SET text = "x"')).toThrow('append-only');
    expect(() => raw.exec('DELETE FROM journal_entry')).toThrow('append-only');
  });
});

describe('old recovery Problems', () => {
  test('still read back with their causes and fix', async () => {
    const { db } = await testDb();
    const meta = {
      habitId: 7,
      missedDay: DAY,
      causes: ['Groggy', 'Habit'],
      causeNote: '',
      fix: 'x',
    };
    await addEntry(db, { type: 'problem', source: 'recovery', text: 'p', day: DAY, meta });
    const rows = await loadJournalRows(db);
    expect(problemMeta(standingEntries(rows)[0])?.causes).toEqual(['Groggy', 'Habit']);
  });
});
