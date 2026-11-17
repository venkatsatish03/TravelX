import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../src/components/Icon';
import { Pill } from '../src/components/Pill';
import { T } from '../src/components/T';
import { TravelWalletSection } from '../src/components/TravelWalletSection';
import { colors, tint } from '../src/theme';
import { KeyboardScroll } from '../src/components/KeyboardScroll';

export default function WalletScreen() {
  const insets = useSafeAreaInsets();

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardScroll
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: insets.top + 14,
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 40,
          gap: 18,
        }}
      >
        {/* Top Header with Back Button */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Profile"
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

          <View style={{ alignItems: 'center', flexShrink: 1, minWidth: 0, marginHorizontal: 8 }}>
            <T w="b8" size={13} color={colors.marigold} style={{ letterSpacing: 1 }} upper numberOfLines={1}>
              Digital Vault
            </T>
            <T w="b7" size={16} color={colors.cream} numberOfLines={1}>
              Travel Wallet
            </T>
          </View>

          <Pill
            label="OFFLINE READY"
            bg={tint(colors.mint, 0.2)}
            fg={colors.mint}
            size={10}
            w="b8"
            px={8}
            py={4}
          />
        </View>

        {/* Full Travel Wallet Component */}
        <TravelWalletSection />
      </KeyboardScroll>
    </View>
  );
}

