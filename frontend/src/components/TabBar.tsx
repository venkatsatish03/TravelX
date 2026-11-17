import { Pressable, View } from 'react-native';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from './Icon';
import { T } from './T';
import { colors } from '../theme';

const tabs: Record<string, { label: string; icon: IconName }> = {
  index: { label: 'Home', icon: 'home' },
  trips: { label: 'Trips', icon: 'ticket' },
  live: { label: 'Live', icon: 'pin' },
  community: { label: 'Community', icon: 'people' },
};

import { useOnboardingStore } from '../store/onboarding';
import { useKeyboardVisible } from '../hooks/useKeyboardVisible';

const BAR_HEIGHT = 64;
const BAR_GAP = 6;

/** Bottom padding a tab screen needs so its last item scrolls clear of the floating tab bar. */
export const tabBarSpace = (bottomInset: number) => Math.max(bottomInset, 16) + BAR_GAP + BAR_HEIGHT + 40;

export function TabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const isOnboarded = useOnboardingStore((s) => s.isOnboarded);
  const keyboard = useKeyboardVisible();
  // Hidden while typing so the floating bar never sits on top of the keyboard.
  if (!isOnboarded || keyboard) return null;

  return (
    <View
      style={{
        position: 'absolute',
        left: 20,
        right: 20,
        bottom: Math.max(insets.bottom, 16) + BAR_GAP,
        height: BAR_HEIGHT,
        borderRadius: 32,
        backgroundColor: 'rgba(255, 255, 255, 0.94)',
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 6,
        gap: 4,
        borderWidth: 1,
        borderColor: colors.line,
        shadowColor: '#2D2013',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.08,
        shadowRadius: 16,
        elevation: 8,
      }}
    >
      {state.routes.map((route, index) => {
        const tab = tabs[route.name];
        if (!tab) return null;
        const focused = state.index === index;
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: focused }}
            onPress={() => {
              const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!focused && !event.defaultPrevented) navigateToTab(route.key);
            }}
            style={{
              flex: focused ? 1.35 : 0.9,
              height: 48,
              borderRadius: 24,
              backgroundColor: focused ? 'rgba(140, 83, 43, 0.12)' : 'transparent',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <Icon name={tab.icon} color={focused ? colors.marigold : colors.muted} size={focused ? 19 : 21} />
            {focused && <T w="b8" size={12.5} color={colors.marigold}>{tab.label}</T>}
          </Pressable>
        );
      })}
    </View>
  );
}
