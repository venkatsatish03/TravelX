import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import type { TripListItem } from '../../api/client';
import { isFinished, saidNotYet, tripHasEnded, useTripLifecycle } from '../../store/tripLifecycle';
import { colors, tint } from '../../theme';
import { Icon } from '../Icon';
import { T } from '../T';

export function finishConfirmText(destination: string | null): string {
  return `Mark your trip${destination ? ` to ${destination}` : ''} as finished? It'll be added to your travel map.`;
}

/** Asks to confirm, then marks the trip finished. */
export function confirmFinish(tripId: string, destination: string | null, onError: (message: string) => void) {
  Alert.alert('Finished this trip?', finishConfirmText(destination), [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Finished',
      onPress: () =>
        void useTripLifecycle
          .getState()
          .finish(tripId)
          .then((res) => !res.ok && onError(res.message ?? 'Could not finish this trip')),
    },
  ]);
}

/** "Did you finish your trip to <destination>?" once the journey's last stage has ended. */
export function FinishPrompt({ trip, endAt, destination }: { trip: TripListItem; endAt: string | null | undefined; destination: string | null }) {
  const notYet = useTripLifecycle((s) => saidNotYet(s.notYet[trip.id]));
  const [busy, setBusy] = useState(false);
  if (trip.role !== 'traveller' || isFinished(trip) || notYet || !tripHasEnded(endAt)) return null;

  const yes = async () => {
    setBusy(true);
    const res = await useTripLifecycle.getState().finish(trip.id);
    setBusy(false);
    if (!res.ok) useTripLifecycle.getState().showSnack(res.message ?? 'Could not finish this trip', { error: true });
  };

  return (
    <View style={{ backgroundColor: tint(colors.marigold, 0.08), borderRadius: 20, borderWidth: 1, borderColor: colors.selectedLine, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="check" color={colors.marigold} size={18} strokeWidth={2.5} />
        <T w="b8" size={15} color={colors.ink} style={{ flex: 1, minWidth: 0 }}>
          {`Did you finish your trip${destination ? ` to ${destination}` : ''}?`}
        </T>
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => void yes()}
          style={({ pressed }) => ({ flex: 1, height: 42, borderRadius: 21, backgroundColor: pressed ? colors.darkBrown : colors.marigold, alignItems: 'center', justifyContent: 'center' })}
        >
          <T w="b8" size={13.5} color={colors.onMarigold}>
            {busy ? 'Saving…' : 'Yes'}
          </T>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => useTripLifecycle.getState().dismissFinishPrompt(trip.id)}
          style={({ pressed }) => ({ flex: 1, height: 42, borderRadius: 21, borderWidth: 1, borderColor: colors.line, backgroundColor: pressed ? colors.surface2 : colors.surface, alignItems: 'center', justifyContent: 'center' })}
        >
          <T w="b8" size={13.5} color={colors.ink}>
            Not yet
          </T>
        </Pressable>
      </View>
    </View>
  );
}
