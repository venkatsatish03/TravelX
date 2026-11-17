import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { BricolageGrotesque_500Medium, BricolageGrotesque_700Bold, BricolageGrotesque_800ExtraBold } from '@expo-google-fonts/bricolage-grotesque';
import { Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold, Manrope_700Bold, Manrope_800ExtraBold } from '@expo-google-fonts/manrope';
import { OfflineBanner } from '../src/components/OfflineBanner';
import { useSessionCheck } from '../src/hooks/useSessionCheck';
import { useLiveSync } from '../src/hooks/useLiveSync';
import { useJourneyEvents } from '../src/hooks/useJourneyEvents';
import { PlanTripSheet } from '../src/components/PlanTripSheet';
import { SosAlert } from '../src/components/SosAlert';
import { DeleteTripDialog } from '../src/components/trips/DeleteTripDialog';
import { GlobalSnackbar } from '../src/components/trips/GlobalSnackbar';
import { colors } from '../src/theme';

export default function RootLayout() {
  useSessionCheck();
  useLiveSync();
  useJourneyEvents();
  const [loaded] = useFonts({
    BricolageGrotesque_500Medium,
    BricolageGrotesque_700Bold,
    BricolageGrotesque_800ExtraBold,
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });

  if (!loaded) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <OfflineBanner />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="onboarding" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="explore" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="wallet" />
        <Stack.Screen name="speak" options={{ presentation: 'modal' }} />
        <Stack.Screen name="plans" />
        <Stack.Screen name="journey/[tripId]" />
        <Stack.Screen name="family-journey" />
        <Stack.Screen name="pick/[mode]" />
        <Stack.Screen name="community/[cid]" />
        <Stack.Screen name="publish/[tripId]" />
        <Stack.Screen name="discussion/[id]" />
      </Stack>
      <PlanTripSheet />
      <SosAlert />
      <DeleteTripDialog />
      <GlobalSnackbar />
    </SafeAreaProvider>
  );
}
