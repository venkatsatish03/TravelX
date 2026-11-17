import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface HealLocationState {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

export const useHealLocation = create<HealLocationState>()(
  persist(
    (set) => ({
      enabled: true,
      setEnabled: (enabled) => set({ enabled }),
    }),
    { name: 'tavira-heal-location', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
