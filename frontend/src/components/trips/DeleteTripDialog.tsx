import { useEffect, useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { useTripLifecycle } from '../../store/tripLifecycle';
import { colors, tint } from '../../theme';
import { Icon } from '../Icon';
import { T } from '../T';

export function deleteTitle(draft: boolean, destination: string | null): string {
  if (draft) return 'Delete this draft?';
  return destination ? `Delete your trip to ${destination}?` : 'Delete this trip?';
}

export function bookingsWarning(n: number): string | null {
  if (n <= 0) return null;
  return `You have ${n} ${n === 1 ? 'booking' : 'bookings'} with PNRs; cancel them with the provider, Tavira can't cancel them.`;
}

/** The delete confirmation, opened by useTripLifecycle.askDelete. */
export function DeleteTripDialog() {
  const req = useTripLifecycle((s) => s.confirmDelete);
  const [unpublish, setUnpublish] = useState(false);
  useEffect(() => setUnpublish(false), [req?.trip.id]);

  const close = () => useTripLifecycle.getState().cancelDelete();
  const warning = req && !req.draft ? bookingsWarning(req.bookingsWithPnr) : null;

  return (
    <Modal visible={req !== null} transparent animationType="fade" onRequestClose={close}>
      <Pressable onPress={close} style={{ flex: 1, backgroundColor: 'rgba(28,25,23,0.45)', justifyContent: 'center', padding: 24 }}>
        <Pressable onPress={() => undefined} style={{ backgroundColor: colors.surface, borderRadius: 22, padding: 20, gap: 12 }}>
          {req ? (
            <>
              <T w="d7" size={18} color={colors.ink}>
                {deleteTitle(req.draft, req.destination)}
              </T>
              {!req.draft ? (
                <T size={13.5} color={colors.muted} style={{ lineHeight: 19 }}>
                  Your family circle will lose access.
                </T>
              ) : null}
              {warning ? (
                <View style={{ flexDirection: 'row', gap: 8, backgroundColor: colors.warnBg, borderRadius: 12, padding: 12 }}>
                  <Icon name="warn" color={colors.warnFg} size={15} />
                  <T size={12.5} color={colors.warnFg} style={{ flex: 1, lineHeight: 18 }}>
                    {warning}
                  </T>
                </View>
              ) : null}
              {!req.draft && req.communityPublished ? (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: unpublish }}
                  onPress={() => setUnpublish((v) => !v)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}
                >
                  <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.marigold, backgroundColor: unpublish ? colors.marigold : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                    {unpublish ? <Icon name="check" color={colors.onMarigold} size={14} strokeWidth={3} /> : null}
                  </View>
                  <T size={13.5} color={colors.ink}>
                    Also remove it from Community
                  </T>
                </Pressable>
              ) : null}
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={close}
                  style={({ pressed }) => ({ flex: 1, height: 46, borderRadius: 23, borderWidth: 1, borderColor: colors.line, backgroundColor: pressed ? colors.surface2 : colors.surface, alignItems: 'center', justifyContent: 'center' })}
                >
                  <T w="b8" size={14} color={colors.ink}>
                    Cancel
                  </T>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void useTripLifecycle.getState().deleteTrip(unpublish)}
                  style={({ pressed }) => ({ flex: 1, height: 46, borderRadius: 23, backgroundColor: pressed ? colors.darkBrown : tint(colors.coral, 1), alignItems: 'center', justifyContent: 'center' })}
                >
                  <T w="b8" size={14} color={colors.onCoral}>
                    Delete
                  </T>
                </Pressable>
              </View>
            </>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
