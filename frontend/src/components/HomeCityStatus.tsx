import { Pressable, View } from 'react-native';
import { colors, tint } from '../theme';
import { Icon } from './Icon';
import { T } from './T';

export type HomeCityState =
  | { kind: 'saved'; shown: string }
  | { kind: 'error'; message: string; suggestions: string[] }
  | null;

interface Props {
  state: HomeCityState;
  onPick: (city: string) => void;
  disabled?: boolean;
}

export function HomeCityStatus({ state, onPick, disabled }: Props) {
  if (!state) return null;
  if (state.kind === 'saved') {
    return (
      <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="check" color={colors.mint} size={13} strokeWidth={2.6} />
        <T w="b7" size={12.5} color={colors.mint}>
          {`Home city: ${state.shown}`}
        </T>
      </View>
    );
  }
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
      <T size={12.5} color={colors.coral}>
        {state.message}
      </T>
      {state.suggestions.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {state.suggestions.map((city) => (
            <Pressable
              key={city}
              accessibilityRole="button"
              accessibilityLabel={`Use ${city} as home city`}
              disabled={disabled}
              onPress={() => onPick(city)}
              style={({ pressed }) => ({
                height: 34,
                paddingHorizontal: 14,
                borderRadius: 17,
                borderWidth: 1,
                borderColor: colors.selectedLine,
                backgroundColor: pressed ? tint(colors.marigold, 0.16) : tint(colors.marigold, 0.08),
                justifyContent: 'center',
              })}
            >
              <T w="b8" size={13} color={colors.marigold}>
                {city}
              </T>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
