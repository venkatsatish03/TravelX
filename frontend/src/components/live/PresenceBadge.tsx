import { useEffect } from 'react';
import { View } from 'react-native';
import { travellerStatus, type StatusTone, type TravellerStatus } from '../../lib/presenceText';
import { useNow } from '../../store/clock';
import { usePresence, type PresenceView } from '../../store/presence';
import { useSharingStore, useTripSharing } from '../../store/sharing';
import { colors } from '../../theme';
import { T } from '../T';

export { useNow };

export const toneColor = (tone: StatusTone) =>
  tone === 'online' ? colors.mint : tone === 'away' ? colors.muted : tone === 'offline' ? colors.offline : colors.muted;

/**
 * The traveller's status from live presence (presence.updated wins over the last circle fetch) and the trip's
 * location sharing, on the shared 30 s clock. Every screen that shows the traveller uses this.
 */
export function useTravellerStatus(tripId: string | null | undefined, userId: string | null | undefined, name: string, fallback?: PresenceView | null): TravellerStatus | null {
  const live = usePresence(tripId, userId);
  const sharing = useTripSharing(tripId ?? null);
  const now = useNow();
  useEffect(() => {
    if (tripId && !sharing.view && !sharing.loading) void useSharingStore.getState().load(tripId);
  }, [tripId, sharing.view, sharing.loading]);
  if (!tripId || !userId) return null;
  const view = sharing.view;
  const share = view ? (view.enabled && view.userId === userId ? { enabled: true, capturedAt: view.point?.capturedAt ?? null } : { enabled: false, capturedAt: null }) : null;
  return travellerStatus(name, live ?? fallback ?? null, share, now);
}

/** Dot + headline ("Online", "Away · last seen 13:20", "Offline · last seen 13:20"), optional secondary line. */
export function StatusLine({ status, showDetail = true }: { status: TravellerStatus; showDetail?: boolean }) {
  const color = toneColor(status.tone);
  return (
    <View style={{ gap: 2 }}>
      <View accessibilityLabel={status.headline} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
        <T w="b7" size={11.5} color={status.tone === 'none' ? colors.muted : color} numberOfLines={1} style={{ flexShrink: 1 }}>
          {status.headline}
        </T>
      </View>
      {showDetail && status.detail ? (
        <T size={12} color={colors.muted} numberOfLines={1}>
          {status.detail}
        </T>
      ) : null}
    </View>
  );
}

export function PresenceBadge({ tripId, userId, name = 'Traveller', fallback }: { tripId: string; userId: string; name?: string; fallback?: PresenceView | null }) {
  const status = useTravellerStatus(tripId, userId, name, fallback);
  return status ? <StatusLine status={status} /> : null;
}
