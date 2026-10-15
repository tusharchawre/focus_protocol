import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useSyncExternalStore } from 'react';
import Animated from 'react-native-reanimated';

import { undoNotJunk } from '@/db/repos/junk';
import { motion, UndoToast } from '@/ui';

const TOAST_MS = 4000;

type Last = { id: number; label: string };

// A Not Junk made on the phone-on check, offered for Undo on the screen it returns to.
let last: Last | null = null;
const listeners = new Set<() => void>();
const publish = (next: Last | null) => {
  last = next;
  listeners.forEach((l) => l());
};

/** Called by the phone-on check after saving a Not Junk. */
export function offerNotJunkUndo(id: number, label: string) {
  publish({ id, label });
}

/** The Undo toast for the last Not Junk; render it at the screen's root. */
export function useNotJunkUndo() {
  const db = useSQLiteContext();
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => last,
  );
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => publish(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [current]);
  if (!current) return null;
  return (
    <Animated.View entering={motion.toastIn} exiting={motion.toastOut}>
      <UndoToast
        key={current.id}
        durationMs={TOAST_MS}
        onDismiss={() => publish(null)}
        message={`Not Junk · ${current.label}`}
        onUndo={() => {
          undoNotJunk(db, current.id);
          publish(null);
        }}
      />
    </Animated.View>
  );
}
