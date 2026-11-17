import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { UNDO_SNACK_MS, useTripLifecycle } from '../../store/tripLifecycle';
import { colors } from '../../theme';
import { Icon } from '../Icon';
import { T } from '../T';

/** App-wide snackbar at the bottom: "Trip deleted · Undo" for ~8 s, and notices like "<name> removed this trip". */
export function GlobalSnackbar() {
  const insets = useSafeAreaInsets();
  const snack = useTripLifecycle((s) => s.snack);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!snack) return undefined;
    const timer = setTimeout(() => useTripLifecycle.getState().clearSnack(snack.id), UNDO_SNACK_MS);
    return () => clearTimeout(timer);
  }, [snack]);

  if (!snack) return null;

  const undo = async () => {
    if (!snack.undo || busy) return;
    setBusy(true);
    try {
      await snack.undo();
      useTripLifecycle.getState().showSnack('Restored');
    } catch (e) {
      useTripLifecycle.getState().showSnack(e instanceof Error ? e.message : 'Could not undo', { error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        position: 'absolute',
        bottom: insets.bottom + 92,
        left: 16,
        right: 16,
        backgroundColor: colors.ink,
        borderRadius: 14,
        paddingVertical: 12,
        paddingHorizontal: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        zIndex: 9999,
        elevation: 12,
      }}
    >
      <Icon name={snack.error ? 'warn' : 'check'} color={snack.error ? colors.warnBg : colors.green} size={15} strokeWidth={2.5} />
      <T w="b8" size={13} color={colors.white} numberOfLines={2} style={{ flex: 1, minWidth: 0 }}>
        {snack.text}
      </T>
      {snack.undo ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Undo" onPress={() => void undo()} hitSlop={10} style={{ paddingHorizontal: 6 }}>
          <T w="b8" size={13} color={colors.warnBg} upper>
            {busy ? '…' : 'Undo'}
          </T>
        </Pressable>
      ) : null}
    </View>
  );
}
