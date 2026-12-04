import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { OperatingMode } from '../types/nexus';

const OPERATING_MODE_STORAGE_KEY = 'nexus_operating_mode';
const DEMO_RUNNING_STORAGE_KEY = 'nexus_demo_simulation_running';

type ModeListener = (mode: OperatingMode) => void;
const modeListeners = new Set<ModeListener>();

function readStoredOperatingMode(): OperatingMode {
  if (typeof window === 'undefined') return 'DEMO';
  try {
    const raw = window.localStorage.getItem(OPERATING_MODE_STORAGE_KEY);
    if (raw === 'LIVE' || raw === 'DEMO') return raw;
  } catch {
    // Ignore storage restrictions
  }
  return 'DEMO';
}

function readStoredSimulationRunning(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(DEMO_RUNNING_STORAGE_KEY);
    if (raw === 'false') return false;
  } catch {
    // Ignore storage restrictions
  }
  return true;
}

let currentOperatingMode: OperatingMode = readStoredOperatingMode();

export function getOperatingMode(): OperatingMode {
  return currentOperatingMode;
}

export function setGlobalOperatingMode(nextMode: OperatingMode): void {
  currentOperatingMode = nextMode;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(OPERATING_MODE_STORAGE_KEY, nextMode);
    } catch {
      // Ignore storage restrictions
    }
  }
  modeListeners.forEach((listener) => listener(nextMode));
}

export function subscribeOperatingMode(listener: ModeListener): () => void {
  modeListeners.add(listener);
  return () => {
    modeListeners.delete(listener);
  };
}

interface OperatingModeContextValue {
  mode: OperatingMode;
  isDemoMode: boolean;
  isLiveMode: boolean;
  simulationRunning: boolean;
  setMode: (mode: OperatingMode) => void;
  setSimulationRunning: (running: boolean) => void;
  toggleSimulationRunning: () => void;
}

const OperatingModeContext = createContext<OperatingModeContextValue>({
  mode: 'DEMO',
  isDemoMode: true,
  isLiveMode: false,
  simulationRunning: true,
  setMode: () => {},
  setSimulationRunning: () => {},
  toggleSimulationRunning: () => {},
});

export function OperatingModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<OperatingMode>(() => getOperatingMode());
  const [simulationRunning, setSimulationRunningState] = useState<boolean>(() => readStoredSimulationRunning());

  useEffect(() => {
    return subscribeOperatingMode((next) => {
      setModeState(next);
    });
  }, []);

  const setMode = useCallback((nextMode: OperatingMode) => {
    setGlobalOperatingMode(nextMode);
  }, []);

  const setSimulationRunning = useCallback((running: boolean) => {
    setSimulationRunningState(running);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(DEMO_RUNNING_STORAGE_KEY, running ? 'true' : 'false');
      } catch {
        // Ignore storage restrictions
      }
    }
  }, []);

  const toggleSimulationRunning = useCallback(() => {
    setSimulationRunning(!simulationRunning);
  }, [simulationRunning, setSimulationRunning]);

  return (
    <OperatingModeContext.Provider
      value={{
        mode,
        isDemoMode: mode === 'DEMO',
        isLiveMode: mode === 'LIVE',
        simulationRunning,
        setMode,
        setSimulationRunning,
        toggleSimulationRunning,
      }}
    >
      {children}
    </OperatingModeContext.Provider>
  );
}

export function useOperatingMode(): OperatingModeContextValue {
  return useContext(OperatingModeContext);
}
