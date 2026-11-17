import { useEffect, useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { askSharingPermission, openAppSettings, readPosition, SHARING_REASON } from '../lib/healLocation';
import { timeOf } from '../lib/journeyText';
import { useSharingStore, useTripSharing } from '../store/sharing';
import { colors, tint } from '../theme';
import { Icon } from './Icon';
import { T } from './T';

interface Props {
  tripId: string;
  tripName?: string;
  bordered?: boolean;
}

export function LiveSharingToggle({ tripId, tripName, bordered }: Props) {
  const sharing = useTripSharing(tripId);
  const on = sharing.view?.enabled === true;
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    if (!sharing.view && !sharing.loading) void useSharingStore.getState().load(tripId);
  }, [tripId, sharing.view, sharing.loading]);

  const toggle = async (next: boolean) => {
    setDenied(false);
    if (!next) {
      await useSharingStore.getState().setEnabled(tripId, false);
      return;
    }
    if ((await askSharingPermission()) !== 'granted') {
      setDenied(true);
      return;
    }
    if (!(await useSharingStore.getState().setEnabled(tripId, true))) return;
    const reading = await readPosition().catch(() => null);
    if (reading) void useSharingStore.getState().sendPoint(tripId, { lat: reading.lat, lng: reading.lng, accuracyM: reading.accuracyM, capturedAt: reading.capturedAt });
  };

  const point = sharing.view?.enabled ? sharing.view.point : null;
  const status = on ? (point ? `Sharing live location · updated ${timeOf(point.capturedAt)}` : 'Sharing live location · waiting for the first point') : SHARING_REASON;

  return (
    <View style={[{ gap: 8 }, bordered ? { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: tint(colors.line, 0.4) } : null]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="pin" color={colors.marigold} size={15} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <T w="b8" size={13.5} color={colors.ink} numberOfLines={2}>
            Share my live location with my circle
          </T>
          <T size={11.5} color={on ? colors.mint : colors.muted} style={{ lineHeight: 16 }} numberOfLines={2}>
            {tripName ? `${tripName} · ${status}` : status}
          </T>
        </View>
        <Switch
          accessibilityLabel="Share my live location with my circle"
          style={{ flexShrink: 0 }}
          accessibilityRole="switch"
          accessibilityState={{ checked: on, busy: sharing.saving }}
          value={on}
          disabled={sharing.saving || sharing.view === null}
          onValueChange={(v) => void toggle(v)}
          trackColor={{ false: colors.line, true: colors.marigold }}
          thumbColor={colors.white}
        />
      </View>
      {denied ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.warnBg, borderRadius: 12, padding: 10 }}>
          <T size={12} color={colors.warnFg} style={{ flex: 1, minWidth: 0, lineHeight: 17 }}>
            Location is off for Tavira, so sharing stays off.
          </T>
          <Pressable accessibilityRole="button" accessibilityLabel="Open Settings" onPress={openAppSettings} hitSlop={6} style={{ flexShrink: 0 }}>
            <T w="b8" size={12} color={colors.marigold} numberOfLines={1}>
              Open Settings
            </T>
          </Pressable>
        </View>
      ) : null}
      {sharing.error ? (
        <T size={12} color={colors.coral}>
          {sharing.error}
        </T>
      ) : null}
    </View>
  );
}
