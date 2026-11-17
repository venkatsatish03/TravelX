import { router } from 'expo-router';
import { OnboardingFlow } from '../src/components/onboarding/OnboardingFlow';

export default function OnboardingScreen() {
  return (
    <OnboardingFlow
      onFinished={() => {
        router.replace('/(tabs)');
      }}
    />
  );
}

