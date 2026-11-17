import { Image, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../Icon';
import { T } from '../T';
import { colors, tint } from '../../theme';

interface Props {
  onTalk: () => void;
  onSkip: () => void;
}

export function MeetTaviraScreen({ onTalk, onSkip }: Props) {
  const insets = useSafeAreaInsets();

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
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Image source={require('../../../assets/logo.png')} style={{ width: 38, height: 38 }} resizeMode="contain" />
          <T w="b8" size={17} color={colors.marigold} style={{ letterSpacing: 0.5 }}>
            TAVIRA
          </T>
        </View>

        <View style={{ gap: 8, alignItems: 'center' }}>
          <T w="d8" size={32} color={colors.cream} style={{ textAlign: 'center', lineHeight: 36 }}>
            Meet Tavira — your AI travel companion.
          </T>
          <T size={15} color={colors.muted} style={{ textAlign: 'center', maxWidth: 300, lineHeight: 22 }}>
            Say or type your whole trip once: where, when, and who’s going. Tavira plans it door to door.
          </T>
        </View>

        <View style={{ alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: 200,
              height: 200,
              borderRadius: 100,
              backgroundColor: tint(colors.marigold, 0.06),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <View
              style={{
                width: 155,
                height: 155,
                borderRadius: 77.5,
                backgroundColor: tint(colors.marigold, 0.14),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Talk to Tavira"
                onPress={onTalk}
                style={({ pressed }) => ({
                  width: 100,
                  height: 100,
                  borderRadius: 50,
                  backgroundColor: pressed ? colors.darkBrown : colors.marigold,
                  alignItems: 'center',
                  justifyContent: 'center',
                })}
              >
                <Icon name="mic" color={colors.onMarigold} size={46} strokeWidth={2.4} />
              </Pressable>
            </View>
          </View>
        </View>

        <View style={{ gap: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Talk to Tavira"
            onPress={onTalk}
            style={({ pressed }) => ({
              backgroundColor: pressed ? colors.darkBrown : colors.marigold,
              height: 56,
              borderRadius: 28,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              paddingHorizontal: 20,
            })}
          >
            <Icon name="mic" color={colors.onMarigold} size={20} />
            <T w="b8" size={16} color={colors.onMarigold} numberOfLines={1} style={{ flexShrink: 1 }}>
              Talk to Tavira
            </T>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip to home"
            onPress={onSkip}
            style={{ height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <T w="b6" size={13} color={colors.muted}>
              Skip
            </T>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
