import { View } from 'react-native';
import { colors, tint } from '../../theme';
import type { StageStatus } from '../../api/types';
import type { StageBooking } from '../../store/journey';
import { Icon } from '../Icon';
import { T } from '../T';

interface Tone {
  bg: string;
  fg: string;
}

const tones = {
  neutral: { bg: colors.surface2, fg: colors.inkMuted },
  brand: { bg: tint(colors.marigold, 0.12), fg: colors.marigold },
  ok: { bg: tint(colors.mint, 0.12), fg: colors.mint },
  warn: { bg: colors.warnBg, fg: colors.warnFg },
} satisfies Record<string, Tone>;

function Chip({ tone, label, check }: { tone: Tone; label: string; check?: boolean }) {
  return (
    <View
      accessible
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 12,
        backgroundColor: tone.bg,
        maxWidth: '100%',
      }}
    >
      {check ? (
        <Icon name="check" color={tone.fg} size={11} strokeWidth={3} />
      ) : (
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tone.fg }} />
      )}
      <T w="b8" size={11.5} color={tone.fg} numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </T>
    </View>
  );
}

export function StageStatusChip({ status }: { status: StageStatus | undefined }) {
  switch (status ?? 'planned') {
    case 'on_board':
      return <Chip tone={tones.brand} label="On board" />;
    case 'done':
      return <Chip tone={tones.neutral} label="Done" check />;
    case 'took_other':
      return <Chip tone={tones.warn} label="Took another way" />;
    default:
      return <Chip tone={tones.neutral} label="Planned" />;
  }
}

export function BookingChip({ booking, refLabel }: { booking: StageBooking | undefined; refLabel?: string }) {
  if (booking?.status === 'confirmed') {
    const label = booking.reference && refLabel ? `Booked · ${refLabel} ${booking.reference}` : 'Booked';
    return <Chip tone={tones.ok} label={label} check />;
  }
  if (booking?.status === 'handoff') return <Chip tone={tones.brand} label="Waiting for the reference" />;
  return <Chip tone={tones.neutral} label="Not booked" />;
}
