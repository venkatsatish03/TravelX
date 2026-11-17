import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../Icon';
import { Pill } from '../Pill';
import { T } from '../T';
import { colors, tint } from '../../theme';
import { useOnboardingStore } from '../../store/onboarding';

/** Answered parts only; nothing made up for skipped questions. */
const joined = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' · ') || 'Not answered';

interface Props {
  onContinue: () => void;
}

export function ProfileReadyScreen({ onContinue }: Props) {
  const insets = useSafeAreaInsets();
  const user = useOnboardingStore((s) => s.user);
  const preferences = useOnboardingStore((s) => s.preferences);

  const scaleAnim = useRef(new Animated.Value(0.85)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 600,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 6,
        tension: 50,
        useNativeDriver: true,
      }),
    ]).start();
  }, [fadeAnim, scaleAnim]);

  const firstName = user?.name ? user.name.split(' ')[0] : 'Traveler';

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 32,
          paddingHorizontal: 24,
          paddingBottom: Math.max(insets.bottom, 20) + 90,
          gap: 22,
        }}
      >
        {/* Celebration Header */}
        <Animated.View
          style={{
            alignItems: 'center',
            gap: 12,
            opacity: fadeAnim,
            transform: [{ scale: scaleAnim }],
          }}
        >
          <View
            style={{
              width: 80,
              height: 80,
              borderRadius: 40,
              backgroundColor: tint(colors.marigold, 0.18),
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 2,
              borderColor: colors.marigold,
            }}
          >
            <T w="b8" size={32} color={colors.marigold}>
              {user?.avatarInitials || 'T'}
            </T>
          </View>

          <View style={{ alignItems: 'center', gap: 6 }}>
            <Pill
              label="PROFILE READY · 7/7 COMPLETE"
              bg={tint(colors.green, 0.25)}
              fg={colors.mint}
              size={11}
              w="b8"
              px={12}
              py={6}
            />
            <T w="d7" size={30} style={{ textAlign: 'center', lineHeight: 36 }}>
              You're all set,{'\n'}{firstName}!
            </T>
            <T size={14} color={colors.muted} style={{ textAlign: 'center', maxWidth: 300, lineHeight: 21 }}>
              Tavira has configured your personal AI traveler profile. Here is your style signature:
            </T>
          </View>
        </Animated.View>

        {/* Persona Card */}
        <View
          style={{
            backgroundColor: colors.surface,
            borderRadius: 24,
            padding: 20,
            gap: 16,
            borderWidth: 1,
            borderColor: colors.line,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View
              style={{
                width: 36,
                height: 36,
                flexShrink: 0,
                borderRadius: 18,
                backgroundColor: tint(colors.marigold, 0.2),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="sparkles" color={colors.marigold} size={18} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="b8" size={15} color={colors.cream} numberOfLines={1}>Travel Persona</T>
              <T size={12} color={colors.muted} numberOfLines={1}>Personalized from your answers</T>
            </View>
          </View>

          {/* Persona Badges Grid */}
          <View style={{ gap: 12 }}>
            <PersonaRow
              label="Vibes & Passions"
              value={joined(preferences.vibes)}
              icon="compass"
            />
            <PersonaRow
              label="Travel Style & Budget"
              value={joined([preferences.budgetStyle, preferences.tripPace && `${preferences.tripPace} pace`])}
              icon="ticket"
            />
            <PersonaRow
              label="Preferred Transit"
              value={joined([...preferences.transitModes, preferences.trainClass])}
              icon="train"
            />
            <PersonaRow
              label="Companions & Stay"
              value={joined([...preferences.companions, preferences.stayType])}
              icon="people"
            />
            <PersonaRow
              label="Food Preference"
              value={preferences.foodType ? `${preferences.foodType} friendly choices` : 'Not answered'}
              icon="utensils"
            />
          </View>
        </View>

        {/* Value Proposition Box */}
        <View
          style={{
            backgroundColor: colors.surface2,
            borderRadius: 20,
            padding: 16,
            flexDirection: 'row',
            gap: 12,
            alignItems: 'center',
            borderLeftWidth: 4,
            borderLeftColor: colors.marigold,
          }}
        >
          <View style={{ flexShrink: 0 }}>
            <Icon name="shield" color={colors.marigold} size={22} />
          </View>
          <T size={12.5} color={colors.cream} style={{ flex: 1, minWidth: 0, lineHeight: 18 }}>
            Tavira AI uses these preferences to suggest destinations, build custom itineraries, and guide your trips in real time.
          </T>
        </View>
      </ScrollView>

      {/* Sticky Bottom Action */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingHorizontal: 24,
          paddingTop: 14,
          paddingBottom: Math.max(insets.bottom, 16) + 8,
          backgroundColor: colors.bg,
          borderTopWidth: 1,
          borderTopColor: colors.line,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Continue to Meet Tavira"
          onPress={onContinue}
          style={({ pressed }) => ({
            backgroundColor: pressed ? colors.darkBrown : colors.marigold,
            borderRadius: 26,
            height: 54,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingHorizontal: 20,
          })}
        >
          <T w="b8" size={16} color={colors.onMarigold} numberOfLines={1} style={{ flexShrink: 1 }}>
            Next: Meet Tavira
          </T>
          <Icon name="arrow" color={colors.onMarigold} size={18} />
        </Pressable>
      </View>
    </View>
  );
}

function PersonaRow({ label, value, icon }: { label: string; value: string; icon: any }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderBottomColor: tint(colors.line, 0.4),
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
        <Icon name={icon} color={colors.marigold} size={15} />
        <T size={12} color={colors.muted} numberOfLines={1} style={{ flexShrink: 1, minWidth: 0 }}>{label}</T>
      </View>
      <T w="b7" size={13} color={colors.cream} style={{ maxWidth: '55%', flexShrink: 1, textAlign: 'right' }} numberOfLines={1}>
        {value}
      </T>
    </View>
  );
}

