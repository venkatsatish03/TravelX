import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '../../src/api/client';
import type { CommunityTripDetail } from '../../src/api/types';
import { costLine } from '../../src/components/community/TripSummaryCard';
import { IconButton } from '../../src/components/IconButton';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { T } from '../../src/components/T';
import { actionFailure } from '../../src/lib/runFailure';
import { colors, fonts, formatINR, tint } from '../../src/theme';
import { KeyboardScroll } from '../../src/components/KeyboardScroll';

const KIND = { phone: 'a phone number', email: 'an email address', url: 'a web link' } as const;

function rejectedText(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.code !== 'CONTENT_REJECTED') return null;
  const issues = (e.details as { issues?: { field: string; kind: keyof typeof KIND }[] } | undefined)?.issues ?? [];
  if (!issues.length) return 'Some of the text can’t be shared. Remove contact details and links.';
  const where = (field: string) => {
    const base = field.replace(/\[\d+\]$|\.\d+$/, '');
    return base === 'tips' ? 'the tips' : base === 'title' ? 'the title' : base;
  };
  const lines = Array.from(new Set(issues.map((i) => `Remove ${KIND[i.kind] ?? 'contact details'} from ${where(i.field)}.`)));
  return lines.join(' ');
}

const inputStyle = { borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, paddingHorizontal: 12, color: colors.ink, fontFamily: fonts.b6, fontSize: 14 } as const;

export default function PublishScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tripId: string }>();
  const tripId = Array.isArray(params.tripId) ? params.tripId[0] : params.tripId;
  const [draft, setDraft] = useState<CommunityTripDetail | null>(null);
  const [title, setTitle] = useState('');
  const [tips, setTips] = useState('');
  const [showName, setShowName] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [published, setPublished] = useState<CommunityTripDetail | null>(null);

  const load = useCallback(() => {
    if (!tripId) return;
    setError(null);
    api
      .publishDraft(tripId)
      .then((d) => {
        setDraft(d);
        setTitle(d.title);
        setTips(d.tips.join('\n'));
      })
      .catch((e: unknown) => setError(actionFailure(e)));
  }, [tripId]);

  useEffect(load, [load]);

  const publish = async () => {
    if (!draft || title.trim().length < 3) return;
    setWorking(true);
    setError(null);
    try {
      const tipList = tips.split('\n').map((t) => t.trim()).filter(Boolean);
      await api.editCommunityTrip(draft.id, { title: title.trim(), tips: tipList });
      setPublished(await api.publishCommunityTrip(draft.id, showName));
    } catch (e) {
      setError(rejectedText(e) ?? actionFailure(e));
    } finally {
      setWorking(false);
    }
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));

  return (
    <KeyboardScroll containerStyle={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: insets.bottom + 40, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconButton icon="back" label="Back" onPress={back} size={40} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T w="b8" size={11} color={colors.marigold} upper numberOfLines={1}>
              Share to community
            </T>
            <T w="d7" size={18} color={colors.ink} numberOfLines={2}>
              {published ? 'Shared' : 'Check before you share'}
            </T>
          </View>
        </View>

        {published ? (
          <View style={{ gap: 12 }}>
            <T size={14} color={colors.ink} style={{ lineHeight: 20 }}>
              {`“${published.title}” is now in Shared trips. Other travellers can follow it and plan their own copy.`}
            </T>
            <PrimaryButton label="See it in the community" onPress={() => router.replace({ pathname: '/community/[cid]', params: { cid: published.id } })} />
          </View>
        ) : !draft ? (
          error ? (
            <View style={{ gap: 12 }}>
              <T size={14} color={colors.coral}>
                {error}
              </T>
              <PrimaryButton label="Try again" onPress={load} />
            </View>
          ) : (
            <ActivityIndicator color={colors.marigold} size="large" />
          )
        ) : (
          <>
            <T size={12.5} color={colors.muted} style={{ lineHeight: 18 }}>
              Your home area, event names and venues, booking references and other people’s names are left out.
            </T>
            <View style={{ gap: 5 }}>
              <T w="b8" size={11.5} color={colors.muted} upper>
                Title
              </T>
              <TextInput value={title} onChangeText={setTitle} accessibilityLabel="Title" maxLength={120} style={{ ...inputStyle, height: 44 }} />
            </View>
            <View style={{ gap: 5 }}>
              <T w="b8" size={11.5} color={colors.muted} upper>
                Tips (one per line)
              </T>
              <TextInput
                value={tips}
                onChangeText={setTips}
                multiline
                accessibilityLabel="Tips"
                placeholder="What should someone know before taking this trip?"
                placeholderTextColor={colors.muted}
                style={{ ...inputStyle, minHeight: 96, paddingTop: 10, textAlignVertical: 'top' }}
              />
            </View>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: showName }}
              onPress={() => setShowName((v) => !v)}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14 }}
            >
              <T w="b7" size={13.5} color={colors.ink} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
                Show my name
              </T>
              <View style={{ flexShrink: 0, paddingHorizontal: 12, height: 28, borderRadius: 14, justifyContent: 'center', backgroundColor: showName ? tint(colors.marigold, 0.14) : colors.surface2 }}>
                <T w="b8" size={12} color={showName ? colors.marigold : colors.muted}>
                  {showName ? 'Yes' : 'No'}
                </T>
              </View>
            </Pressable>

            <View style={{ backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 8 }}>
              <T w="b8" size={13} color={colors.ink} numberOfLines={2}>
                {`${draft.origin} → ${draft.destination} · ${draft.durationDays} ${draft.durationDays === 1 ? 'day' : 'days'}`}
              </T>
              <T size={12.5} color={colors.muted}>
                {costLine(draft)}
              </T>
              {draft.itinerary.map((leg, i) => (
                <View key={`${leg.title}-${i}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                  <T size={12.5} color={colors.ink} style={{ flex: 1, minWidth: 0 }} numberOfLines={1}>
                    {leg.title}
                  </T>
                  {leg.amount != null ? (
                    <T w="b7" size={12.5} color={colors.ink} style={{ flexShrink: 0 }}>
                      {formatINR(leg.amount)}
                    </T>
                  ) : null}
                </View>
              ))}
            </View>

            {error ? (
              <T size={13.5} color={colors.coral} style={{ lineHeight: 19 }}>
                {error}
              </T>
            ) : null}
            <PrimaryButton label="Share to community" loading={working} onPress={() => void publish()} />
          </>
        )}
      </KeyboardScroll>
  );
}
