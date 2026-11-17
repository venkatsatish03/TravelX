import { useState } from 'react';
import { Image, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './Icon';
import { Pill } from './Pill';
import { DestinationTags } from './DestinationTags';
import { T } from './T';
import type { Destination } from '../data/destinations';
import { openSpeak } from '../lib/openSpeak';
import { planTrip } from './PlanTripSheet';
import { colors, tint } from '../theme';

interface Props {
  destination: Destination | null;
  visible: boolean;
  onClose: () => void;
}

export function DestinationDetailModal({ destination, visible, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [imageError, setImageError] = useState(false);

  if (!destination) return null;

  const sampleDays = [
    { day: 'Day 1', title: 'Arrival, Check-in & Sunset View', desc: `Arrive at ${destination.name}, settle into your stay, and head to the primary viewpoint for golden hour.` },
    { day: 'Day 2', title: destination.highlights[0] || 'Local Sightseeing & Exploration', desc: `Full-day exploration covering ${destination.highlights.slice(0, 2).join(' and ')}.` },
    { day: 'Day 3', title: destination.highlights[2] || 'Cultural Discovery & Hidden Gems', desc: `Experience the unique heritage, local cafes, and scenic vistas of ${destination.state}.` },
    { day: 'Day 4', title: 'Leisure, Souvenir Shopping & Departure', desc: 'Relaxed morning, local markets for handicrafts, and smooth departure arrangements.' },
  ];

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' }}>
        <View
          style={{
            backgroundColor: colors.bg,
            borderTopLeftRadius: 32,
            borderTopRightRadius: 32,
            maxHeight: '90%',
            overflow: 'hidden',
          }}
        >
          {/* Header Image */}
          <View style={{ height: 230, position: 'relative', backgroundColor: colors.surface }}>
            <Image
              source={imageError ? { uri: destination.imageUrl } : destination.image}
              onError={() => setImageError(true)}
              style={{ width: '100%', height: 230 }}
              resizeMode="cover"
            />
            <View
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: 80,
                backgroundColor: 'rgba(0,0,0,0.4)',
              }}
            />

            {/* Floating Close Button */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close destination details"
              onPress={onClose}
              style={{
                position: 'absolute',
                top: 16,
                right: 18,
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: 'rgba(255, 255, 255, 0.94)',
                alignItems: 'center',
                justifyContent: 'center',
                shadowColor: '#2D2013',
                shadowOffset: { width: 0, height: 2 },
                shadowOpacity: 0.12,
                shadowRadius: 4,
                elevation: 4,
              }}
            >
              <Icon name="close" color={colors.cream} size={18} />
            </Pressable>

          </View>

          {/* Details ScrollView */}
          <ScrollView contentContainerStyle={{ padding: 22, gap: 18 }}>
            <DestinationTags destination={destination} />

            {/* Title & Price Row */}
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                  <T w="d7" size={26} color={colors.cream} numberOfLines={2}>{destination.name}</T>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <Icon name="pin" color={colors.muted} size={14} />
                    <T size={13} color={colors.muted} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>{destination.state}, {destination.country} {destination.flag}</T>
                  </View>
                </View>
                <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                  <T size={11} color={colors.muted}>Est. from</T>
                  <T w="d8" size={22} color={colors.marigold}>{destination.startingPrice}</T>
                </View>
              </View>
            </View>

            {/* Climate & Timing Cards */}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0, backgroundColor: colors.surface, borderRadius: 16, padding: 12, gap: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Icon name="clock" color={colors.marigold} size={14} />
                  <T w="b8" size={11} color={colors.muted} upper numberOfLines={1} style={{ flexShrink: 1 }}>Best Window</T>
                </View>
                <T w="b7" size={13} color={colors.cream}>{destination.bestMonths}</T>
              </View>

              <View style={{ flex: 1, minWidth: 0, backgroundColor: colors.surface, borderRadius: 16, padding: 12, gap: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Icon name="sun" color={colors.marigold} size={14} />
                  <T w="b8" size={11} color={colors.muted} upper numberOfLines={1} style={{ flexShrink: 1 }}>Weather</T>
                </View>
                <T w="b7" size={13} color={colors.cream}>{destination.temperature}</T>
              </View>
            </View>

            {/* Overview Description */}
            <View style={{ gap: 6 }}>
              <T w="b8" size={13} color={colors.cream} upper>Destination Overview</T>
              <T size={13.5} color={colors.muted} style={{ lineHeight: 21 }}>
                {destination.description}
              </T>
            </View>

            {/* Highlights Chips */}
            <View style={{ gap: 8 }}>
              <T w="b8" size={13} color={colors.cream} upper>Key Highlights</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {destination.highlights.map((h) => (
                  <View
                    key={h}
                    style={{
                      backgroundColor: colors.surface2,
                      paddingVertical: 6,
                      paddingHorizontal: 12,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: colors.line,
                    }}
                  >
                    <T size={12} color={colors.cream} w="b6">✦ {h}</T>
                  </View>
                ))}
              </View>
            </View>

            {/* Sample Day-by-Day Itinerary Preview */}
            <View style={{ gap: 10 }}>
              <T w="b8" size={13} color={colors.cream} upper>Sample 4-Day Plan</T>
              <View style={{ backgroundColor: colors.surface, borderRadius: 20, padding: 14, gap: 12 }}>
                {sampleDays.map((item, idx) => (
                  <View key={item.day} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                    <Pill label={item.day} bg={colors.marigold} fg={colors.onMarigold} size={11} w="b8" px={8} py={3} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <T w="b7" size={13} color={colors.cream} numberOfLines={2}>{item.title}</T>
                      <T size={12} color={colors.muted}>{item.desc}</T>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          </ScrollView>

          {/* Bottom Action Bar */}
          <View
            style={{
              paddingHorizontal: 22,
              paddingTop: 12,
              paddingBottom: Math.max(insets.bottom, 16) + 6,
              backgroundColor: colors.surface,
              borderTopWidth: 1,
              borderTopColor: colors.line,
              flexDirection: 'row',
              gap: 12,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Plan with Voice AI"
              onPress={() => {
                onClose();
                openSpeak({ prefill: `Plan a trip to ${destination.name}` });
              }}
              style={{
                height: 52,
                flexShrink: 0,
                paddingHorizontal: 16,
                borderRadius: 26,
                backgroundColor: colors.surface2,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                borderWidth: 1,
                borderColor: colors.line,
              }}
            >
              <Icon name="mic" color={colors.marigold} size={18} />
              <T w="b8" size={13} color={colors.cream} numberOfLines={1}>Ask Voice AI</T>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Plan trip to ${destination.name}`}
              onPress={() => {
                onClose();
                planTrip(destination.name, 400);
              }}
              style={({ pressed }) => ({
                flex: 1,
                height: 52,
                borderRadius: 26,
                backgroundColor: pressed ? colors.darkBrown : colors.marigold,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              })}
            >
              <T w="b8" size={14} color={colors.onMarigold} numberOfLines={1} style={{ flexShrink: 1 }}>Generate Itinerary</T>
              <Icon name="arrow" color={colors.onMarigold} size={16} />
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

