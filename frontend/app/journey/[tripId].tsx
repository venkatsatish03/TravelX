import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Speech from 'expo-speech';
import type { Journey, JourneyStage } from '../../src/api/types';
import { Icon } from '../../src/components/Icon';
import { IconButton } from '../../src/components/IconButton';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { T } from '../../src/components/T';
import { Toast, useToast } from '../../src/components/Toast';
import { AlternativeSheet } from '../../src/components/journey/AlternativeSheet';
import { CircleJourneyLink } from '../../src/components/journey/CircleJourneyLink';
import { JourneyTimeline } from '../../src/components/journey/JourneyTimeline';
import { NEEDS_INTERNET, OfflineLabel } from '../../src/components/journey/OfflineLabel';
import { useTripLocation } from '../../src/hooks/useTripLocation';
import { useStageHandlers } from '../../src/hooks/useStageHandlers';
import { useTripJourney } from '../../src/hooks/useTripJourney';
import * as actions from '../../src/lib/journeyActions';
import { dayOf, headlineTotal, readAloudText } from '../../src/lib/journeyText';
import { useFamilyStore } from '../../src/store/family';
import { useJourneyStore, type TripJourney } from '../../src/store/journey';
import { colors, formatINR } from '../../src/theme';
import { KeyboardScroll } from '../../src/components/KeyboardScroll';
import { confirmFinish, FinishPrompt } from '../../src/components/trips/FinishPrompt';
import { openTripMenu } from '../../src/components/trips/tripMenu';
import { destinationOf } from '../../src/lib/tripPick';
import { canUndoFinish, useTripLifecycle } from '../../src/store/tripLifecycle';

function FinishedHeader({ tripId, completedAt, onError }: { tripId: string; completedAt: string; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    const res = await useTripLifecycle.getState().undoFinish(tripId);
    setBusy(false);
    if (!res.ok) onError(res.message ?? 'Could not reopen this trip');
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.mint, padding: 14 }}>
      <Icon name="check" color={colors.mint} size={18} strokeWidth={2.5} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T w="b8" size={14.5} color={colors.ink} numberOfLines={1}>
          {`Trip finished · ${dayOf(completedAt)}`}
        </T>
        <T size={12} color={colors.muted} numberOfLines={2}>
          It’s on your travel map. This journey is read-only now.
        </T>
      </View>
      {canUndoFinish(completedAt) ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Undo finishing this trip" disabled={busy} onPress={() => void undo()} hitSlop={8} style={{ paddingHorizontal: 6 }}>
          <T w="b8" size={13} color={colors.marigold}>
            {busy ? '…' : 'Undo'}
          </T>
        </Pressable>
      ) : null}
    </View>
  );
}

function back() {
  if (router.canGoBack()) router.back();
  else router.replace('/(tabs)');
}

function ReadAloud({ journey }: { journey: Journey }) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => void Speech.stop(), []);
  const toggle = () => {
    if (speaking) {
      void Speech.stop();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    Speech.speak(readAloudText(journey), {
      language: 'en-IN',
      onDone: () => setSpeaking(false),
      onStopped: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={speaking ? 'Stop reading' : 'Read aloud'}
      onPress={toggle}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        height: 36,
        paddingHorizontal: 12,
        borderRadius: 18,
        flexShrink: 0,
        backgroundColor: pressed ? colors.darkBrown : colors.marigold,
      })}
    >
      <Icon name={speaking ? 'close' : 'message'} color={colors.onMarigold} size={14} />
      <T w="b8" size={12} color={colors.onMarigold}>
        {speaking ? 'Stop' : 'Read aloud'}
      </T>
    </Pressable>
  );
}

function JourneyView({ journey, tripId, state }: { journey: Journey; tripId: string; state: TripJourney }) {
  const insets = useSafeAreaInsets();
  const { toast, show } = useToast();
  const offline = state.offlineAt !== null;
  const listItem = useFamilyStore((s) => s.trips.find((t) => t.id === tripId || t.slug === tripId));
  const finished = listItem?.status === 'completed';
  // A finished trip shares no location and isn't watched by auto-heal.
  useTripLocation(finished ? null : tripId, journey, offline);
  const online = (run: () => void) => () => (offline ? show(NEEDS_INTERNET, true) : run());
  const [sheet, setSheet] = useState<{ stage: JourneyStage; intro?: string } | null>(null);
  const total = headlineTotal(journey);
  const store = useJourneyStore.getState;

  const openAlternative = useCallback((stage: JourneyStage, intro?: string) => setSheet({ stage, intro }), []);
  const confirmRemove = useCallback((stage: JourneyStage, run: () => void) => {
    if (stage.kind === 'commute') {
      Alert.alert('I’ll get there my own way', `Tavira stops planning “${stage.title}” and keeps the rest of your journey.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'My own way', onPress: run },
      ]);
      return;
    }
    Alert.alert('Remove this stage?', `Tavira removes “${stage.title}” and fills the gap if it needs to.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: run },
    ]);
  }, []);
  const handlersFor = useStageHandlers({ tripId, toast: show, openAlternative, confirmRemove, offline });
  const completedAt = listItem?.completedAt ?? null;
  const destination = destinationOf(journey) ?? listItem?.destination ?? null;
  const readOnly = finished;
  const openMenu = () =>
    listItem && openTripMenu(listItem, { name: journey.title, destination, draft: false, onDeleted: () => router.replace('/(tabs)/trips') });

  const runUndo = async () => {
    if (offline) return show(NEEDS_INTERNET, true);
    const res = await actions.undo(tripId);
    show(res.ok ? (res.message ?? 'Done') : res.message, !res.ok);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardScroll
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: insets.bottom + 40, gap: 14 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconButton icon="back" label="Back" onPress={back} size={40} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T w="b8" size={11} color={colors.marigold} upper numberOfLines={1}>
              {`Your journey · ${dayOf(journey.totals.startAt)}`}
            </T>
            <T w="d7" size={19} color={colors.ink} numberOfLines={2}>
              {journey.title}
            </T>
          </View>
          {listItem ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="More options"
              onPress={openMenu}
              style={{ width: 40, height: 40, borderRadius: 20, flexShrink: 0, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' }}
            >
              <T w="b8" size={18} color={colors.ink}>
                ⋯
              </T>
            </Pressable>
          ) : null}
        </View>

        {finished && completedAt ? <FinishedHeader tripId={tripId} completedAt={completedAt} onError={(m) => show(m, true)} /> : null}
        {listItem ? <FinishPrompt trip={listItem} endAt={journey.totals.endAt} destination={destination} /> : null}

        {state.offlineAt ? <OfflineLabel at={state.offlineAt} /> : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.surface, borderRadius: 20, padding: 16, borderWidth: 1, borderColor: colors.line }}>
          <View style={{ flex: 1, minWidth: 0, marginRight: 12 }}>
            <T size={11.5} color={colors.muted} upper w="b7" numberOfLines={1}>
              {total.label}
            </T>
            <T w="d8" size={24} color={colors.ink} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
              {formatINR(total.amount)}
            </T>
          </View>
          <ReadAloud journey={journey} />
        </View>

        <JourneyTimeline
          journey={journey}
          state={state}
          readOnly={readOnly}
          offline={offline}
          handlersFor={handlersFor}
          onUndo={() => void runUndo()}
          onDismissNotice={() => store().setNotice(tripId, null)}
          onDismissFailure={() => store().setFailure(tripId, null)}
          onDismissStageNote={() => store().setStageNote(tripId, null)}
        />

        {readOnly ? null : (
        <>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Undo the last change"
            accessibilityState={{ disabled: offline || state.pending !== null }}
            disabled={state.pending !== null}
            onPress={() => void runUndo()}
            style={({ pressed }) => ({
              flex: 1,
              height: 44,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: pressed ? colors.surface2 : colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'row',
              gap: 6,
            })}
          >
            <Icon name="refresh" color={offline ? colors.muted : colors.ink} size={14} />
            <T w="b7" size={13} color={offline ? colors.muted : colors.ink} numberOfLines={1}>
              Undo last change
            </T>
          </Pressable>
        </View>

        <CircleJourneyLink tripId={tripId} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share this trip to the community"
          onPress={online(() => router.push({ pathname: '/publish/[tripId]', params: { tripId } }))}
          style={({ pressed }) => ({ height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.selectedLine, backgroundColor: pressed ? colors.surface2 : colors.surface, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 })}
        >
          <Icon name="people" color={colors.marigold} size={14} />
          <T w="b8" size={13} color={colors.marigold}>
            Share to community
          </T>
        </Pressable>

        <PrimaryButton label="Change this trip" onPress={online(() => router.push({ pathname: '/speak', params: { tripId } }))} />

        {listItem?.role === 'traveller' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Finished this trip"
            onPress={online(() => confirmFinish(tripId, destination, (m) => show(m, true)))}
            style={({ pressed }) => ({ height: 48, borderRadius: 24, borderWidth: 1.5, borderColor: colors.mint, backgroundColor: pressed ? colors.surface2 : colors.surface, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 })}
          >
            <T w="b8" size={14} color={colors.mint}>
              Finished this trip ✓
            </T>
          </Pressable>
        ) : null}
        </>
        )}
      </KeyboardScroll>

      <AlternativeSheet
        stage={sheet?.stage ?? null}
        intro={sheet?.intro}
        onClose={() => setSheet(null)}
        onFind={(stage, hint) => {
          setSheet(null);
          void actions.findAlternative(tripId, stage, hint).then((res) => {
            if (res.ok) show('Finding an alternative… Tavira is re-planning this stage.');
            else if (!res.inline) show(res.message, true);
          });
        }}
        onPick={(stage, mode) => {
          setSheet(null);
          router.push({ pathname: '/pick/[mode]', params: { mode, tripId, stageId: stage.id } });
        }}
      />
      <Toast toast={toast} />
    </View>
  );
}

export default function JourneyScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tripId?: string }>();
  const tripId = (Array.isArray(params.tripId) ? params.tripId[0] : params.tripId) ?? null;
  const role = useFamilyStore((s) => s.trips.find((t) => t.id === tripId || t.slug === tripId)?.role);
  const state = useTripJourney(tripId);

  useEffect(() => {
    if (role === 'circle' && tripId) router.replace({ pathname: '/family-journey', params: { tripId } });
  }, [role, tripId]);

  if (state.journey && tripId && role !== 'circle') return <JourneyView journey={state.journey} tripId={tripId} state={state} />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 12, paddingHorizontal: 20, gap: 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <IconButton icon="back" label="Back" onPress={back} size={40} />
        <T w="d7" size={19} color={colors.ink} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
          Your journey
        </T>
      </View>
      {!tripId ? (
        <T color={colors.coral}>No trip selected.</T>
      ) : state.error && !state.loading ? (
        <View style={{ gap: 14 }}>
          <T size={14} color={colors.coral} style={{ lineHeight: 20 }}>
            {state.error}
          </T>
          <PrimaryButton label="Try again" onPress={() => void state.reload()} />
        </View>
      ) : (
        <ActivityIndicator color={colors.marigold} size="large" />
      )}
    </View>
  );
}
