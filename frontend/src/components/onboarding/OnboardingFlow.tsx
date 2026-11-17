import { useState } from 'react';
import { Alert, View } from 'react-native';
import { router } from 'expo-router';
import { SplashScreen } from './SplashScreen';
import { WelcomeScreen } from './WelcomeScreen';
import { AuthScreen } from './AuthScreen';
import { PreferencesIntroScreen } from './PreferencesIntroScreen';
import { QuestionsFlow } from './QuestionsFlow';
import { ProfileReadyScreen } from './ProfileReadyScreen';
import { MeetTaviraScreen } from './MeetTaviraScreen';
import { useOnboardingStore, type OnboardingStep } from '../../store/onboarding';
import type { AuthResponse } from '../../api/types';
import { api, hasBackend } from '../../api/client';
import { colors } from '../../theme';

interface Props {
  onFinished?: () => void;
  startAt?: OnboardingStep;
}

export function OnboardingFlow({ onFinished, startAt }: Props) {
  const { signIn, completeOnboarding, user } = useOnboardingStore();
  // Signed-in users (e.g. "Edit preferences") go straight to the questions, never back through sign-in.
  const [step, setStep] = useState<OnboardingStep>(startAt ?? (user ? 'preferences-intro' : 'splash'));

  const handleAuthSuccess = async (auth: AuthResponse) => {
    await signIn(auth);
    if (auth.onboardingComplete) {
      handleFinish();
      return;
    }
    setStep('preferences-intro');
  };

  const handleFinish = () => {
    completeOnboarding();
    if (onFinished) {
      onFinished();
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {step === 'splash' && (
        <SplashScreen onNext={() => setStep('welcome')} />
      )}

      {step === 'welcome' && (
        <WelcomeScreen onGetStarted={() => setStep('auth')} />
      )}

      {step === 'auth' && (
        <AuthScreen
          onBack={() => setStep('welcome')}
          onSuccess={handleAuthSuccess}
        />
      )}

      {step === 'preferences-intro' && (
        <PreferencesIntroScreen
          onStart={() => setStep('question-1')}
          onSkipAll={async () => {
            try {
              if (hasBackend) await api.completeOnboarding().catch(() => undefined);
              setStep('meet-tavira');
            } catch (err) {
              Alert.alert('Could not skip', err instanceof Error ? err.message : 'Check your connection and try again.');
            }
          }}
        />
      )}

      {(step === 'question-1' ||
        step === 'question-2' ||
        step === 'question-3' ||
        step === 'question-4' ||
        step === 'question-5' ||
        step === 'question-6' ||
        step === 'question-7') && (
        <QuestionsFlow
          onBackToIntro={() => setStep('preferences-intro')}
          onComplete={() => setStep('profile-ready')}
        />
      )}

      {step === 'profile-ready' && (
        <ProfileReadyScreen onContinue={() => setStep('meet-tavira')} />
      )}

      {step === 'meet-tavira' && (
        <MeetTaviraScreen
          onSkip={handleFinish}
          onTalk={() => {
            handleFinish();
            router.push('/speak');
          }}
        />
      )}
    </View>
  );
}

