import { create } from 'zustand';

export type Vote = 1 | -1;

/** Dummy up/down votes: in memory only, so they reset when the app reloads. Nothing is sent to the backend. */
interface VotesState {
  votes: Record<string, Vote>;
  vote: (key: string, dir: Vote) => void;
}

export const useVotes = create<VotesState>((set) => ({
  votes: {},
  vote: (key, dir) =>
    set((s) => {
      const votes = { ...s.votes };
      // Tap again to remove; the other arrow flips.
      if (votes[key] === dir) delete votes[key];
      else votes[key] = dir;
      return { votes };
    }),
}));

/** A small, fixed, random-looking starting score (3–48) derived from an id. */
export function seedScore(id: string): number {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return 3 + (h % 46);
}
