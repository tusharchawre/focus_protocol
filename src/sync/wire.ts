// The sync wire format (v2): changes grouped into runs of one table, column names once per run,
// each row a plain array. A run of 1,000 phone events is one header and 1,000 short arrays
// instead of 1,000 objects that repeat every column name, about a third of the size before
// gzip (the Mac gzips what it sends). Runs keep the changes' order, parents before children.
//
//   { v: 2, runs: [{ tbl: 'habit', cols: ['id', 'name', …], rows: [[rid, at, 1, 7, 'Gym', …]] }] }
//
// A row is [rid, at, 1, ...values] for an upsert, [rid, at, 0] for a delete.
import type { Change } from './changes';

export const WIRE_VERSION = 2;

type Cell = string | number | null;
export type Run = { tbl: string; cols: string[]; rows: Cell[][] };
export type Packed = { v: typeof WIRE_VERSION; runs: Run[] };

export function pack(changes: Change[]): Packed {
  const runs: Run[] = [];
  let run: Run | null = null;
  for (const change of changes) {
    const cols = change.row ? Object.keys(change.row) : null;
    // A new run on a new table, or when the columns differ (a delete fits any run).
    if (
      !run ||
      run.tbl !== change.tbl ||
      (cols && run.cols.length && run.cols.join('\u0000') !== cols.join('\u0000'))
    ) {
      run = { tbl: change.tbl, cols: cols ?? [], rows: [] };
      runs.push(run);
    } else if (cols && !run.cols.length) {
      run.cols = cols;
    }
    if (change.op === 'del' || !change.row) {
      run.rows.push([change.rid, change.at, 0]);
    } else {
      const row = change.row;
      run.rows.push([change.rid, change.at, 1, ...run.cols.map((c) => row[c] as Cell)]);
    }
  }
  return { v: WIRE_VERSION, runs };
}

export function unpack(packed: Packed): Change[] {
  if (packed.v !== WIRE_VERSION) throw new Error(`Unknown sync format v${String(packed.v)}`);
  const changes: Change[] = [];
  for (const run of packed.runs) {
    for (const cells of run.rows) {
      const [rid, at, up] = cells;
      if (up === 0) {
        changes.push({ tbl: run.tbl, rid: String(rid), op: 'del', at: Number(at) });
        continue;
      }
      const row: Record<string, unknown> = {};
      run.cols.forEach((c, i) => (row[c] = cells[i + 3]));
      changes.push({ tbl: run.tbl, rid: String(rid), op: 'up', at: Number(at), row });
    }
  }
  return changes;
}

/** A body in either format: v2 runs, or v1's plain list of changes. */
export function readChanges(body: { changes?: Change[] } | Packed): Change[] {
  return 'runs' in body ? unpack(body) : (body.changes ?? []);
}
