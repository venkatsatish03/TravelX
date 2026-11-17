import { Pressable, View } from 'react-native';
import { useDevTools } from '../store/devTools';
import { colors, tint } from '../theme';
import { T } from './T';

export function DevJourneyPanel() {
  const on = useDevTools((s) => s.simulateDelay);
  const toggle = useDevTools((s) => s.toggleSimulateDelay);
  return (
    <View style={{ gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.line }}>
      <T w="b8" size={11} color={colors.muted} upper>
        Developer
      </T>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        accessibilityLabel="Show Simulate delay on journey stages"
        onPress={toggle}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <T w="b7" size={12.5} color={colors.ink}>
            Simulate delay on journey stages
          </T>
          <T size={11.5} color={colors.muted}>
            Sends a real delay to the server. Needs DEMO_TOOLS=1 on the backend.
          </T>
        </View>
        <View style={{ height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center', backgroundColor: on ? tint(colors.marigold, 0.14) : colors.surface2 }}>
          <T w="b8" size={12} color={on ? colors.marigold : colors.muted}>
            {on ? 'On' : 'Off'}
          </T>
        </View>
      </Pressable>
    </View>
  );
}
