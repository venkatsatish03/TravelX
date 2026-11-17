import { useMemo, useState } from 'react';
import { Image, Pressable, ScrollView, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../src/components/Icon';
import { DestinationTags } from '../src/components/DestinationTags';
import { T } from '../src/components/T';
import { planTrip } from '../src/components/PlanTripSheet';
import {
  DESTINATIONS,
  SEASONS,
  type Destination,
  type RegionFilter,
  type SeasonKey,
} from '../src/data/destinations';
import { colors, fonts, tint } from '../src/theme';
import { KeyboardScroll } from '../src/components/KeyboardScroll';

const VIBE_OPTIONS = [
  'All Vibes',
  'Beaches',
  'Mountains',
  'Heritage',
  'Adventure',
  'Spiritual',
  'Nature',
  'Nightlife',
  'Shopping',
  'Food',
];

export default function ExploreScreen() {
  const insets = useSafeAreaInsets();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSeason, setSelectedSeason] = useState<SeasonKey>('all');
  const [regionFilter, setRegionFilter] = useState<RegionFilter>('all');
  const [selectedVibe, setSelectedVibe] = useState('All Vibes');

  const filteredDestinations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return DESTINATIONS.filter((d) => {
      // Season filter
      if (selectedSeason !== 'all' && d.season !== selectedSeason) return false;

      // Region filter (Domestic vs International)
      if (regionFilter === 'domestic' && d.isInternational) return false;
      if (regionFilter === 'international' && !d.isInternational) return false;

      // Vibe filter
      if (selectedVibe !== 'All Vibes' && !d.vibes.includes(selectedVibe)) return false;

      // Search query filter
      if (!q) return true;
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
  }, [searchQuery, selectedSeason, regionFilter, selectedVibe]);

  const activeSeasonInfo = SEASONS.find((s) => s.key === selectedSeason) ?? SEASONS[0];

  return (
    <KeyboardScroll
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 16, paddingHorizontal: 20, paddingBottom: 140, gap: 16 }}
    >
      {/* Top Header with Back Button */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Home"
            onPress={() => router.back()}
            style={{
              width: 42,
              height: 42,
              borderRadius: 21,
              backgroundColor: colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Icon name="back" color={colors.cream} size={18} />
          </Pressable>

          <View style={{ gap: 2, flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="compass" color={colors.marigold} size={16} />
              <T w="b8" size={13} color={colors.marigold} style={{ letterSpacing: 0.5 }}>
                DESTINATION DIRECTORY
              </T>
            </View>
            <T w="d7" size={24} style={{ lineHeight: 28 }}>
              Explore All Spots
            </T>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ask Tavira AI"
          onPress={() => router.push('/speak')}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            height: 40,
            paddingHorizontal: 13,
            borderRadius: 20,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.line,
          }}
        >
          <Icon name="mic" color={colors.marigold} size={15} />
          <T w="b7" size={12} color={colors.cream}>Ask AI</T>
        </Pressable>
      </View>

      {/* Search Bar */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          height: 52,
          borderRadius: 26,
          backgroundColor: colors.surface,
          paddingHorizontal: 16,
          borderWidth: 1.5,
          borderColor: searchQuery ? colors.marigold : colors.line,
        }}
      >
        <Icon name="search" color={searchQuery ? colors.marigold : colors.muted} size={19} />
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search by city, country, vibe, or season..."
          placeholderTextColor={colors.muted}
          accessibilityLabel="Search explore destinations"
          style={{
            flex: 1,
            color: colors.cream,
            fontFamily: fonts.b5,
            fontSize: 14.5,
            paddingVertical: 0,
          }}
        />
        {searchQuery.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            onPress={() => setSearchQuery('')}
            hitSlop={10}
            style={{ padding: 4 }}
          >
            <Icon name="close" color={colors.muted} size={17} />
          </Pressable>
        )}
      </View>

      {/* Scope Filter: All | India | International */}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <ScopeChip
          label="All Spots"
          active={regionFilter === 'all'}
          onPress={() => setRegionFilter('all')}
        />
        <ScopeChip
          label="India 🇮🇳"
          active={regionFilter === 'domestic'}
          onPress={() => setRegionFilter('domestic')}
        />
        <ScopeChip
          label="Intl ✈️"
          active={regionFilter === 'international'}
          onPress={() => setRegionFilter('international')}
        />
      </View>

      {/* Seasons Filter Chips */}
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <T w="b8" size={14} color={colors.cream}>Filter by Season</T>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 4 }}>
          {SEASONS.map((season) => {
            const isSelected = selectedSeason === season.key;
            return (
              <Pressable
                key={season.key}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                onPress={() => setSelectedSeason(season.key)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 7,
                  height: 38,
                  paddingHorizontal: 15,
                  borderRadius: 19,
                  backgroundColor: isSelected ? colors.marigold : colors.surface,
                  borderWidth: isSelected ? 0 : 1,
                  borderColor: colors.line,
                }}
              >
                <Icon name={season.icon} color={isSelected ? colors.onMarigold : colors.muted} size={15} />
                <T w={isSelected ? 'b8' : 'b6'} size={13} color={isSelected ? colors.onMarigold : colors.cream}>
                  {season.label}
                </T>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Season Highlight Banner */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          backgroundColor: colors.surface2,
          borderRadius: 20,
          paddingVertical: 12,
          paddingHorizontal: 16,
          borderLeftWidth: 4,
          borderLeftColor: colors.marigold,
        }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: tint(colors.marigold, 0.18),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={activeSeasonInfo.icon} color={colors.marigold} size={18} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <T w="b7" size={13} color={colors.marigold}>{activeSeasonInfo.tagline}</T>
          <T size={12} color={colors.muted}>Best window: {activeSeasonInfo.months}</T>
        </View>
      </View>

      {/* Vibe Filter Pills */}
      <View style={{ gap: 8 }}>
        <T w="b7" size={13} color={colors.muted}>Filter by Vibe</T>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7, paddingRight: 4 }}>
          {VIBE_OPTIONS.map((vibe) => {
            const isSelected = selectedVibe === vibe;
            return (
              <Pressable
                key={vibe}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                onPress={() => setSelectedVibe(vibe)}
                style={{
                  paddingHorizontal: 13,
                  paddingVertical: 7,
                  borderRadius: 16,
                  backgroundColor: isSelected ? colors.surface2 : colors.surface,
                  borderWidth: 1,
                  borderColor: isSelected ? colors.marigold : colors.line,
                }}
              >
                <T w={isSelected ? 'b8' : 'b6'} size={12} color={isSelected ? colors.cream : colors.muted}>
                  {vibe}
                </T>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Destination Cards List */}
      <View style={{ gap: 16, marginTop: 4 }}>
        {filteredDestinations.length === 0 ? (
          <View
            style={{
              backgroundColor: colors.surface,
              borderRadius: 24,
              padding: 32,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              marginTop: 10,
            }}
          >
            <View
              style={{
                width: 56,
                height: 56,
                borderRadius: 28,
                backgroundColor: tint(colors.marigold, 0.15),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="search" color={colors.marigold} size={26} />
            </View>
            <T w="d7" size={18} color={colors.cream}>No destinations match</T>
            <T size={13} color={colors.muted} style={{ textAlign: 'center', maxWidth: 280 }}>
              {searchQuery
                ? `No spots matching "${searchQuery}" for the selected season and filters.`
                : 'No spots available for the selected filters.'}
            </T>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setSearchQuery('');
                setSelectedSeason('all');
                setRegionFilter('all');
                setSelectedVibe('All Vibes');
              }}
              style={({ pressed }) => ({
                marginTop: 6,
                paddingVertical: 10,
                paddingHorizontal: 18,
                borderRadius: 18,
                backgroundColor: pressed ? colors.darkBrown : colors.marigold,
              })}
            >
              <T w="b7" size={13} color={colors.onMarigold}>Reset Filters</T>
            </Pressable>
          </View>
        ) : (
          filteredDestinations.map((dest) => (
            <ExploreCard key={dest.id} destination={dest} />
          ))
        )}
      </View>
    </KeyboardScroll>
  );
}

function ScopeChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        height: 40,
        borderRadius: 20,
        backgroundColor: active ? (pressed ? colors.darkBrown : colors.marigold) : colors.surface,
        borderWidth: active ? 0 : 1,
        borderColor: colors.line,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 8,
      })}
    >
      <T
        w={active ? 'b8' : 'b6'}
        size={12.5}
        color={active ? colors.onMarigold : colors.cream}
        numberOfLines={1}
      >
        {label}
      </T>
    </Pressable>
  );
}

function ExploreCard({ destination }: { destination: Destination }) {
  const [imageError, setImageError] = useState(false);

  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: 24,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      {/* Real Place Image Header */}
      <View style={{ height: 180, position: 'relative', backgroundColor: colors.surface }}>
        <Image
          source={imageError ? { uri: destination.imageUrl } : destination.image}
          onError={() => setImageError(true)}
          style={{ width: '100%', height: 180 }}
          resizeMode="cover"
        />
      </View>

      {/* Content Section */}
      <View style={{ padding: 18, gap: 14 }}>
        <DestinationTags destination={destination} />

        {/* Title, Country & State */}
        <View style={{ gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <T w="d7" size={22} color={colors.cream}>{destination.name}</T>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="star" color={colors.marigold} size={15} />
              <T w="b8" size={13} color={colors.cream}>{destination.rating}</T>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="pin" color={colors.muted} size={14} />
            <T size={13} color={colors.muted}>
              {destination.state}, {destination.country} {destination.flag}
            </T>
          </View>
        </View>

        {/* Weather & Timing Info Row */}
        <View
          style={{
            flexDirection: 'row',
            backgroundColor: colors.surface2,
            borderRadius: 14,
            paddingVertical: 10,
            paddingHorizontal: 12,
            gap: 12,
          }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="clock" color={colors.muted} size={13} />
              <T w="b7" size={11} color={colors.muted} upper>Best Months</T>
            </View>
            <T w="b7" size={13} color={colors.cream}>{destination.bestMonths}</T>
          </View>

          <View style={{ width: 1, backgroundColor: colors.line }} />

          <View style={{ flex: 1, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="sun" color={colors.muted} size={13} />
              <T w="b7" size={11} color={colors.muted} upper>Temperature</T>
            </View>
            <T w="b7" size={13} color={colors.cream}>{destination.temperature}</T>
          </View>
        </View>

        {/* Description */}
        <T size={13} color={colors.muted} style={{ lineHeight: 19 }}>
          {destination.description}
        </T>

        {/* Highlight Chips */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {destination.highlights.map((h) => (
            <View
              key={h}
              style={{
                backgroundColor: colors.surface2,
                paddingVertical: 4,
                paddingHorizontal: 10,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.line,
              }}
            >
              <T size={11} color={colors.cream} w="b6">✦ {h}</T>
            </View>
          ))}
        </View>

        {/* Bottom Bar: Price & Plan Button */}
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
          <View>
            <T size={11} color={colors.muted}>Estimated from</T>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
              <T w="d8" size={20} color={colors.cream}>{destination.startingPrice}</T>
              <T size={11} color={colors.muted}>/ person</T>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Plan trip to ${destination.name}`}
            onPress={() => planTrip(destination.name)}
            style={({ pressed }) => ({
              backgroundColor: pressed ? colors.darkBrown : colors.marigold,
              paddingVertical: 10,
              paddingHorizontal: 18,
              borderRadius: 20,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            })}
          >
            <T w="b8" size={13} color={colors.onMarigold}>Plan Trip</T>
            <Icon name="arrow" color={colors.onMarigold} size={15} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

