import { Pressable, View } from 'react-native';
import { countComments, timeAgo, type MockDiscussion } from '../../data/mockDiscussions';
import { colors, tint } from '../../theme';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { T } from '../T';
import { VoteButtons } from '../VoteButtons';

export function Tags({ tags }: { tags: string[] }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {tags.map((t) => (
        <View key={t} style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: tint(colors.marigold, 0.1) }}>
          <T w="b8" size={11} color={colors.marigold}>
            {t}
          </T>
        </View>
      ))}
    </View>
  );
}

export function AuthorLine({ name, hoursAgo, size = 28 }: { name: string; hoursAgo: number; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Avatar name={name} size={size} />
      <T w="b8" size={12.5} color={colors.ink} numberOfLines={1} style={{ flexShrink: 1 }}>
        {name}
      </T>
      <T size={12} color={colors.muted}>
        {`· ${timeAgo(hoursAgo)}`}
      </T>
    </View>
  );
}

export function DiscussionCard({ post, onPress }: { post: MockDiscussion; onPress: () => void }) {
  const comments = countComments(post.comments);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${post.title}`}
      onPress={onPress}
      style={({ pressed }) => ({ backgroundColor: pressed ? colors.surface2 : colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 10 })}
    >
      <AuthorLine name={post.author} hoursAgo={post.hoursAgo} />
      <View style={{ gap: 4 }}>
        <T w="d7" size={17} color={colors.ink}>
          {post.title}
        </T>
        <T size={13} color={colors.muted} numberOfLines={2} style={{ lineHeight: 19 }}>
          {post.body}
        </T>
      </View>
      <Tags tags={post.tags} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <VoteButtons id={post.id} score={post.score} compact />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon name="message" color={colors.muted} size={14} />
          <T w="b6" size={12} color={colors.muted}>
            {`${comments} ${comments === 1 ? 'comment' : 'comments'}`}
          </T>
        </View>
      </View>
    </Pressable>
  );
}
