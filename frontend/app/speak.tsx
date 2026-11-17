import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AgentProgress } from '../src/components/AgentProgress';
import { Icon } from '../src/components/Icon';
import { IconButton } from '../src/components/IconButton';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { T } from '../src/components/T';
import { Composer, type ComposerHandle } from '../src/components/speak/Composer';
import { MicPanel } from '../src/components/speak/MicPanel';
import { HomeCityPrompt } from '../src/components/speak/HomeCityPrompt';
import { useAgentRun } from '../src/hooks/useAgentRun';
import { replyMessage, type ReplyTurn } from '../src/lib/agentReply';
import { useVoiceInput } from '../src/hooks/useVoiceInput';
import { colors } from '../src/theme';

const param = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || null;

export default function SpeakScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tripId?: string; prefill?: string; executionId?: string; cloneTitle?: string }>();
  const executionId = param(params.executionId);
  const cloneTitle = param(params.cloneTitle);
  const startTrip = executionId ? null : param(params.tripId);
  const watchTrip = executionId ? param(params.tripId) : null;
  const prefill = param(params.prefill);
  const prefilled = prefill ? `${prefill.trimEnd()} ` : '';
  const [text, setText] = useState(prefilled);
  const [sent, setSent] = useState<{ request: string; turns: ReplyTurn[]; tripId: string | null } | null>(null);
  const [fromVoice, setFromVoice] = useState(false);
  const composer = useRef<ComposerHandle>(null);

  const openJourney = useCallback((tripId: string) => {
    router.replace({ pathname: '/journey/[tripId]', params: { tripId } });
  }, []);
  const run = useAgentRun(openJourney);

  const voice = useVoiceInput((heard) => {
    setText(heard);
    setFromVoice(true);
    requestAnimationFrame(() => composer.current?.focusSend());
  });

  const watched = useRef(false);
  useEffect(() => {
    if (!executionId || !watchTrip || watched.current) return;
    watched.current = true;
    setSent({ request: `Use the shared trip “${cloneTitle ?? 'a community trip'}”`, turns: [], tripId: watchTrip });
    run.watch(executionId, watchTrip);
  }, [executionId, watchTrip, cloneTitle, run]);

  useEffect(() => {
    if (voice.phase === 'denied') composer.current?.focusInput();
  }, [voice.phase]);

  useEffect(() => {
    if (!prefilled || executionId) return undefined;
    const t = setTimeout(() => composer.current?.focusAtEnd(), 350);
    return () => clearTimeout(t);
  }, [prefilled, executionId]);

  const showPrefillHint = Boolean(prefilled) && !sent && !fromVoice && text.trim().length > 0 && text.startsWith(prefilled.trim());

  const busy = run.phase === 'running';
  const replying = run.phase === 'needs_input';

  const send = () => {
    const message = text.trim();
    if (!message || busy) return;
    setText('');
    setFromVoice(false);
    if (replying && sent) {
      const tripId = run.tripId ?? sent.tripId;
      const turns = [...sent.turns, { question: run.question ?? 'Tavira needed more detail', answer: message }];
      setSent({ ...sent, turns, tripId });
      run.start(replyMessage(sent.request, turns), tripId);
      return;
    }
    setSent({ request: message, turns: [], tripId: startTrip });
    run.start(message, startTrip);
  };

  const tryAgain = () => {
    if (!sent) return;
    if (watchTrip && !run.question && !sent.turns.length) run.start(`Plan this trip: ${cloneTitle ?? 'the shared trip'}`, watchTrip);
    else run.start(replyMessage(sent.request, sent.turns), run.tripId ?? sent.tripId);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior="padding">
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingTop: insets.top + 16, paddingHorizontal: 20, paddingBottom: 24, gap: 18, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <IconButton icon="close" label="Close" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minWidth: 0, marginHorizontal: 8 }}>
            <Icon name="sparkles" color={colors.marigold} size={16} />
            <T w="b8" size={14} color={colors.marigold} upper numberOfLines={1} style={{ letterSpacing: 0.5, flexShrink: 1 }}>
              {watchTrip ? 'Shared trip' : startTrip ? 'Change this trip' : 'New trip'}
            </T>
          </View>
          <View style={{ width: 44 }} />
        </View>

        <View style={{ gap: 6 }}>
          <T w="d7" size={30} style={{ lineHeight: 34 }}>
            {watchTrip ? 'Planning your copy' : startTrip ? 'What should change?' : 'Where are you going?'}
          </T>
          <T size={13} color={colors.muted} style={{ lineHeight: 19 }}>
            {watchTrip
              ? 'Tavira is planning this shared trip for your dates and home city.'
              : startTrip
              ? 'Say or type the change. Tavira updates this trip’s journey.'
              : 'Say or type the whole trip once: where, when, and who’s going. Tavira plans it from your home city.'}
          </T>
        </View>

        {sent ? (
          <View style={{ backgroundColor: colors.surface, borderRadius: 22, padding: 18, gap: 12, borderWidth: 1, borderColor: colors.line }}>
            <View style={{ gap: 4 }}>
              <T size={11} color={colors.muted} upper w="b7">
                You asked
              </T>
              <T w="b7" size={15} color={colors.ink} style={{ lineHeight: 21 }}>
                {sent.request}
              </T>
            </View>

            {sent.turns.map((turn, i) => (
              <View key={`${i}-${turn.answer}`} style={{ gap: 4, paddingTop: 10, borderTopWidth: 1, borderColor: colors.line }}>
                <T size={11} color={colors.muted} upper w="b7">
                  Tavira asked
                </T>
                <T size={13.5} color={colors.inkMuted} style={{ lineHeight: 19 }}>
                  {turn.question}
                </T>
                <T size={11} color={colors.muted} upper w="b7" style={{ marginTop: 4 }}>
                  You answered
                </T>
                <T w="b7" size={15} color={colors.ink} style={{ lineHeight: 21 }}>
                  {turn.answer}
                </T>
              </View>
            ))}

            {busy && run.steps.length === 0 ? (
              <T size={13} color={colors.muted}>
                Waiting for Tavira…
              </T>
            ) : null}
            {run.steps.length > 0 ? (
              <AgentProgress steps={run.steps} state={run.phase === 'failed' ? 'failed' : replying ? 'paused' : 'running'} />
            ) : null}

            {run.phase === 'failed' ? (
              <View style={{ gap: 12 }} accessibilityLiveRegion="polite">
                {run.failure?.kind === 'home_city' ? (
                  <HomeCityPrompt onSaved={tryAgain} />
                ) : (
                  <>
                    <T size={14} color={colors.coral} style={{ lineHeight: 20 }}>
                      {run.failure?.message}
                    </T>
                    {run.failure?.kind === 'signed_out' || run.failure?.kind === 'no_backend' ? null : (
                      <PrimaryButton label="Try again" onPress={tryAgain} />
                    )}
                  </>
                )}
                {__DEV__ && run.failure?.raw ? (
                  <T size={10.5} color={colors.muted} selectable>
                    {run.failure.raw}
                  </T>
                ) : null}
              </View>
            ) : null}

            {replying ? (
              <View style={{ gap: 6, paddingTop: 12, borderTopWidth: 1, borderColor: colors.line }} accessibilityLiveRegion="polite">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Icon name="sparkles" color={colors.marigold} size={14} />
                  <T w="b8" size={11} color={colors.marigold} upper>
                    Tavira asks
                  </T>
                </View>
                <T w="b7" size={15} color={colors.ink} style={{ lineHeight: 21 }}>
                  {run.question ?? 'Tavira needs a little more detail to continue.'}
                </T>
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={{ flex: 1, justifyContent: 'center', paddingVertical: 8 }}>
          {busy ? null : (
            <MicPanel
              voice={voice}
              compact={Boolean(sent)}
              idleHint={replying ? 'Tap to answer by voice' : 'Tap to speak · up to 60 seconds'}
            />
          )}
        </View>
      </ScrollView>

      <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 12, backgroundColor: colors.bg }}>
        <Composer
          ref={composer}
          value={text}
          onChange={setText}
          onSend={send}
          disabled={busy || voice.phase === 'recording' || voice.phase === 'transcribing'}
          highlight={fromVoice}
          placeholder={replying ? 'Type your answer' : startTrip ? 'Type the change' : 'Type your trip'}
        />
        {fromVoice ? (
          <T size={11.5} color={colors.muted} style={{ marginTop: 6, marginLeft: 6 }}>
            Check the text, fix anything, then tap Send.
          </T>
        ) : showPrefillHint ? (
          <T size={11.5} color={colors.muted} style={{ marginTop: 6, marginLeft: 6 }}>
            Add dates and who’s going, then Send
          </T>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}
