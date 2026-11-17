import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { tabBarSpace } from '../../src/components/TabBar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../src/api/client';
import type { CommunityGroup, CommunitySearchQuery, CommunityTripSummary, Season } from '../../src/api/types';
import { GROUPS, SEASONS, TripSummaryCard } from '../../src/components/community/TripSummaryCard';
import { DiscussionCard } from '../../src/components/community/DiscussionCard';
import { Icon } from '../../src/components/Icon';
import { Toast, useToast } from '../../src/components/Toast';
import { MOCK_DISCUSSIONS } from '../../src/data/mockDiscussions';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { T } from '../../src/components/T';
import { actionFailure } from '../../src/lib/runFailure';
import { colors, fonts, tint } from '../../src/theme';
import { KeyboardScroll } from '../../src/components/KeyboardScroll';

type Tab = 'trips' | 'discussions';

const TRANSPORT = { train: 'Train', flight: 'Flight', road: 'Road' } as const;
const DAYS = [3, 5, 7] as const;

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{ height: 34, paddingHorizontal: 13, borderRadius: 17, justifyContent: 'center', borderWidth: 1, borderColor: on ? colors.selectedLine : colors.line, backgroundColor: on ? tint(colors.marigold, 0.1) : colors.surface }}
    >
      <T w={on ? 'b8' : 'b6'} size={12.5} color={on ? colors.marigold : colors.ink}>
        {label}
      </T>
    </Pressable>
  );
}

function Filters({ query, setQuery }: { query: CommunitySearchQuery; setQuery: (q: CommunitySearchQuery) => void }) {
  const toggle = <K extends keyof CommunitySearchQuery>(key: K, value: CommunitySearchQuery[K]) =>
    setQuery({ ...query, [key]: query[key] === value ? undefined : value });
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {(Object.keys(TRANSPORT) as (keyof typeof TRANSPORT)[]).map((k) => (
        <Chip key={k} label={TRANSPORT[k]} on={query.transport === k} onPress={() => toggle('transport', k)} />
      ))}
      {(Object.keys(GROUPS) as CommunityGroup[]).map((k) => (
        <Chip key={k} label={GROUPS[k]} on={query.group === k} onPress={() => toggle('group', k)} />
      ))}
      {DAYS.map((d) => (
        <Chip key={d} label={`≤ ${d} days`} on={query.maxDays === d} onPress={() => toggle('maxDays', d)} />
      ))}
      {(Object.keys(SEASONS) as Season[]).map((k) => (
        <Chip key={k} label={SEASONS[k]} on={query.season === k} onPress={() => toggle('season', k)} />
      ))}
    </ScrollView>
  );
}

function SharedTrips() {
  const [text, setText] = useState('');
  const [query, setQuery] = useState<CommunitySearchQuery>({});
  const [results, setResults] = useState<CommunityTripSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  const search = useCallback(async (q: CommunitySearchQuery, after?: string) => {
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.searchCommunity({ ...q, cursor: after });
      if (id !== seq.current) return;
      setResults((prev) => (after && prev ? [...prev, ...res.results] : res.results));
      setCursor(res.nextCursor);
    } catch (e) {
      if (id === seq.current) setError(actionFailure(e));
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void search({ ...query, q: text.trim() || undefined }), 300);
    return () => clearTimeout(timer);
  }, [query, text, search]);

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 46, borderRadius: 23, backgroundColor: colors.surface, paddingHorizontal: 14, borderWidth: 1, borderColor: colors.line }}>
        <Icon name="search" color={colors.muted} size={16} />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Search shared trips by place or idea"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Search shared trips"
          returnKeyType="search"
          style={{ flex: 1, color: colors.ink, fontFamily: fonts.b5, fontSize: 13.5, paddingVertical: 0 }}
        />
        {text ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setText('')}>
            <Icon name="close" color={colors.muted} size={14} />
          </Pressable>
        ) : null}
      </View>
      <Filters query={query} setQuery={setQuery} />

      {error ? (
        <View style={{ gap: 10 }}>
          <T size={13.5} color={colors.coral}>
            {error}
          </T>
          <PrimaryButton label="Try again" onPress={() => void search({ ...query, q: text.trim() || undefined })} />
        </View>
      ) : results === null ? (
        <ActivityIndicator color={colors.marigold} style={{ marginTop: 20 }} />
      ) : results.length === 0 ? (
        <View style={{ backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 22, gap: 6, alignItems: 'center' }}>
          <T w="b8" size={15} color={colors.ink}>
            No shared trips match yet
          </T>
          <T size={12.5} color={colors.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
            Travellers share their trips from the journey screen. Try fewer filters, or share one of yours.
          </T>
        </View>
      ) : (
        <>
          {results.map((trip) => (
            <TripSummaryCard key={trip.id} trip={trip} onPress={() => router.push({ pathname: '/community/[cid]', params: { cid: trip.id } })} />
          ))}
          {cursor ? (
            <PrimaryButton label="Show more" loading={loading} onPress={() => void search({ ...query, q: text.trim() || undefined }, cursor)} />
          ) : null}
        </>
      )}
    </View>
  );
}

type Sort = 'top' | 'new';

function Discussions({ comingSoon }: { comingSoon: () => void }) {
  const [sort, setSort] = useState<Sort>('top');
  const posts = useMemo(
    () => [...MOCK_DISCUSSIONS].sort((a, b) => (sort === 'top' ? b.score - a.score : a.hoursAgo - b.hoursAgo)),
    [sort],
  );
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Chip label="Top" on={sort === 'top'} onPress={() => setSort('top')} />
        <Chip label="New" on={sort === 'new'} onPress={() => setSort('new')} />
        <View style={{ flex: 1 }} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New post"
          onPress={comingSoon}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 5, height: 34, paddingHorizontal: 13, borderRadius: 17, backgroundColor: pressed ? tint(colors.marigold, 0.8) : colors.marigold })}
        >
          <Icon name="plus" color={colors.white} size={14} strokeWidth={2.5} />
          <T w="b8" size={12.5} color={colors.white}>
            New post
          </T>
        </Pressable>
      </View>
      {posts.map((post) => (
        <DiscussionCard key={post.id} post={post} onPress={() => router.push({ pathname: '/discussion/[id]', params: { id: post.id } })} />
      ))}
    </View>
  );
}

export default function CommunityScreen() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('trips');
  const { toast, show } = useToast();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <KeyboardScroll
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 14, paddingHorizontal: 16, paddingBottom: tabBarSpace(insets.bottom), gap: 14 }}
      showsVerticalScrollIndicator={false}
    >
      <View style={{ gap: 2 }}>
        <T w="b8" size={12.5} color={colors.marigold} style={{ letterSpacing: 0.5 }}>
          TAVIRA COMMUNITY
        </T>
        <T w="d7" size={22} color={colors.ink}>
          Real trips, ready to reuse
        </T>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Chip label="Shared trips" on={tab === 'trips'} onPress={() => setTab('trips')} />
        <Chip label="Discussions" on={tab === 'discussions'} onPress={() => setTab('discussions')} />
      </View>
      {tab === 'trips' ? <SharedTrips /> : <Discussions comingSoon={() => show('Discussions are coming soon')} />}
    </KeyboardScroll>
    <Toast toast={toast} />
    </View>
  );
}
