import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../src/api/client';
import type { JourneyStage, StageOptions } from '../../src/api/types';
import { Icon } from '../../src/components/Icon';
import { OptionCard } from '../../src/components/OptionCard';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { T } from '../../src/components/T';
import { Toast, useToast } from '../../src/components/Toast';
import { findAlternative } from '../../src/lib/journeyActions';
import { actionFailure } from '../../src/lib/runFailure';
import { useTripJourneyState } from '../../src/store/journey';
import { colors, formatINR, tint } from '../../src/theme';

const param = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

const titles = { train: 'Change train', flight: 'Change flight', bus: 'Change bus' } as const;

function Resolved({ options }: { options: StageOptions }) {
  const lines = [options.resolvedFrom?.from, options.resolvedFrom?.to].filter((r) => r != null);
  if (!lines.length) return null;
  return (
    <View style={{ gap: 4 }}>
      {lines.map((r) => (
        <T key={`${r.input}-${r.city}`} size={12} color={colors.muted} numberOfLines={1}>
          {`${r.input} → ${r.city}`}
        </T>
      ))}
    </View>
  );
}

function Note({ text }: { text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, paddingHorizontal: 14, borderRadius: 18, backgroundColor: tint(colors.marigold, 0.14) }}>
      <View style={{ flexShrink: 0 }}>
        <Icon name="clock" color={colors.marigold} />
      </View>
      <T w="b6" size={13} color={colors.marigold} style={{ flex: 1, minWidth: 0, lineHeight: 18 }}>
        {text}
      </T>
    </View>
  );
}

export default function PickerScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ mode: string; tripId?: string; stageId?: string }>();
  const tripId = param(params.tripId);
  const stageId = param(params.stageId);
  const mode = param(params.mode);
  const stage: JourneyStage | undefined = useTripJourneyState(tripId).journey?.stages.find((s) => s.id === stageId);
  const [options, setOptions] = useState<StageOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const [sending, setSending] = useState(false);
  const { toast, show } = useToast();

  const load = useCallback(() => {
    if (!tripId || !stageId) return;
    setError(null);
    setOptions(null);
    api
      .stageOptions(tripId, stageId)
      .then((o) => {
        setOptions(o);
        setSelected(0);
      })
      .catch((e: unknown) => setError(actionFailure(e)));
  }, [tripId, stageId]);

  useEffect(load, [load]);

  const title = mode === 'train' || mode === 'flight' || mode === 'bus' ? titles[mode] : 'Change this stage';
  const chosen = options?.cards[Math.min(selected, (options?.cards.length ?? 1) - 1)];
  const current = chosen && stage && chosen.name === stage.title;

  const use = async () => {
    if (!tripId || !stage || !chosen) return;
    setSending(true);
    const res = await findAlternative(tripId, stage, `the ${chosen.depart} ${chosen.name}`);
    setSending(false);
    if (res.ok) router.back();
    else show(res.message, true);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 100, gap: 12 }}>
        <ScreenHeader title={options?.title ?? title} subtitle={options?.subtitle ?? stage?.title ?? ''} />
        {!tripId || !stageId ? (
          <T color={colors.coral}>No stage selected.</T>
        ) : error ? (
          <View style={{ gap: 12 }}>
            <T size={14} color={colors.coral}>
              {error}
            </T>
            <PrimaryButton label="Try again" onPress={load} />
          </View>
        ) : !options ? (
          <ActivityIndicator color={colors.marigold} size="large" />
        ) : (
          <>
            <Resolved options={options} />
            {options.note ? <Note text={options.note} /> : null}
            {!options.cards.length && !options.note ? <Note text="No options came back for this stage." /> : null}
            {options.cards.map((card, i) => (
              <OptionCard key={card.id} card={card} selected={i === selected} onPress={() => setSelected(i)} />
            ))}
          </>
        )}
      </ScrollView>

      {chosen ? (
        <View style={{ position: 'absolute', left: 20, right: 20, bottom: insets.bottom + 16 }}>
          <PrimaryButton
            label={current ? 'This is your current option' : `Use ${chosen.name} · ${formatINR(chosen.amount)}`}
            loading={sending}
            onPress={() => (current ? router.back() : void use())}
          />
        </View>
      ) : null}
      <Toast toast={toast} />
    </View>
  );
}
