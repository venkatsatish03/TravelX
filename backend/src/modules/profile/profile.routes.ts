import type { FastifyInstance } from 'fastify';
import { PreferencesInput, PreferencesPatch } from '../../shared/contracts/preferences.js';
import { currentUser } from '../../shared/http.js';
import { completeOnboarding, getPreferences, patchPreferences, replacePreferences } from './profile.service.js';

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  app.get('/me/preferences', async (req) => getPreferences(currentUser(req).id));
  app.patch('/me/preferences', async (req) => patchPreferences(currentUser(req).id, PreferencesPatch.parse(req.body ?? {})));
  app.put('/me/preferences', async (req) => replacePreferences(currentUser(req).id, PreferencesInput.parse(req.body ?? {})));
  app.post('/me/onboarding/complete', async (req) => completeOnboarding(currentUser(req).id));
}
