import { Pressable, View } from 'react-native';
import { Pill } from './Pill';
import { T } from './T';
import { colors, formatINR, tint } from '../theme';
import type { TransportOption } from '../api/types';

type Card = Pick<TransportOption, 'id' | 'name' | 'amount' | 'depart' | 'arrive' | 'duration' | 'from' | 'tag' | 'tone' | 'note'>;

const toneOn = { ok: [tint(colors.mint, 0.22), colors.green], wait: [tint(colors.marigold, 0.22), '#8A5A00'], risk: [tint(colors.coral, 0.24), '#A33A22'] } as const;
const toneOff = { ok: [tint(colors.mint, 0.16), colors.mint], wait: [tint(colors.marigold, 0.16), colors.marigold], risk: [tint(colors.coral, 0.16), colors.coral] } as const;

export function OptionCard({ card, selected, onPress }: { card: Card; selected: boolean; onPress: () => void }) {
  const ink = colors.cream;
  const sub = colors.muted;
  const line = selected ? colors.marigold : colors.line;
  const [tagBg, tagFg] = (selected ? toneOn : toneOff)[card.tone];
  const noteColor = card.tone === 'risk' ? colors.coral : sub;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        borderRadius: 20,
        paddingVertical: 14,
        paddingHorizontal: 16,
        gap: 9,
        backgroundColor: selected ? colors.surface2 : colors.surface,
        borderWidth: 1,
        borderColor: selected ? colors.marigold : colors.line,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <T w="b7" size={15} color={ink} numberOfLines={2} style={{ flex: 1, minWidth: 0, lineHeight: 21 }}>{card.name}</T>
        <T w="d7" size={18} color={selected ? colors.marigold : colors.cream} numberOfLines={1} style={{ flexShrink: 0, lineHeight: 21 }}>{formatINR(card.amount)}</T>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <T w="d7" size={20} color={ink} style={{ flexShrink: 0 }}>{card.depart}</T>
        <View style={{ flex: 1, height: 0, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: line }} />
        <T size={12} color={sub} numberOfLines={1} style={{ flexShrink: 1 }}>{card.duration}</T>
        <View style={{ flex: 1, height: 0, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: line }} />
        <T w="d7" size={20} color={ink} style={{ flexShrink: 0 }}>{card.arrive}</T>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <T size={12} color={sub} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>{card.from}</T>
        <Pill label={card.tag} bg={tagBg} fg={tagFg} size={11} radius={6} px={8} py={3} />
      </View>
      <T w="b6" size={12} color={noteColor}>{card.note}</T>
    </Pressable>
  );
}
