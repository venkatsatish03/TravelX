import { Switch, View } from 'react-native';
import { ensureHealPermission, ensureTrackingConsent, HEAL_LOCATION_REASON, revokeTrackingConsent } from '../lib/healLocation';
import { useHealLocation } from '../store/healLocation';
import { colors, tint } from '../theme';
import { Icon } from './Icon';
import { T } from './T';

export function HealLocationToggle() {
  const enabled = useHealLocation((s) => s.enabled);

  const toggle = async (next: boolean) => {
    if (!next) {
      useHealLocation.getState().setEnabled(false);
      await revokeTrackingConsent();
      return;
    }
    useHealLocation.getState().setEnabled(true);
    if (await ensureHealPermission(true)) await ensureTrackingConsent();
  };

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: tint(colors.line, 0.4) }}>
      <Icon name="pin" color={colors.marigold} size={15} />
      <View style={{ flex: 1, gap: 2 }}>
        <T size={13} color={colors.cream}>Location on trip days</T>
        <T size={11.5} color={colors.muted} style={{ lineHeight: 16 }}>
          {`${HEAL_LOCATION_REASON}. Only while a journey is open, never in the background.`}
        </T>
      </View>
      <Switch
        accessibilityLabel="Location on trip days"
        accessibilityRole="switch"
        accessibilityState={{ checked: enabled }}
        value={enabled}
        onValueChange={(v) => void toggle(v)}
        trackColor={{ false: colors.line, true: colors.marigold }}
        thumbColor={colors.white}
      />
    </View>
  );
}
