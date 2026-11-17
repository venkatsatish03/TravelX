import { ActivityIndicator, Pressable, View } from 'react-native';
import { MascotMic } from '../MascotMic';
import { T } from '../T';
import { colors } from '../../theme';
import { MAX_RECORDING_MS, type useVoiceInput } from '../../hooks/useVoiceInput';

type Voice = ReturnType<typeof useVoiceInput>;

interface Props {
  voice: Voice;
  disabled?: boolean;
  compact?: boolean;
  idleHint: string;
}

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function SmallButton({ label, onPress, primary }: { label: string; onPress: () => void; primary?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        paddingHorizontal: 18,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: primary ? (pressed ? colors.darkBrown : colors.marigold) : colors.surface,
        borderWidth: primary ? 0 : 1,
        borderColor: colors.line,
      })}
    >
      <T w="b8" size={13} color={primary ? colors.onMarigold : colors.ink}>
        {label}
      </T>
    </Pressable>
  );
}

export function MicPanel({ voice, disabled, compact, idleHint }: Props) {
  const size = compact ? 64 : 88;

  if (voice.phase === 'recording') {
    return (
      <View style={{ alignItems: 'center', gap: 12 }} accessibilityLiveRegion="polite">
        <MascotMic size={size} listening level={voice.level} onPress={() => void voice.stop()} accessibilityLabel="Stop recording" />
        <T w="b8" size={15} color={colors.ink}>
          Listening · {clock(voice.durationMs)} / {clock(MAX_RECORDING_MS)}
        </T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10 }}>
          <SmallButton label="Cancel" onPress={() => void voice.cancel()} />
          <SmallButton label="Stop" primary onPress={() => void voice.stop()} />
        </View>
      </View>
    );
  }

  if (voice.phase === 'transcribing') {
    return (
      <View style={{ alignItems: 'center', gap: 10, paddingVertical: 12 }} accessibilityLiveRegion="polite">
        <ActivityIndicator color={colors.marigold} />
        <T w="b7" size={14} color={colors.ink}>
          Transcribing…
        </T>
      </View>
    );
  }

  return (
    <View style={{ alignItems: 'center', gap: 10 }}>
      <MascotMic
        size={size}
        disabled={disabled}
        onPress={() => void voice.start()}
        accessibilityLabel="Record your trip by voice"
      />
      {voice.phase === 'denied' ? (
        <T size={13} color={colors.coral} style={{ textAlign: 'center' }}>
          Microphone is off. You can type your trip instead.
        </T>
      ) : voice.phase === 'error' && voice.error ? (
        <View style={{ alignItems: 'center', gap: 8 }} accessibilityLiveRegion="polite">
          <T size={13} color={colors.coral} style={{ textAlign: 'center' }}>
            {voice.error.message}
          </T>
          {voice.error.retry ? <SmallButton label="Retry" onPress={voice.retry} /> : null}
        </View>
      ) : (
        <T size={12} color={colors.muted} style={{ textAlign: 'center' }}>
          {idleHint}
        </T>
      )}
    </View>
  );
}
