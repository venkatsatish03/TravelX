import { useEffect } from 'react';
import { api, ensureSession } from '../api/client';
import { forgetSignedInUser, useOnboardingStore } from '../store/onboarding';

/**
 * On app start, once the persisted store has loaded: a saved user without a stored token (or with a token
 * the backend rejects) is signed out. Offline, the saved session is kept.
 */
export function useSessionCheck(): void {
  useEffect(() => {
    const check = async () => {
      const { user } = useOnboardingStore.getState();
      if (!user) return;
      if (!user.id) {
        forgetSignedInUser();
        return;
      }
      try {
        await ensureSession();
      } catch {
        forgetSignedInUser();
        return;
      }
      // A 401 here signs the user out inside the API client; network errors keep the saved session.
      await api.me().catch(() => undefined);
      if (useOnboardingStore.getState().user) await useOnboardingStore.getState().loadPreferences().catch(() => undefined);
    };
    if (useOnboardingStore.persist.hasHydrated()) {
      void check();
      return undefined;
    }
    return useOnboardingStore.persist.onFinishHydration(() => void check());
  }, []);
}
