import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface DevToolsState {
  simulateDelay: boolean;
  toggleSimulateDelay: () => void;
}

export const useDevTools = create<DevToolsState>()(
  persist(
    (set) => ({
      simulateDelay: false,
      toggleSimulateDelay: () => set((s) => ({ simulateDelay: !s.simulateDelay })),
    }),
    { name: 'tavira-dev-tools', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
