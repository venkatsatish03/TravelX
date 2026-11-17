import { Pressable, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthorLine, Tags } from '../../src/components/community/DiscussionCard';
import { IconButton } from '../../src/components/IconButton';
import { Icon } from '../../src/components/Icon';
import { KeyboardScroll } from '../../src/components/KeyboardScroll';
import { T } from '../../src/components/T';
import { Toast, useToast } from '../../src/components/Toast';
import { VoteButtons } from '../../src/components/VoteButtons';
import { countComments, findMockDiscussion, type MockComment } from '../../src/data/mockDiscussions';
import { colors } from '../../src/theme';

const COMING_SOON = 'Discussions are coming soon';

function Comment({ comment, reply, onReply }: { comment: MockComment; reply?: boolean; onReply: () => void }) {
  return (
    <View style={{ gap: 8, marginLeft: reply ? 22 : 0, paddingLeft: reply ? 12 : 0, borderLeftWidth: reply ? 2 : 0, borderLeftColor: colors.line }}>
      <AuthorLine name={comment.author} hoursAgo={comment.hoursAgo} size={reply ? 24 : 28} />
      <T size={13.5} color={colors.ink} style={{ lineHeight: 20 }}>
        {comment.body}
      </T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <VoteButtons id={comment.id} score={comment.score} compact />
        {!reply ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Reply to ${comment.author}`} hitSlop={6} onPress={onReply}>
            <T w="b8" size={12} color={colors.muted}>
              Reply
            </T>
          </Pressable>
        ) : null}
      </View>
      {comment.replies?.map((r) => <Comment key={r.id} comment={r} reply onReply={onReply} />)}
    </View>
  );
}

export default function DiscussionScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const post = findMockDiscussion(id);
  const { toast, show } = useToast();
  const comingSoon = () => show(COMING_SOON);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/community'));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardScroll
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: insets.bottom + 40, gap: 14 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconButton icon="back" label="Back" onPress={back} size={40} />
          <T w="b8" size={12.5} color={colors.marigold} style={{ letterSpacing: 0.5 }}>
            DISCUSSION
          </T>
        </View>
        {!post ? (
          <T size={13.5} color={colors.muted}>
            This discussion isn’t available.
          </T>
        ) : (
          <>
            <View style={{ backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 12 }}>
              <AuthorLine name={post.author} hoursAgo={post.hoursAgo} size={32} />
              <T w="d7" size={20} color={colors.ink}>
                {post.title}
              </T>
              <T size={14} color={colors.ink} style={{ lineHeight: 21 }}>
                {post.body}
              </T>
              <Tags tags={post.tags} />
              <VoteButtons id={post.id} score={post.score} />
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add a comment"
              onPress={comingSoon}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 46, borderRadius: 23, backgroundColor: colors.surface, paddingHorizontal: 14, borderWidth: 1, borderColor: colors.line }}
            >
              <T size={13.5} color={colors.muted} style={{ flex: 1 }}>
                Add a comment
              </T>
              <Icon name="arrow" color={colors.marigold} size={18} />
            </Pressable>

            <T w="b8" size={13} color={colors.muted} upper>
              {`${countComments(post.comments)} comments`}
            </T>
            <View style={{ gap: 18 }}>
              {post.comments.map((c) => (
                <Comment key={c.id} comment={c} onReply={comingSoon} />
              ))}
            </View>
          </>
        )}
      </KeyboardScroll>
      <Toast toast={toast} />
    </View>
  );
}
