import { Alert } from 'react-native';
import type { TripListItem } from '../../api/client';
import { useTripLifecycle } from '../../store/tripLifecycle';

/** The "⋯" menu of a trip: Delete for the owner, Leave trip for everyone else. */
export function openTripMenu(trip: TripListItem, opts: { name: string; destination?: string | null; draft?: boolean; onDeleted?: () => void }) {
  const lifecycle = useTripLifecycle.getState();
  if (trip.isOwner === false || trip.role === 'circle') {
    Alert.alert(opts.name, undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave this trip',
        style: 'destructive',
        onPress: () =>
          Alert.alert('Leave this trip?', 'You’ll stop following it and lose access.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Leave', style: 'destructive', onPress: () => void lifecycle.leave(trip).then(() => opts.onDeleted?.()) },
          ]),
      },
    ]);
    return;
  }
  Alert.alert(opts.name, undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: opts.draft ? 'Delete draft' : 'Delete trip', style: 'destructive', onPress: () => void lifecycle.askDelete(trip, { destination: opts.destination, draft: opts.draft, onDeleted: opts.onDeleted }) },
  ]);
}
