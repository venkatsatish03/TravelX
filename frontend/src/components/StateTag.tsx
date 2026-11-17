import { Pill } from './Pill';
import { colors, tint } from '../theme';
import type { StateLabel } from '../types';

const tones: Record<StateLabel, [string, string]> = {
  Estimate: [colors.surface2, colors.muted],
  Quote: [tint(colors.marigold, 0.16), colors.marigold],
  Optional: [tint(colors.mint, 0.14), colors.mint],
  Confirmed: [tint(colors.mint, 0.16), colors.mint],
  'Not booked': [colors.surface2, colors.muted],
  'Pay at gate': [colors.surface2, colors.muted],
};

export function StateTag({ label }: { label: StateLabel }) {
  const [bg, fg] = tones[label];
  return <Pill label={label} bg={bg} fg={fg} size={11} radius={6} px={8} py={3} />;
}
