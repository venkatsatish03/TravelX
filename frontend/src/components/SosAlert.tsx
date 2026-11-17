import { Linking, Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './Icon';
import { T } from './T';
import { colors } from '../theme';
import { useLiveStore } from '../store/liveSync';
import { useFamilyStore } from '../store/family';
import { agoText, mapsLink, secondsSince } from '../lib/live';

/** Full-screen alert for circle members when a traveller they follow sends an SOS check-in. */
export function SosAlert() {
  const insets = useSafeAreaInsets();
  const alert = useLiveStore((s) => s.sosAlert);
  const last = useLiveStore((s) => (alert ? s.last[alert.tripId] : undefined));
  const following = useFamilyStore((s) => s.following);
  if (!alert) return null;

  const traveller = following.find((f) => f.trip.id === alert.tripId)?.circle?.travellers.find((t) => t.name === alert.name);
  const entry = last?.find((e) => e.userId === traveller?.userId);
  const point = entry?.shared ? entry.point : null;

  const close = () => {
    const live = useLiveStore.getState();
    void live.markSeen(alert.tripId, alert.checkinId).catch(() => undefined);
    live.dismissSos();
  };

  return (
    <Modal visible animationType="fade" onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: colors.coral, paddingTop: insets.top + 40, paddingHorizontal: 24, paddingBottom: insets.bottom + 24, justifyContent: 'space-between' }}>
        <View style={{ gap: 14, alignItems: 'center' }}>
          <Icon name="warn" color={colors.onCoral} size={56} strokeWidth={2.2} />
          <T w="d7" size={30} color={colors.onCoral} numberOfLines={3} adjustsFontSizeToFit minimumFontScale={0.7} style={{ textAlign: 'center' }}>
            SOS from {alert.name}
          </T>
          <T size={15} color={colors.onCoral} style={{ textAlign: 'center' }}>
            Sent {agoText(secondsSince(alert.capturedAt))}
          </T>
          <T size={14} color={colors.onCoral} style={{ textAlign: 'center' }}>
            {point ? `Last known location ${agoText(secondsSince(point.capturedAt))}` : 'No shared location for this alert.'}
          </T>
        </View>

        <View style={{ gap: 12 }}>
          {traveller?.phone ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => Linking.openURL(`tel:${traveller.phone}`).catch(() => undefined)}
              style={{ height: 56, borderRadius: 28, backgroundColor: colors.onCoral, alignItems: 'center', justifyContent: 'center' }}
            >
              <T w="b8" size={16} color={colors.coral} numberOfLines={1} style={{ paddingHorizontal: 16 }}>Call {alert.name}</T>
            </Pressable>
          ) : null}
          {point ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => Linking.openURL(mapsLink(point.lat, point.lng)).catch(() => undefined)}
              style={{ height: 52, borderRadius: 26, borderWidth: 2, borderColor: colors.onCoral, alignItems: 'center', justifyContent: 'center' }}
            >
              <T w="b8" size={15} color={colors.onCoral}>Open location in Maps</T>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" onPress={close} style={{ height: 48, alignItems: 'center', justifyContent: 'center' }}>
            <T w="b7" size={15} color={colors.onCoral}>Dismiss</T>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
