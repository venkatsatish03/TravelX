import { useEffect } from 'react';
import { create } from 'zustand';

/** One app-wide clock ticking every 30 s, so every "N min ago" on screen moves together. */
const useClockStore = create<{ now: number }>(() => ({ now: Date.now() }));
let users = 0;
let timer: ReturnType<typeof setInterval> | null = null;

export function useNow(): number {
  useEffect(() => {
    users += 1;
    if (!timer) {
      useClockStore.setState({ now: Date.now() });
      timer = setInterval(() => useClockStore.setState({ now: Date.now() }), 30_000);
    }
    return () => {
      users -= 1;
      if (users === 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);
  return useClockStore((s) => s.now);
}
