import { Pressable, ScrollView, View } from 'react-native';
import { tabBarSpace } from '../../src/components/TabBar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../../src/components/Icon';
import { T } from '../../src/components/T';
import { TripList } from '../../src/components/TripList';
import { openSpeak } from '../../src/lib/openSpeak';
import { colors } from '../../src/theme';

export default function TripsScreen() {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 14, paddingHorizontal: 16, paddingBottom: tabBarSpace(insets.bottom), gap: 16 }}
      showsVerticalScrollIndicator={false}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ gap: 2, flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="ticket" color={colors.marigold} size={17} />
            <T w="b8" size={12.5} color={colors.marigold} style={{ letterSpacing: 0.5, flexShrink: 1 }} numberOfLines={1}>
              TAVIRA TRIPS
            </T>
          </View>
          <T w="d7" size={22} color={colors.ink} numberOfLines={1}>
            Your journeys
          </T>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Plan a new trip by voice"
          onPress={() => openSpeak()}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 36, paddingHorizontal: 12, borderRadius: 18, flexShrink: 0, marginLeft: 12, backgroundColor: colors.marigold }}
        >
          <Icon name="mic" color={colors.onMarigold} size={14} />
          <T w="b8" size={12} color={colors.onMarigold} numberOfLines={1}>
            New trip
          </T>
        </Pressable>
      </View>
      <TripList />
    </ScrollView>
  );
}
