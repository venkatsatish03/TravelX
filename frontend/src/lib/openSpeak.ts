import { router } from 'expo-router';

export function openSpeak(options: { tripId?: string | null; prefill?: string } = {}) {
  const params: Record<string, string> = {};
  if (options.tripId) params.tripId = options.tripId;
  if (options.prefill) params.prefill = options.prefill;
  router.push({ pathname: '/speak', params });
}
