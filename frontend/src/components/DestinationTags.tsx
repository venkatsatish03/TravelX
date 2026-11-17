import { View } from 'react-native';
import type { Destination } from '../data/destinations';
import { colors } from '../theme';
import { T } from './T';

/** Region, season and category chips, shown below a destination photo (never on top of it). */
export function DestinationTags({ destination }: { destination: Destination }) {
  const tags = [
    { key: 'region', label: `${destination.flag} ${destination.isInternational ? 'International' : 'Domestic'}`, fg: colors.cream },
    { key: 'season', label: destination.seasonName, fg: colors.marigold },
    { key: 'tag', label: destination.tag.toUpperCase(), fg: colors.cream },
  ];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {tags.map((t) => (
        <View
          key={t.key}
          style={{
            maxWidth: '100%',
            backgroundColor: colors.surface2,
            paddingVertical: 4,
            paddingHorizontal: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.line,
          }}
        >
          <T size={11} color={t.fg} w="b6" numberOfLines={1}>
            {t.label}
          </T>
        </View>
      ))}
    </View>
  );
}
