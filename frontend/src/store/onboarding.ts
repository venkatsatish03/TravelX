import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, clearSession, setSession, setSignedOutHandler } from '../api/client';
import { labelsFromBackend } from '../lib/preferences';
import { useFamilyStore } from './family';
import { useLiveStore } from './liveSync';
import { closeSocket } from '../api/socket';
import { clearSavedBundles } from '../lib/offlineKeys';
import { initialsOf } from '../lib/circle';
import { useSharingStore } from './sharing';
import type { AuthResponse } from '../api/types';

export interface UserProfile {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  avatarInitials: string;
}


/** The onboarding answers as the screens show them (labels). Saved to the backend as values, see lib/preferences. */
export interface TravelPreferences {
  // Q1 header: Where do you usually start your trips from? (free text, geocoded by the backend)
  homeCity: string;
  // Q1: What do you love on a trip? (multi)
  vibes: string[];
  // Q2: How do you like to travel? (multi)
  transitModes: string[];
  // Q3: Your usual train class (single)
  trainClass: string;
  // Q4: Budget style (single)
  budgetStyle: string;
  // Q5: Trip pace (single)
  tripPace: string;
  // Q6: Who do you usually travel with? (multi)
  companions: string[];
  // Q7: Food and stay preferences
  foodType: string;
  stayType: string;
}

export type OnboardingStep =
  | 'splash'
  | 'welcome'
  | 'auth'
  | 'preferences-intro'
  | 'question-1'
  | 'question-2'
  | 'question-3'
  | 'question-4'
  | 'question-5'
  | 'question-6'
  | 'question-7'
  | 'profile-ready'
  | 'meet-tavira'
  | 'home';

/** Nothing answered: no option is pre-selected. */
export const EMPTY_PREFERENCES: TravelPreferences = {
  homeCity: '',
  vibes: [],
  transitModes: [],
  trainClass: '',
  budgetStyle: '',
  tripPace: '',
  companions: [],
  foodType: '',
  stayType: '',
};

interface OnboardingState {
  isOnboarded: boolean;
  activeStep: OnboardingStep;
  user: UserProfile | null;
  preferences: TravelPreferences;

  // Actions
  setActiveStep: (step: OnboardingStep) => void;
  /** Stores the token from signup or login and the signed-in user. */
  signIn: (auth: AuthResponse) => Promise<void>;
  signOut: () => Promise<void>;
  updatePreferences: (updates: Partial<TravelPreferences>) => void;
  toggleVibe: (vibe: string) => void;
  toggleTransitMode: (mode: string) => void;
  toggleCompanion: (companion: string) => void;
  completeOnboarding: () => void;
  /** Retake: back into the questions with the current answers (reloaded from the backend there). */
  resetOnboarding: () => void;
  /** Replaces the local answers with the signed-in user's answers from GET /v1/me/preferences. */
  loadPreferences: () => Promise<void>;
}

export const useOnboardingStore = create<OnboardingState>()(
  persist(
    (set) => ({
      isOnboarded: false,
      activeStep: 'splash',
      user: null,
      preferences: EMPTY_PREFERENCES,

      setActiveStep: (activeStep) => set({ activeStep }),

      signIn: async (auth) => {
        await setSession(auth.accessToken);
        useFamilyStore.getState().reset();
        useLiveStore.getState().reset();
        useSharingStore.getState().reset();
        closeSocket();
        set({
          user: {
            id: auth.user.id,
            name: auth.user.name,
            email: auth.user.email,
            phone: auth.user.phone,
            avatarInitials: initialsOf(auth.user.name, auth.user.email),
          },
          isOnboarded: auth.onboardingComplete,
          activeStep: auth.onboardingComplete ? 'home' : 'preferences-intro',
          preferences: EMPTY_PREFERENCES,
        });
        await useOnboardingStore.getState().loadPreferences().catch(() => undefined);
      },

      signOut: async () => {
        await clearSession();
        await clearSavedBundles().catch(() => undefined);
        useFamilyStore.getState().reset();
        useLiveStore.getState().reset();
        useSharingStore.getState().reset();
        closeSocket();
        set({ user: null, isOnboarded: false, activeStep: 'welcome', preferences: EMPTY_PREFERENCES });
      },

      updatePreferences: (updates) =>
        set((state) => ({
          preferences: { ...state.preferences, ...updates },
        })),

      toggleVibe: (vibe) =>
        set((state) => {
          const current = state.preferences.vibes;
          const exists = current.includes(vibe);
          const updated = exists ? current.filter((v) => v !== vibe) : [...current, vibe];
          return { preferences: { ...state.preferences, vibes: updated } };
        }),

      toggleTransitMode: (mode) =>
        set((state) => {
          const current = state.preferences.transitModes;
          const exists = current.includes(mode);
          const updated = exists ? current.filter((m) => m !== mode) : [...current, mode];
          return { preferences: { ...state.preferences, transitModes: updated } };
        }),

      toggleCompanion: (companion) =>
        set((state) => {
          const current = state.preferences.companions;
          const exists = current.includes(companion);
          const updated = exists ? current.filter((c) => c !== companion) : [...current, companion];
          return { preferences: { ...state.preferences, companions: updated } };
        }),

      completeOnboarding: () => set({ isOnboarded: true, activeStep: 'home' }),

      resetOnboarding: () => set({ isOnboarded: false, activeStep: 'preferences-intro' }),

      loadPreferences: async () => {
        const view = await api.getPreferences();
        set({ preferences: labelsFromBackend(view.preferences) });
      },
    }),
    {
      name: 'tavira-onboarding-v2',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);

/** Drops the signed-in user locally (the token is already gone or rejected). */
export function forgetSignedInUser(): void {
  useFamilyStore.getState().reset();
        useLiveStore.getState().reset();
        useSharingStore.getState().reset();
        closeSocket();
  useOnboardingStore.setState({ user: null, isOnboarded: false, activeStep: 'welcome', preferences: EMPTY_PREFERENCES });
}

// A missing, expired or rejected token signs the user out (the API client calls this on a 401).
setSignedOutHandler(forgetSignedInUser);
