import React from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsOffline } from '../hooks/useOnline';
import { T } from './T';
import { Icon } from './Icon';
import { colors } from '../theme';

export function OfflineBanner() {
  const insets = useSafeAreaInsets();
  const isOffline = useIsOffline();

  if (!isOffline) return null;

  return (
    <View
      style={[
        styles.banner,
        {
          paddingTop: Math.max(insets.top, Platform.OS === 'ios' ? 44 : 12) + 6,
        },
      ]}
    >
      <View style={styles.content}>
        <View style={styles.badge}>
          <View style={styles.dot} />
          <T w="b8" size={11} color="#FFFFFF" upper>Offline</T>
        </View>
        <T w="b6" size={13} color="#FFFFFF" numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
          Showing saved plans & itinerary
        </T>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: '#8E2822', // High-contrast terracotta/coral
    paddingBottom: 8,
    paddingHorizontal: 16,
    zIndex: 9999,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
    backgroundColor: 'rgba(0,0,0,0.25)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FF6B6B',
  },
});

