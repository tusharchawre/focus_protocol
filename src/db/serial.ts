// Read-then-write repo calls (toggle a check, mark a protocol, add a tag) run one at a time.
// Two quick taps would otherwise both read the old state and both write.

let tail: Promise<unknown> = Promise.resolve();

/** Runs `task` after every earlier serial task has finished. */
export function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task, task);
  tail = run.catch(() => undefined);
  return run;
}
