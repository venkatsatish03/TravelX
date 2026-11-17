import { ActivityIndicator, View } from 'react-native';
import { Icon } from './Icon';
import { T } from './T';
import { colors, tint } from '../theme';
import type { RunStep } from '../hooks/useAgentRun';

export type ProgressState = 'running' | 'failed' | 'paused';

function Marker({ kind }: { kind: 'spinner' | 'done' | 'failed' | 'paused' }) {
  if (kind === 'spinner') {
    return (
      <View style={{ width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="small" color={colors.marigold} />
      </View>
    );
  }
  const tone = kind === 'failed' ? colors.coral : kind === 'paused' ? colors.marigold : colors.mint;
  const icon = kind === 'failed' ? 'close' : kind === 'paused' ? 'clock' : 'check';
  return (
    <View
      accessibilityLabel={kind === 'failed' ? 'Failed' : kind === 'paused' ? 'Waiting for you' : 'Done'}
      style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: tint(tone, 0.16), alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={icon} color={tone} size={12} strokeWidth={3} />
    </View>
  );
}

export function AgentProgress({ steps, state }: { steps: RunStep[]; state: ProgressState }) {
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 10, paddingTop: 14, borderTopWidth: 1, borderColor: colors.line }}>
      {steps.map((step, i) => {
        const current = i === steps.length - 1;
        return (
          <View key={`${i}-${step.text}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Marker kind={!current ? 'done' : state === 'running' ? 'spinner' : state} />
            <View style={{ flex: 1 }}>
              <T w={current ? 'b7' : 'b5'} size={14} color={current && state === 'failed' ? colors.coral : current ? colors.cream : colors.muted}>
                {step.text}
              </T>
              {step.detail ? (
                <T size={12} color={colors.muted}>
                  {step.detail}
                </T>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
