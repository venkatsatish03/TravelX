import { Image, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../Icon';
import { T } from '../T';
import { colors, tint } from '../../theme';
import { useOnboardingStore } from '../../store/onboarding';

interface Props {
  onStart: () => void;
  onSkipAll: () => void;
}

export function PreferencesIntroScreen({ onStart, onSkipAll }: Props) {
  const insets = useSafeAreaInsets();
  const user = useOnboardingStore((s) => s.user);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 20,
          paddingHorizontal: 24,
          paddingBottom: insets.bottom + 24,
          justifyContent: 'space-between',
          flexGrow: 1,
          gap: 24,
        }}
      >
        {/* Top User Pill */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
            <View
              style={{
                width: 38,
                height: 38,
                flexShrink: 0,
                borderRadius: 19,
                backgroundColor: colors.marigold,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <T w="b8" size={15} color={colors.onMarigold}>
                {user?.avatarInitials || 'T'}
              </T>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="b7" size={14} color={colors.cream} numberOfLines={1}>
                {user?.name || 'Traveler'}
              </T>
              <T size={11} color={colors.muted} numberOfLines={1}>
                Signed in as {user?.email || user?.phone || 'you'}
              </T>
            </View>
          </View>

          <Image
            source={require('../../../assets/logo.png')}
            style={{ width: 34, height: 34, flexShrink: 0 }}
            resizeMode="contain"
          />
        </View>

        {/* Main Content Card */}
        <View style={{ gap: 20 }}>
          <View style={{ gap: 10 }}>
            <View
              style={{
                alignSelf: 'flex-start',
                backgroundColor: tint(colors.marigold, 0.18),
                paddingHorizontal: 12,
                paddingVertical: 5,
                borderRadius: 12,
              }}
            >
              <T w="b8" size={11} color={colors.marigold} upper>
                Tailored for you
              </T>
            </View>

            <T w="d8" size={34} color={colors.cream} style={{ lineHeight: 38 }}>
              Let’s personalize Tavira
            </T>

            <T size={15} color={colors.muted} style={{ lineHeight: 22 }}>
              The next <T w="b7" color={colors.marigold}>7 questions</T> will customize your route recommendations, train classes, food preferences, and daily pacing.
            </T>
          </View>

          {/* 3 Value Pillars */}
          <View style={{ gap: 12 }}>
            <PillarCard
              icon="sparkles"
              title="1. Vibes & Travel Pacing"
              desc="Whether you crave mountain treks, beach sunsets, or cultural heritage at your own rhythm."
            />
            <PillarCard
              icon="train"
              title="2. Preferred Train Class & Transit"
              desc="Sleeper, 3AC, 2AC, flights, or road trips tailored to how you love to move."
            />
            <PillarCard
              icon="bed"
              title="3. Stay Styles & Dietary Choices"
              desc="Veg, Vegan, Jain, budget homestays, or luxury resorts pre-filtered on every plan."
            />
          </View>
        </View>

        {/* Bottom Actions */}
        <View style={{ gap: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Start Personalizing"
            onPress={onStart}
            style={({ pressed }) => ({
              backgroundColor: pressed ? colors.darkBrown : colors.marigold,
              height: 56,
              borderRadius: 28,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              paddingHorizontal: 20,
              shadowColor: pressed ? colors.darkBrown : colors.marigold,
              shadowOffset: { width: 0, height: 6 },
              shadowOpacity: 0.35,
              shadowRadius: 14,
            })}
          >
            <T w="b8" size={16} color={colors.onMarigold} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ flexShrink: 1 }}>
              Start Personalizing (7 Questions)
            </T>
            <Icon name="arrow" color={colors.onMarigold} size={20} strokeWidth={2.5} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip personalization"
            onPress={onSkipAll}
            style={{
              height: 44,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <T w="b6" size={13} color={colors.muted}>
              Skip for now (use smart defaults)
            </T>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

function PillarCard({ icon, title, desc }: { icon: any; title: string; desc: string }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 14,
        backgroundColor: colors.surface,
        borderRadius: 20,
        padding: 16,
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 18,
          backgroundColor: colors.surface2,
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: 2,
          flexShrink: 0,
        }}
      >
        <Icon name={icon} color={colors.marigold} size={18} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <T w="b7" size={14} color={colors.cream} numberOfLines={2}>
          {title}
        </T>
        <T size={12} color={colors.muted} style={{ lineHeight: 17 }}>
          {desc}
        </T>
      </View>
    </View>
  );
}

