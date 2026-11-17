import { useEffect, useRef } from 'react';
import { Animated, Easing, Image, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

const MASCOT = require('../../assets/mascot.png');
const RING_COLOR = '#2EC4B6';

interface Props {
  size?: number;
  /** When true the mascot plays its "listening" animation (pulsing rings, head tilt, bob). */
  listening?: boolean;
  /** Optional live mic level 0..1 to make the mascot react to the voice. */
  level?: number;
  onPress?: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/** Tavira mascot used as the voice button, with an animated "listening" state. */
export function MascotMic({
  size = 88,
  listening = false,
  level = 0,
  onPress,
  disabled,
  accessibilityLabel = 'Talk to Tavira',
  style,
}: Props) {
  const float = useRef(new Animated.Value(0)).current;
  const tilt = useRef(new Animated.Value(0)).current;
  const press = useRef(new Animated.Value(1)).current;
  const voice = useRef(new Animated.Value(0)).current;
  const rings = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;

  // Gentle idle float, faster bounce while listening.
  useEffect(() => {
    const dur = listening ? 380 : 1600;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(float, { toValue: 1, duration: dur, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(float, { toValue: 0, duration: dur, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [float, listening]);

  // Head tilt + expanding sound rings while listening.
  useEffect(() => {
    if (!listening) {
      Animated.timing(tilt, { toValue: 0, duration: 200, useNativeDriver: true }).start();
      rings.forEach((r) => r.setValue(0));
      return;
    }
    const tiltLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(tilt, { toValue: 1, duration: 500, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(tilt, { toValue: -1, duration: 1000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(tilt, { toValue: 0, duration: 500, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    const ringLoops = rings.map((r, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 450),
          Animated.timing(r, { toValue: 1, duration: 1350, easing: Easing.out(Easing.quad), useNativeDriver: true }),
          Animated.timing(r, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
      ),
    );
    tiltLoop.start();
    ringLoops.forEach((l) => l.start());
    return () => {
      tiltLoop.stop();
      ringLoops.forEach((l) => l.stop());
    };
  }, [listening, tilt, rings]);

  useEffect(() => {
    Animated.timing(voice, { toValue: listening ? level : 0, duration: 100, useNativeDriver: true }).start();
  }, [voice, level, listening]);

  const onPressIn = () => Animated.spring(press, { toValue: 0.88, useNativeDriver: true, speed: 40 }).start();
  const onPressOut = () => Animated.spring(press, { toValue: 1, useNativeDriver: true, friction: 3, tension: 160 }).start();

  const translateY = float.interpolate({ inputRange: [0, 1], outputRange: [0, listening ? -5 : -4] });
  const rotate = tilt.interpolate({ inputRange: [-1, 1], outputRange: ['-8deg', '8deg'] });
  const voiceScale = voice.interpolate({ inputRange: [0, 1], outputRange: [1, 1.15] });
  const box = size * 1.6;

  return (
    <View style={[{ width: box, height: box, alignItems: 'center', justifyContent: 'center' }, style]}>
      {/* Soft glow behind the mascot */}
      <View
        style={{
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: listening ? 'rgba(46,196,182,0.22)' : 'rgba(247,148,29,0.14)',
        }}
      />
      {rings.map((r, i) => (
        <Animated.View
          key={i}
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: 2.5,
            borderColor: RING_COLOR,
            opacity: r.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.75, 0] }),
            transform: [{ scale: r.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.6] }) }],
          }}
        />
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled }}
        disabled={disabled || !onPress}
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        hitSlop={8}
      >
        <Animated.View
          style={{
            opacity: disabled ? 0.5 : 1,
            transform: [{ translateY }, { rotate }, { scale: Animated.multiply(press, voiceScale) }],
          }}
        >
          <Image source={MASCOT} style={{ width: size * 1.15, height: size * 1.15 }} resizeMode="contain" />
        </Animated.View>
      </Pressable>
    </View>
  );
}
