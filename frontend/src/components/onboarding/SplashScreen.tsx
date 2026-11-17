import { useEffect, useRef } from 'react';
import { Animated, Easing, Image, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { T } from '../T';
import { colors } from '../../theme';

interface Props {
  onNext: () => void;
}

export function SplashScreen({ onNext }: Props) {
  const insets = useSafeAreaInsets();
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.8)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // Entrance animation
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 900,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 6,
        tension: 40,
        useNativeDriver: true,
      }),
    ]).start();

    // Pulse animation
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.06,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    pulseLoop.start();

    // Auto transition after 2.4s
    const timer = setTimeout(() => {
      onNext();
    }, 2400);

    return () => {
      clearTimeout(timer);
      pulseLoop.stop();
    };
  }, [fadeAnim, scaleAnim, pulseAnim, onNext]);

  return (
    <Pressable
      onPress={onNext}
      style={{
        flex: 1,
        backgroundColor: colors.bg,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 24,
      }}
    >
      {/* Background radial glow */}
      <View
        style={{
          position: 'absolute',
          width: 300,
          height: 300,
          borderRadius: 150,
          backgroundColor: colors.surface2,
          opacity: 0.35,
        }}
      />

      <Animated.View
        style={{
          alignItems: 'center',
          gap: 20,
          opacity: fadeAnim,
          transform: [{ scale: Animated.multiply(scaleAnim, pulseAnim) }],
        }}
      >
        <View
          style={{
            width: 140,
            height: 140,
            borderRadius: 70,
            backgroundColor: 'rgba(246, 239, 227, 0.08)',
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 2,
            borderColor: colors.marigold,
            shadowColor: colors.marigold,
            shadowOffset: { width: 0, height: 8 },
            shadowOpacity: 0.35,
            shadowRadius: 20,
          }}
        >
          <Image
            source={require('../../../assets/logo.png')}
            style={{ width: 105, height: 105 }}
            resizeMode="contain"
          />
        </View>

        <View style={{ alignItems: 'center', gap: 6 }}>
          <T w="d8" size={38} color={colors.cream} style={{ letterSpacing: 1 }}>
            TAVIRA
          </T>
          <T w="b6" size={15} color={colors.marigold} style={{ letterSpacing: 0.5, textAlign: 'center' }}>
            AI · Voice-First Travel Companion
          </T>
        </View>
      </Animated.View>

      {/* Tap to continue hint */}
      <View style={{ position: 'absolute', bottom: Math.max(44, insets.bottom + 24), alignItems: 'center', gap: 8 }}>
        <T size={12} color={colors.muted}>
          Tap anywhere to continue
        </T>
        <View style={{ width: 40, height: 3, borderRadius: 2, backgroundColor: colors.marigold, opacity: 0.6 }} />
      </View>
    </Pressable>
  );
}

