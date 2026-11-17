import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from "react-native";
import { useEvent } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../Icon";
import { T } from "../T";
import { colors, tint } from "../../theme";

interface Props {
  onGetStarted: () => void;
}

export function WelcomeScreen({ onGetStarted }: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const reduceMotion = useReduceMotion();

  // Video: full card width (screen - 24*2 scroll padding - 24*2 card padding),
  // shrunk on short screens (iPhone SE) so Get Started stays visible.
  const videoSize = Math.round(
    Math.min(width - 96, Math.max(150, height * 0.3)),
  );

  // Staggered entrance for headline, features, CTA
  const enter = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;
  const entered = useRef(false);
  const runEntrance = useCallback(() => {
    if (entered.current) return;
    entered.current = true;
    if (reduceMotion) {
      enter.forEach((v) => v.setValue(1));
      return;
    }
    Animated.stagger(
      150,
      enter.map((v) =>
        Animated.timing(v, {
          toValue: 1,
          duration: 420,
          delay: 200,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ),
    ).start();
  }, [enter, reduceMotion]);
  useEffect(() => {
    if (reduceMotion) runEntrance();
    // Fallback in case the video never starts (e.g. decode failure)
    const t = setTimeout(runEntrance, 1200);
    return () => clearTimeout(t);
  }, [reduceMotion, runEntrance]);
  const enterStyle = (i: number) => ({
    opacity: enter[i],
    transform: [
      {
        translateY: enter[i].interpolate({
          inputRange: [0, 1],
          outputRange: [14, 0],
        }),
      },
    ],
  });

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 24,
          paddingHorizontal: 24,
          paddingBottom: 12,
          flexGrow: 1,
          gap: 20,
        }}
      >
        {/* Top Header */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Image
            source={require("../../../assets/logo.png")}
            style={{ width: 44, height: 44, flexShrink: 0 }}
            resizeMode="contain"
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T
              w="b8"
              size={18}
              color={colors.marigold}
              style={{ letterSpacing: 0.5 }}
            >
              TAVIRA
            </T>
            <T size={12} color={colors.muted} numberOfLines={1}>
              Voice-First Travel Intelligence
            </T>
          </View>
        </View>

        {/* Hero Card */}
        <View
          style={{
            backgroundColor: colors.surface,
            borderRadius: 30,
            padding: 24,
            gap: 18,
            borderWidth: 1,
            borderColor: colors.line,
          }}
        >
          <MascotVideo
            size={videoSize}
            reduceMotion={reduceMotion}
            onStart={runEntrance}
          />

          <Animated.View style={[{ gap: 8 }, enterStyle(0)]}>
            <T w="d8" size={32} color={colors.cream} style={{ lineHeight: 36 }}>
              AI-powered,{"\n"}voice-first travel assistant.
            </T>
            <T size={15} color={colors.muted} style={{ lineHeight: 22 }}>
              Speak your dream trip out loud. Tavira calculates seamless trains,
              flights, stays, cabs, and daily pacing from your doorstep.
            </T>
          </Animated.View>

          {/* Value Props */}
          <Animated.View
            style={[
              {
                gap: 14,
                paddingTop: 6,
                borderTopWidth: 1,
                borderTopColor: colors.line,
              },
              enterStyle(1),
            ]}
          >
            <FeatureRow
              icon="sparkles"
              title="Voice-first ease"
              desc="No endless tabs or forms. Just talk like you would to a travel buddy."
            />
            <FeatureRow
              icon="compass"
              title="Hyper-personalized"
              desc="Customized to your budget, train class, diet, and travel pace."
            />
            <FeatureRow
              icon="shield"
              title="You stay in control"
              desc="Clear costs, zero surprise fees, and you book it yourself, we never charge you."
            />
          </Animated.View>
        </View>
      </ScrollView>
      {/* CTA Section (pinned so it is always visible, even on iPhone SE) */}
      <Animated.View
        style={[
          {
            gap: 12,
            paddingHorizontal: 24,
            paddingTop: 12,
            paddingBottom: insets.bottom + 16,
          },
          enterStyle(2),
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Get Started"
          onPress={onGetStarted}
          style={({ pressed }) => ({
            backgroundColor: pressed ? colors.darkBrown : colors.marigold,
            height: 56,
            borderRadius: 28,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            paddingHorizontal: 20,
            shadowColor: pressed ? colors.darkBrown : colors.marigold,
            shadowOffset: { width: 0, height: 6 },
            shadowOpacity: 0.35,
            shadowRadius: 14,
          })}
        >
          <T w="b8" size={17} color={colors.onMarigold}>
            Get Started
          </T>
          <Icon
            name="arrow"
            color={colors.onMarigold}
            size={20}
            strokeWidth={2.5}
          />
        </Pressable>

        <T size={12} color={colors.muted} style={{ textAlign: "center" }}>
          Takes under 2 minutes to personalize your experience
        </T>
      </Animated.View>
    </View>
  );
}

function useReduceMotion() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => alive && setOn(v));
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setOn,
    );
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return on;
}

const BUBBLE_IN_MS = 800;
const BUBBLE_OUT_MS = 3500;

function MascotVideo({
  size,
  reduceMotion,
  onStart,
}: {
  size: number;
  reduceMotion: boolean;
  onStart: () => void;
}) {
  const [firstFrame, setFirstFrame] = useState(false);
  const bubble = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const player = useVideoPlayer(
    require("../../../assets/video/mascot-hello.mp4"),
    (p) => {
      p.loop = false;
      p.muted = true;
    },
  );
  const { isPlaying } = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  const playBubble = useCallback(() => {
    clearTimers();
    bubble.stopAnimation();
    bubble.setValue(0);
    timers.current.push(
      setTimeout(() => {
        Animated.spring(bubble, {
          toValue: 1,
          friction: 5,
          tension: 140,
          useNativeDriver: true,
        }).start();
      }, BUBBLE_IN_MS),
      setTimeout(() => {
        Animated.timing(bubble, {
          toValue: 0,
          duration: 300,
          useNativeDriver: true,
        }).start();
      }, BUBBLE_OUT_MS),
    );
  }, [bubble]);

  // Autoplay once (unless Reduce Motion)
  useEffect(() => {
    if (reduceMotion) {
      player.pause();
      bubble.setValue(1);
      return;
    }
    player.play();
    playBubble();
    return clearTimers;
  }, [reduceMotion, player, playBubble, bubble]);

  useEffect(() => {
    if (isPlaying) onStart();
  }, [isPlaying, onStart]);

  const replay = () => {
    if (reduceMotion) return;
    player.currentTime = 0;
    player.play();
    playBubble();
  };

  const showPoster = reduceMotion || !firstFrame;

  return (
    <Pressable
      onPress={replay}
      accessibilityRole="button"
      accessibilityLabel="Tavira mascot waving hello. Tap to replay."
      style={{ width: size, height: size, alignSelf: "center" }}
    >
      <View
        style={{
          flex: 1,
          borderRadius: 24,
          overflow: "hidden",
          backgroundColor: colors.surface2,
        }}
      >
        {!reduceMotion && (
          <VideoView
            player={player}
            style={{ flex: 1 }}
            contentFit="cover"
            nativeControls={false}
            allowsPictureInPicture={false}
            onFirstFrameRender={() => setFirstFrame(true)}
          />
        )}
        {showPoster && (
          <Image
            source={require("../../../assets/video/mascot-hello-poster.jpg")}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              width: "100%",
              height: "100%",
            }}
            resizeMode="cover"
          />
        )}
      </View>

      {/* Comic speech bubble, top-right */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: -12,
          right: -10,
          opacity: bubble,
          transform: [
            {
              scale: bubble.interpolate({
                inputRange: [0, 1],
                outputRange: [0.4, 1],
              }),
            },
          ],
        }}
      >
        <View
          style={{
            backgroundColor: "#FFFFFF",
            borderRadius: 18,
            paddingHorizontal: 14,
            paddingVertical: 8,
            shadowColor: "#000",
            shadowOpacity: 0.25,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 3 },
            elevation: 4,
          }}
        >
          <T w="b8" size={16} color={colors.cream}>
            Hello! 👋
          </T>
        </View>
        {/* tail pointing down-left toward the mascot */}
        <View
          style={{
            position: "absolute",
            bottom: -8,
            left: 18,
            width: 0,
            height: 0,
            borderLeftWidth: 6,
            borderRightWidth: 10,
            borderTopWidth: 10,
            borderLeftColor: "transparent",
            borderRightColor: "transparent",
            borderTopColor: "#FFFFFF",
          }}
        />
      </Animated.View>
    </Pressable>
  );
}

function FeatureRow({
  icon,
  title,
  desc,
}: {
  icon: any;
  title: string;
  desc: string;
}) {
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 16,
          backgroundColor: colors.surface2,
          alignItems: "center",
          justifyContent: "center",
          marginTop: 2,
          flexShrink: 0,
        }}
      >
        <Icon name={icon} color={colors.marigold} size={16} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <T w="b7" size={14} color={colors.cream}>
          {title}
        </T>
        <T size={12} color={colors.muted} style={{ lineHeight: 17 }}>
          {desc}
        </T>
      </View>
    </View>
  );
}
