import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { JourneyStage } from '../../api/types';
import { pickerMode } from '../../lib/journeyStages';
import { colors, tint } from '../../theme';
import { PrimaryButton } from '../PrimaryButton';
import { T } from '../T';

const HINTS = [
  { label: 'Best option', hint: undefined },
  { label: 'Cheaper', hint: 'cheaper' },
  { label: 'Faster', hint: 'faster' },
] as const;

interface Props {
  stage: JourneyStage | null;
  intro?: string;
  onClose: () => void;
  onFind: (stage: JourneyStage, hint?: string) => void;
  onPick: (stage: JourneyStage, mode: 'train' | 'flight') => void;
}

export function AlternativeSheet({ stage, intro, onClose, onFind, onPick }: Props) {
  const insets = useSafeAreaInsets();
  const [choice, setChoice] = useState(0);
  useEffect(() => setChoice(0), [stage?.id]);
  const mode = stage ? pickerMode(stage) : null;

  return (
    <Modal visible={stage !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close" style={{ flex: 1, backgroundColor: 'rgba(28,25,23,0.45)' }} onPress={onClose} />
      {stage ? (
        <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '88%' }}>
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 20, gap: 14 }}>
          <View style={{ gap: 4 }}>
            <T w="b8" size={11} color={colors.marigold} upper>
              Find an alternative
            </T>
            <T w="d7" size={19} color={colors.ink} numberOfLines={2}>
              {stage.title}
            </T>
            <T size={12.5} color={colors.muted} style={{ lineHeight: 18 }}>
              {intro ?? 'Tavira re-plans this stage and anything it affects before your next fixed event.'}
            </T>
          </View>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            {HINTS.map((h, i) => {
              const on = i === choice;
              return (
                <Pressable
                  key={h.label}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => setChoice(i)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 38,
                    paddingHorizontal: 6,
                    borderRadius: 19,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 1,
                    borderColor: on ? colors.selectedLine : colors.line,
                    backgroundColor: on ? tint(colors.marigold, 0.1) : colors.surface,
                  }}
                >
                  <T w={on ? 'b8' : 'b6'} size={13} color={on ? colors.marigold : colors.ink} numberOfLines={1}>
                    {h.label}
                  </T>
                </Pressable>
              );
            })}
          </View>

          <PrimaryButton label="Find alternative" onPress={() => onFind(stage, HINTS[choice].hint)} />
          {mode ? (
            <Pressable accessibilityRole="button" onPress={() => onPick(stage, mode)} style={{ alignSelf: 'center', padding: 6, maxWidth: '100%' }}>
              <T w="b7" size={13} numberOfLines={1} color={colors.marigold} style={{ textDecorationLine: 'underline' }}>
                {`Change ${mode} · see all options`}
              </T>
            </Pressable>
          ) : null}
          </ScrollView>
        </View>
      ) : null}
    </Modal>
  );
}
