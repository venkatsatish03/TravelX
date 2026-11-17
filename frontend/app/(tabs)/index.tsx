import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { tabBarSpace } from '../../src/components/TabBar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DestinationDetailModal } from '../../src/components/DestinationDetailModal';
import { Icon } from '../../src/components/Icon';
import { MascotMic } from '../../src/components/MascotMic';
import { T } from '../../src/components/T';
import {
  DESTINATIONS,
  scoreDestination,
  type Destination,
  type DestinationMatch,
} from '../../src/data/destinations';
import { useOnboardingStore } from '../../src/store/onboarding';
import { HomeTripCard } from '../../src/components/HomeTripCard';
import { openSpeak } from '../../src/lib/openSpeak';
import { OnboardingFlow } from '../../src/components/onboarding/OnboardingFlow';
import { colors, fonts } from '../../src/theme';
import { KeyboardScroll } from '../../src/components/KeyboardScroll';

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const isOnboarded = useOnboardingStore((s) => s.isOnboarded);
  const user = useOnboardingStore((s) => s.user);
  const preferences = useOnboardingStore((s) => s.preferences);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDestination, setSelectedDestination] = useState<Destination | null>(null);
  const [listening, setListening] = useState(false);
  const listenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (listenTimer.current) clearTimeout(listenTimer.current); }, []);

  // Show the mascot "listening" for a moment, then open the voice screen.
  const onAskVoice = () => {
    if (listening) return;
    setListening(true);
    listenTimer.current = setTimeout(() => {
      setListening(false);
      router.push('/speak');
    }, 900);
  };

  // Score destinations based on onboarding preferences
  const scoredAllDestinations = useMemo(() => {
    return DESTINATIONS.map((d) => scoreDestination(d, preferences)).sort(
      (a, b) => b.score - a.score
    );
  }, [preferences]);

  // Top curated matches for the Recommended section
  const topCuratedMatches = useMemo(() => {
    return scoredAllDestinations.slice(0, 6);
  }, [scoredAllDestinations]);

  // Filtered destinations when user searches
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return DESTINATIONS.filter((d) => {
      return (
        d.name.toLowerCase().includes(q) ||
        d.country.toLowerCase().includes(q) ||
        d.state.toLowerCase().includes(q) ||
        d.seasonName.toLowerCase().includes(q) ||
        d.bestMonths.toLowerCase().includes(q) ||
        d.tag.toLowerCase().includes(q) ||
        d.highlights.some((h) => h.toLowerCase().includes(q)) ||
        d.description.toLowerCase().includes(q)
      );
    });
  }, [searchQuery]);

  const handlePlanDestination = (dest: Destination) => openSpeak({ prefill: `Plan a trip to ${dest.name}` });

  if (!isOnboarded) {
    return <OnboardingFlow />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardScroll
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingHorizontal: 20,
          paddingBottom: tabBarSpace(insets.bottom),
          gap: 18,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* ======================================================== */}
        {/* 1. TOPBAR: Brand, Greeting & Profile Avatar */}
        {/* ======================================================== */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
            <Image
              source={require('../../assets/logo.png')}
              style={{ width: 38, height: 38, flexShrink: 0 }}
              resizeMode="contain"
              accessibilityLabel="Tavira Logo"
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="d7" size={22} color={colors.cream} style={{ letterSpacing: -0.3 }} numberOfLines={1}>
                Tavira
              </T>
              <T size={12} color={colors.muted} numberOfLines={1}>
                Hello, {user?.name ? user.name.split(' ')[0] : 'Explorer'}
              </T>
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0, marginLeft: 12 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View Traveler Profile"
              onPress={() => router.push('/profile')}
              style={{
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: colors.surface2,
                borderWidth: 1,
                borderColor: colors.line,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <T w="b8" size={13} color={colors.marigold} numberOfLines={1}>
                {user?.avatarInitials || 'T'}
              </T>
            </Pressable>
          </View>
        </View>

        {/* ======================================================== */}
        {/* 2. BIG SYMBOL OF VOICE (ASK AI) */}
        {/* ======================================================== */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ask Voice AI"
          onPress={onAskVoice}
          style={({ pressed }) => ({
            backgroundColor: colors.surface,
            borderRadius: 24,
            paddingVertical: 18,
            paddingHorizontal: 20,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: colors.line,
            gap: 12,
            shadowColor: colors.marigold,
            shadowOffset: { width: 0, height: 3 },
            shadowOpacity: pressed ? 0.35 : 0.12,
            shadowRadius: 12,
            elevation: 3,
          })}
        >
          {/* Mascot voice button — plays a listening animation on tap */}
          <MascotMic size={76} listening={listening} onPress={onAskVoice} accessibilityLabel="Ask Voice AI" />

          <View style={{ alignItems: 'center', gap: 3, alignSelf: 'stretch' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
              <Icon name="sparkles" color={colors.marigold} size={15} />
              <T w="d7" size={18} color={colors.cream} numberOfLines={1} style={{ flexShrink: 1 }}>
                Ask AI Traveler
              </T>
            </View>
            <T size={12} color={colors.muted} style={{ textAlign: 'center' }} numberOfLines={2}>
              Tap to speak · Plan custom journeys, check transit & find hidden spots
            </T>
          </View>
        </Pressable>

        <HomeTripCard />

        {/* ======================================================== */}
        {/* 3. SEARCH BAR WITH SMALL ICON EXPLORE */}
        {/* ======================================================== */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            height: 48,
            borderRadius: 24,
            backgroundColor: colors.surface,
            paddingLeft: 14,
            paddingRight: 6,
            borderWidth: 1,
            borderColor: searchQuery ? colors.marigold : colors.line,
          }}
        >
          <Icon name="search" color={searchQuery ? colors.marigold : colors.muted} size={17} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search destinations worldwide…"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Search destinations"
            style={{
              flex: 1,
              minWidth: 0,
              color: colors.cream,
              fontFamily: fonts.b5,
              fontSize: 13.5,
              paddingVertical: 0,
            }}
          />
          {searchQuery.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              onPress={() => setSearchQuery('')}
              hitSlop={8}
              style={{ padding: 4, flexShrink: 0 }}
            >
              <Icon name="close" color={colors.muted} size={15} />
            </Pressable>
          )}

          {/* Small Explore Icon & Action */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Explore full directory"
            onPress={() => router.push('/explore')}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              height: 36,
              paddingHorizontal: 12,
              borderRadius: 18,
              backgroundColor: colors.surface2,
              borderWidth: 1,
              borderColor: colors.line,
              flexShrink: 0,
            }}
          >
            <Icon name="compass" color={colors.marigold} size={14} />
            <T w="b8" size={11.5} color={colors.cream} numberOfLines={1}>
              Explore
            </T>
          </Pressable>
        </View>

        {/* Search Results (Shown only when user is typing in the search bar) */}
        {searchQuery.length > 0 && (
          <View style={{ gap: 14 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <T w="b8" size={15} color={colors.cream} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
                Search Results
              </T>
              <T size={12} color={colors.muted} numberOfLines={1} style={{ flexShrink: 0 }}>
                {searchResults.length} found
              </T>
            </View>

            {searchResults.length === 0 ? (
              <View
                style={{
                  backgroundColor: colors.surface,
                  borderRadius: 20,
                  padding: 24,
                  alignItems: 'center',
                  gap: 8,
                  borderWidth: 1,
                  borderColor: colors.line,
                }}
              >
                <T w="b7" size={15} color={colors.cream} numberOfLines={2} style={{ textAlign: 'center' }}>
                  No destinations found for "{searchQuery}"
                </T>
                <T size={12} color={colors.muted} style={{ textAlign: 'center' }}>
                  Try searching for Bali, Goa, Swiss, beaches, or snow
                </T>
              </View>
            ) : (
              searchResults.map((dest) => (
                <SearchResultCard
                  key={dest.id}
                  destination={dest}
                  onPress={() => setSelectedDestination(dest)}
                  onPlan={() => handlePlanDestination(dest)}
                />
              ))
            )}
          </View>
        )}

        {/* ======================================================== */}
        {/* 4. RECOMMENDED FOR YOU (AND END) */}
        {/* ======================================================== */}
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="sparkles" color={colors.marigold} size={16} />
                <T w="b8" size={14.5} color={colors.cream} numberOfLines={1} style={{ flexShrink: 1 }}>
                  Recommended for You
                </T>
              </View>
              <T size={11.5} color={colors.muted} numberOfLines={1}>
                Curated from your travel style & pace
              </T>
            </View>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 14, paddingRight: 4 }}
          >
            {topCuratedMatches.map((m) => (
              <CuratedCard
                key={m.destination.id}
                match={m}
                onPress={() => setSelectedDestination(m.destination)}
              />
            ))}
          </ScrollView>
        </View>
      </KeyboardScroll>

      {/* Destination Details Modal */}
      <DestinationDetailModal
        destination={selectedDestination}
        visible={selectedDestination !== null}
        onClose={() => setSelectedDestination(null)}
      />
    </View>
  );
}

function SearchResultCard({
  destination,
  onPress,
  onPlan,
}: {
  destination: Destination;
  onPress: () => void;
  onPlan: () => void;
}) {
  const [imageError, setImageError] = useState(false);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View details for ${destination.name}`}
      onPress={onPress}
      style={{
        backgroundColor: colors.surface,
        borderRadius: 20,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      <View style={{ height: 130, position: 'relative', backgroundColor: colors.surface2 }}>
        <Image
          source={imageError ? { uri: destination.imageUrl } : destination.image}
          onError={() => setImageError(true)}
          style={{ width: '100%', height: 130 }}
          resizeMode="cover"
        />
        <View style={{ position: 'absolute', top: 10, left: 10, right: 10, flexDirection: 'row', gap: 6 }}>
          <View
            style={{
              backgroundColor: 'rgba(255, 255, 255, 0.94)',
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.line,
            }}
          >
            <T w="b7" size={10} color={colors.cream} numberOfLines={1}>
              {destination.flag} {destination.isInternational ? 'International' : 'Domestic'}
            </T>
          </View>
        </View>
      </View>

      <View style={{ padding: 14, gap: 10 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ gap: 2, flex: 1, minWidth: 0, paddingRight: 8 }}>
            <T w="d7" size={16} color={colors.cream} numberOfLines={1}>
              {destination.name}
            </T>
            <T size={12} color={colors.muted} numberOfLines={1}>
              {destination.state}, {destination.country}
            </T>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Plan trip to ${destination.name}`}
          onPress={onPlan}
          style={{
            backgroundColor: colors.surface2,
            paddingVertical: 8,
            paddingHorizontal: 14,
            borderRadius: 14,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
          }}
        >
          <T w="b7" size={12} color={colors.cream} numberOfLines={1}>
            Plan Trip
          </T>
          <Icon name="arrow" color={colors.cream} size={12} />
        </Pressable>
      </View>
    </Pressable>
  );
}

function CuratedCard({ match, onPress }: { match: DestinationMatch; onPress: () => void }) {
  const dest = match.destination;
  const [imageError, setImageError] = useState(false);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View details for ${dest.name}`}
      onPress={onPress}
      style={{
        width: 240,
        backgroundColor: colors.surface,
        borderRadius: 20,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      <View style={{ height: 130, position: 'relative', backgroundColor: colors.surface2 }}>
        <Image
          source={imageError ? { uri: dest.imageUrl } : dest.image}
          onError={() => setImageError(true)}
          style={{ width: '100%', height: 130 }}
          resizeMode="cover"
        />
        <View style={{ position: 'absolute', top: 10, right: 10 }}>
          <View
            style={{
              backgroundColor: 'rgba(255, 255, 255, 0.94)',
              paddingHorizontal: 7,
              paddingVertical: 3,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.line,
            }}
          >
            <T w="b7" size={10} color={colors.cream} numberOfLines={1}>
              {dest.flag} {dest.isInternational ? 'Intl' : 'India'}
            </T>
          </View>
        </View>
      </View>

      <View style={{ padding: 14, gap: 8 }}>
        <View style={{ gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <T w="d7" size={16} color={colors.cream} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
              {dest.name}
            </T>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 0 }}>
              <Icon name="star" color={colors.marigold} size={12} />
              <T w="b7" size={11.5} color={colors.cream}>
                {dest.rating}
              </T>
            </View>
          </View>
          <T size={11.5} color={colors.muted} numberOfLines={1}>
            {dest.state}, {dest.country}
          </T>
        </View>

        <T size={11} color={colors.muted} numberOfLines={1}>
          ✦ {match.primaryReason}
        </T>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 8,
            borderTopWidth: 1,
            borderTopColor: colors.line,
          }}
        >

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Plan trip to ${dest.name}`}
            onPress={() => openSpeak({ prefill: `Plan a trip to ${dest.name}` })}
            style={{
              backgroundColor: colors.surface2,
              paddingVertical: 5,
              paddingHorizontal: 11,
              borderRadius: 14,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <T w="b7" size={11} color={colors.cream}>
              Plan
            </T>
            <Icon name="arrow" color={colors.cream} size={11} />
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
}
