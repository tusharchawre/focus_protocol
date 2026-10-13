// Tiny change signal: repo writes call notifyDbChanged(), useDbQuery re-runs.

type Listener = () => void;

const listeners = new Set<Listener>();

export function subscribeDbChanges(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyDbChanged() {
  listeners.forEach((listener) => listener());
}
