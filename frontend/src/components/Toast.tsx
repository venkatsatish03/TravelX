import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme';
import { Icon } from './Icon';
import { T } from './T';

export function useToast(ms = 2800) {
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const show = useCallback(
    (text: string, error = false) => {
      if (timer.current) clearTimeout(timer.current);
      setToast({ text, error });
      timer.current = setTimeout(() => setToast(null), ms);
    },
    [ms],
  );
  return { toast, show };
}

export function Toast({ toast }: { toast: { text: string; error: boolean } | null }) {
  const insets = useSafeAreaInsets();
  if (!toast) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        position: 'absolute',
        top: insets.top + 60,
        left: 20,
        right: 20,
        backgroundColor: colors.ink,
        borderRadius: 14,
        paddingVertical: 12,
        paddingHorizontal: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        zIndex: 9999,
        elevation: 12,
      }}
    >
      <View style={{ flexShrink: 0 }}>
        <Icon name={toast.error ? 'warn' : 'check'} color={toast.error ? colors.warnBg : colors.green} size={15} strokeWidth={2.5} />
      </View>
      <T w="b8" size={12.5} color={colors.white} numberOfLines={3} style={{ flex: 1, minWidth: 0 }}>
        {toast.text}
      </T>
    </View>
  );
}
