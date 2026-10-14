import { useSQLiteContext } from 'expo-sqlite';
import { createContext, type ReactNode, use } from 'react';

import { type MockMode, type MockScenario, startMockMode, stopMockMode } from './mode';

type MockModeState = { mode: MockMode | null; setMode: (mode: MockMode | null) => void };

const MockModeContext = createContext<MockModeState | null>(null);

/** Sits above the database provider: changing the mode reopens the app on another database. */
export function MockModeProvider({
  value,
  children,
}: {
  value: MockModeState;
  children: ReactNode;
}) {
  return <MockModeContext value={value}>{children}</MockModeContext>;
}

/** The mock scenario in play (null = real data), and a way to switch. */
export function useMockMode() {
  const state = use(MockModeContext);
  if (!state) throw new Error('useMockMode must be used inside <MockModeProvider>');
  const db = useSQLiteContext();
  return {
    mode: state.mode,
    /** A scenario starts on a fresh copy of the real data; null returns to the real data. */
    switchTo: async (scenario: MockScenario | null) => {
      if (scenario === null) {
        stopMockMode();
        state.setMode(null);
      } else {
        state.setMode(await startMockMode(scenario, db, state.mode));
      }
    },
  };
}

/** Just the mode, for code that runs where the database may not be open. */
export function useMockModeValue() {
  const state = use(MockModeContext);
  if (!state) throw new Error('useMockModeValue must be used inside <MockModeProvider>');
  return state.mode;
}
