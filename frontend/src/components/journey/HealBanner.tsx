import { Pressable, View } from 'react-native';
import { colors, tint } from '../../theme';
import type { JourneyNotice } from '../../store/journey';
import { Icon, type IconName } from '../Icon';
import { T } from '../T';

const looks: Record<JourneyNotice['variant'], { bg: string; border: string; fg: string; sub: string; icon: IconName }> = {
  healed: { bg: colors.surface, border: colors.selectedLine, fg: colors.ink, sub: colors.inkMuted, icon: 'sparkles' },
  minor: { bg: colors.surface2, border: colors.line, fg: colors.ink, sub: colors.inkMuted, icon: 'clock' },
  failed: { bg: colors.warnBg, border: tint(colors.warnFg, 0.25), fg: colors.warnFg, sub: colors.warnFg, icon: 'warn' },
};

interface Props {
  notice: JourneyNotice;
  onUndo?: () => void;
  onDismiss?: () => void;
}

export function HealBanner({ notice, onUndo, onDismiss }: Props) {
  const look = looks[notice.variant];
  const iconTint = notice.variant === 'failed' ? colors.warnFg : colors.marigold;
  const canUndo = Boolean(onUndo) && notice.variant === 'healed';

  return (
    <View
      accessibilityRole="alert"
      style={{
        backgroundColor: look.bg,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: look.border,
        padding: 14,
        flexDirection: 'row',
        alignItems: notice.reason ? 'flex-start' : 'center',
        gap: 12,
      }}
    >
      <View
        style={{
          width: 32,
          height: 32,
          flexShrink: 0,
          borderRadius: 16,
          backgroundColor: tint(iconTint, 0.12),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={look.icon} color={iconTint} size={16} strokeWidth={2.2} />
      </View>

      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <T w="b8" size={notice.reason ? 14 : 13} color={look.fg} numberOfLines={2} style={{ lineHeight: 19 }}>
          {notice.title}
        </T>
        {notice.reason ? (
          <T w="b5" size={12.5} color={look.sub} style={{ lineHeight: 18 }}>
            {notice.reason}
          </T>
        ) : null}
      </View>

      {canUndo ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Undo journey change"
          hitSlop={8}
          onPress={onUndo}
          style={({ pressed }) => ({
            flexShrink: 0,
            paddingHorizontal: 12,
            height: 30,
            borderRadius: 15,
            justifyContent: 'center',
            backgroundColor: pressed ? tint(colors.marigold, 0.2) : tint(colors.marigold, 0.12),
          })}
        >
          <T w="b8" size={12} color={colors.marigold}>
            Undo
          </T>
        </Pressable>
      ) : null}

      {onDismiss ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={10} onPress={onDismiss} style={{ paddingTop: 2, flexShrink: 0 }}>
          <Icon name="close" color={colors.muted} size={14} strokeWidth={2.2} />
        </Pressable>
      ) : null}
    </View>
  );
}
