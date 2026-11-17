import { Tabs } from 'expo-router/js-tabs';
import { TabBar } from '../../src/components/TabBar';
import { useOnboardingStore } from '../../src/store/onboarding';
import { colors } from '../../src/theme';

export default function TabsLayout() {
  const isOnboarded = useOnboardingStore((s) => s.isOnboarded);

  return (
    <Tabs
      tabBar={(props) => (isOnboarded ? <TabBar {...props} /> : null)}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarStyle: isOnboarded ? undefined : { display: 'none', height: 0 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="trips" options={{ title: 'Trips' }} />
      <Tabs.Screen name="live" options={{ title: 'Live' }} />
      <Tabs.Screen name="community" options={{ title: 'Community' }} />
      <Tabs.Screen name="family" options={{ href: null }} />
    </Tabs>
  );
}
