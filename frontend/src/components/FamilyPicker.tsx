import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './Icon';
import { PrimaryButton } from './PrimaryButton';
import { T } from './T';
import { isFullMember, travellerTrip, useFamilyStore, type FamilyMember } from '../store/family';
import { inviteFromContact } from '../lib/circleInvite';
import { colors, tint } from '../theme';

interface Props {
  visible: boolean;
  onClose: () => void;
  onSend: (selected: FamilyMember[]) => void;
}

export function FamilyPicker({ visible, onClose, onSend }: Props) {
  const insets = useSafeAreaInsets();
  const { circle, trips, selectedTripId } = useFamilyStore();
  const hasTrip = Boolean(travellerTrip(trips, selectedTripId, useFamilyStore.getState().plans));
  // Real circle members of the user's trip (invited or accepted) with a phone to text.
  const members: FamilyMember[] = (circle?.members ?? [])
    .filter(isFullMember)
    .filter((m) => m.inviteStatus !== 'removed')
    .map((m) => ({ id: m.id, name: m.name, phone: m.phone }));
  const hasMembers = members.length > 0;

  const handleChooseInMessages = () => {
    onClose();
    onSend([]);
  };

  const handleSend = () => {
    if (!hasMembers) return;
    onSend(members);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: tint(colors.bg, 0.55), justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={onClose} />
        <View
          style={{
            backgroundColor: colors.surface,
            borderTopLeftRadius: 32,
            borderTopRightRadius: 32,
            paddingTop: 14,
            paddingHorizontal: 24,
            paddingBottom: insets.bottom + 20,
            gap: 16,
            maxHeight: '80%',
            borderTopWidth: 1,
            borderColor: colors.line,
          }}
        >
          <View style={{ alignSelf: 'center', width: 44, height: 4, borderRadius: 2, backgroundColor: colors.line }} />

          <View style={{ gap: 4 }}>
            <T w="d7" size={24} color={colors.ink} numberOfLines={1}>Choose family</T>
            <T size={13} color={colors.inkMuted} numberOfLines={2}>Pick contacts to receive your location and trip updates</T>
          </View>

          <View style={{ gap: 8 }}>
            {hasTrip ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add family member"
              onPress={() => void inviteFromContact()}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                height: 48,
                borderRadius: 20,
                borderWidth: 1.5,
                borderColor: colors.ink,
                backgroundColor: 'transparent',
                paddingHorizontal: 16,
              }}
            >
              <Icon name="people" color={colors.ink} size={18} strokeWidth={2.2} />
              <T w="b7" size={14} color={colors.ink} numberOfLines={1} style={{ flexShrink: 1 }}>Add family member</T>
            </Pressable>
            ) : (
              <T size={13} color={colors.inkMuted} style={{ textAlign: 'center', paddingVertical: 6 }}>
                Plan a trip first to invite family
              </T>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose in Messages instead"
              onPress={handleChooseInMessages}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                height: 48,
                borderRadius: 20,
                borderWidth: 1.5,
                borderColor: colors.sandLine,
                backgroundColor: 'transparent',
                paddingHorizontal: 16,
              }}
            >
              <Icon name="message" color={colors.ink} size={18} />
              <T w="b7" size={14} color={colors.ink} numberOfLines={1} style={{ flexShrink: 1 }}>Choose in Messages instead</T>
            </Pressable>
          </View>

          {members.length === 0 ? (
            <View style={{ paddingVertical: 24, paddingHorizontal: 12 }}>
              <T size={14} color={colors.inkMuted} style={{ textAlign: 'center', lineHeight: 20 }}>
                No family in your circle yet. Tap above to pick from contacts.
              </T>
            </View>
          ) : (
            <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 8 }}>
              {members.map((m: FamilyMember) => (
                <View
                  key={m.id}
                  accessibilityRole="text"
                  accessibilityLabel={`${m.name}, ${m.phone}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: colors.sand,
                    borderRadius: 18,
                    paddingVertical: 12,
                    paddingHorizontal: 14,
                  }}
                >
                  <View style={{ flex: 1, gap: 2, minWidth: 0, marginRight: 8 }}>
                    <T w="b7" size={14} color={colors.ink} numberOfLines={1}>{m.name}</T>
                    <T size={12} color={colors.inkMuted} numberOfLines={1}>{m.phone}</T>
                  </View>
                </View>
              ))}
            </ScrollView>
          )}

          <View style={{ gap: 8 }}>
            <PrimaryButton
              label={hasMembers ? `Send to ${members.length}` : 'Send'}
              bg={hasMembers ? colors.bg : colors.sandLine}
              fg={hasMembers ? colors.marigold : colors.inkMuted}
              onPress={hasMembers ? handleSend : undefined}
            />
            <Pressable accessibilityRole="button" onPress={onClose} style={{ height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <T w="b6" size={15} color={colors.ink}>Cancel</T>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
