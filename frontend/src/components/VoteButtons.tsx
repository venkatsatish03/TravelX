import { Pressable, View } from 'react-native';
import { useVotes, type Vote } from '../store/votes';
import { colors, tint } from '../theme';
import { Icon } from './Icon';
import { T } from './T';

/** ▲ score ▼ — dummy votes held in local memory only. */
export function VoteButtons({ id, score, compact }: { id: string; score: number; compact?: boolean }) {
  const mine = useVotes((s) => s.votes[id]);
  const vote = useVotes((s) => s.vote);
  const size = compact ? 26 : 30;
  const arrow = (dir: Vote) => {
    const on = mine === dir;
    const hue = dir === 1 ? colors.marigold : colors.coral;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={dir === 1 ? 'Upvote' : 'Downvote'}
        accessibilityState={{ selected: on }}
        hitSlop={6}
        onPress={() => vote(id, dir)}
        style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? tint(hue, 0.16) : 'transparent' }}
      >
        <Icon name={dir === 1 ? 'up' : 'down'} color={on ? hue : colors.muted} size={compact ? 13 : 15} strokeWidth={on ? 2.6 : 2} />
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 18, borderWidth: 1, borderColor: mine ? tint(mine === 1 ? colors.marigold : colors.coral, 0.4) : colors.line, backgroundColor: colors.surface, paddingHorizontal: 2 }}>
      {arrow(1)}
      <T w="b8" size={compact ? 12 : 13} color={mine === 1 ? colors.marigold : mine === -1 ? colors.coral : colors.ink} style={{ minWidth: 18, textAlign: 'center' }}>
        {String(score + (mine ?? 0))}
      </T>
      {arrow(-1)}
    </View>
  );
}
