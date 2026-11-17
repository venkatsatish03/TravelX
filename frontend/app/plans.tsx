import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from '../src/components/IconButton';
import { T } from '../src/components/T';
import { TripList } from '../src/components/TripList';
import { colors } from '../src/theme';

export default function PlansScreen() {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: insets.bottom + 40, gap: 16 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <IconButton icon="back" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} size={40} />
        <T w="d7" size={19} color={colors.ink} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
          Your journeys
        </T>
      </View>
      <TripList />
    </ScrollView>
  );
}
