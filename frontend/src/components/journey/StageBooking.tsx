import { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, TextInput, View } from 'react-native';
import type { JourneyStage } from '../../api/types';
import { bookLabel } from '../../lib/journeyStages';
import type { StageBooking as Booking } from '../../store/journey';
import { colors, fonts, formatINR } from '../../theme';
import { T } from '../T';

interface Props {
  stage: JourneyStage;
  booking: Booking | undefined;
  offline?: boolean;
  onBook: () => Promise<{ ok: boolean; url?: string | null }>;
  onSave: (ref: string) => Promise<boolean>;
}

const REF = /^[A-Za-z0-9 /-]{4,40}$/;

export function StageBooking({ stage, booking, offline = false, onBook, onSave }: Props) {
  const [ref, setRef] = useState('');
  const [working, setWorking] = useState<'book' | 'save' | null>(null);
  const [selfBook, setSelfBook] = useState(false);
  if (booking?.status === 'confirmed') return null;

  const handleBook = async () => {
    setWorking('book');
    const res = await onBook();
    setWorking(null);
    if (!res.ok) return;
    if (res.url) void Linking.openURL(res.url).catch(() => undefined);
    else setSelfBook(true);
  };

  const canSave = !offline && REF.test(ref.trim()) && working === null;
  const save = async () => {
    if (offline) {
      await onSave(ref);
      return;
    }
    if (!canSave) return;
    setWorking('save');
    const ok = await onSave(ref);
    setWorking(null);
    if (ok) setRef('');
  };

  const started = booking?.status === 'handoff';

  return (
    <View style={{ marginTop: 12, gap: 8 }}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={bookLabel(stage).replace(' ↗', '')}
        accessibilityState={{ busy: working === 'book', disabled: offline }}
        disabled={working !== null}
        onPress={() => void handleBook()}
        style={({ pressed }) => ({
          alignSelf: 'flex-start',
          maxWidth: '100%',
          height: 34,
          paddingHorizontal: 14,
          borderRadius: 17,
          borderWidth: 1,
          borderColor: offline ? colors.line : colors.selectedLine,
          backgroundColor: pressed ? colors.surface2 : colors.surface,
          justifyContent: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
        })}
      >
        {working === 'book' ? <ActivityIndicator size="small" color={colors.marigold} /> : null}
        <T w="b8" size={12.5} color={offline ? colors.muted : colors.marigold} numberOfLines={1} style={{ flexShrink: 1 }}>
          {started ? `${bookLabel(stage).replace(' ↗', '')} again ↗` : bookLabel(stage)}
        </T>
      </Pressable>

      {selfBook || (started && !booking?.handoffUrl && stage.kind === 'stay') ? (
        <T size={12} color={colors.inkMuted} style={{ lineHeight: 17 }}>
          {`No booking link for this one. Book ${stage.title} (${formatINR(stage.amount)}) yourself, then add the reference here.`}
        </T>
      ) : null}

      {started ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput
            value={ref}
            onChangeText={setRef}
            placeholder="Add PNR / booking reference"
            placeholderTextColor={colors.muted}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={40}
            returnKeyType="done"
            onSubmitEditing={() => void save()}
            accessibilityLabel="PNR or booking reference"
            style={{
              flex: 1,
              minWidth: 0,
              height: 38,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: colors.bg,
              paddingHorizontal: 12,
              color: colors.ink,
              fontFamily: fonts.b6,
              fontSize: 13,
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save booking reference"
            accessibilityState={{ disabled: !canSave }}
            disabled={!canSave && !offline}
            onPress={() => void save()}
            style={({ pressed }) => ({
              flexShrink: 0,
              height: 38,
              paddingHorizontal: 16,
              borderRadius: 12,
              justifyContent: 'center',
              backgroundColor: !canSave ? colors.surface2 : pressed ? colors.darkBrown : colors.marigold,
            })}
          >
            {working === 'save' ? (
              <ActivityIndicator size="small" color={colors.onMarigold} />
            ) : (
              <T w="b8" size={12.5} color={canSave ? colors.onMarigold : colors.muted}>
                Save
              </T>
            )}
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
