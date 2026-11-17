import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Crypto from '../../src/lib/uuid';
import { api } from '../../src/api/client';
import type { CommunityTripDetail, ItineraryLeg } from '../../src/api/types';
import { GROUPS, SEASONS, costLine } from '../../src/components/community/TripSummaryCard';
import { Icon, type IconName } from '../../src/components/Icon';
import { IconButton } from '../../src/components/IconButton';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { T } from '../../src/components/T';
import { Toast, useToast } from '../../src/components/Toast';
import { VoteButtons } from '../../src/components/VoteButtons';
import { seedScore } from '../../src/store/votes';
import { actionFailure } from '../../src/lib/runFailure';
import { colors, fonts, formatINR, tint } from '../../src/theme';
import { KeyboardScroll } from '../../src/components/KeyboardScroll';

const legIcon: Record<ItineraryLeg['kind'], IconName> = { road: 'car', train: 'train', flight: 'plane', stay: 'bed' };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function tomorrowIst() {
  const d = new Date(Date.now() + 5.5 * 3600000 + 86400000);
  return d.toISOString().slice(0, 10);
}

function Field({ label, value, onChange, placeholder, numeric }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; numeric?: boolean }) {
  return (
    <View style={{ gap: 5 }}>
      <T w="b8" size={11.5} color={colors.muted} upper>
        {label}
      </T>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={numeric ? 'number-pad' : 'default'}
        accessibilityLabel={label}
        style={{ height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, paddingHorizontal: 12, color: colors.ink, fontFamily: fonts.b6, fontSize: 14 }}
      />
    </View>
  );
}

function CloneForm({ trip, onDone }: { trip: CommunityTripDetail; onDone: (tripId: string, executionId: string) => void }) {
  const [startDate, setStartDate] = useState(tomorrowIst());
  const [travellers, setTravellers] = useState('1');
  const [origin, setOrigin] = useState('');
  const [budget, setBudget] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const key = useRef<string | null>(null);

  useEffect(() => {
    api.me().then((me) => setOrigin((o) => o || me.homeCity?.name || '')).catch(() => undefined);
  }, []);

  const count = Number(travellers);
  const valid = DATE.test(startDate) && Number.isInteger(count) && count >= 1 && count <= 12 && origin.trim().length >= 2;

  const submit = async () => {
    if (!valid || sending) return;
    setSending(true);
    setError(null);
    key.current = key.current ?? Crypto.randomUUID();
    try {
      const res = await api.cloneCommunityTrip(
        trip.id,
        { startDate, travellers: count, origin: origin.trim(), budgetPerPerson: budget ? Number(budget) || null : undefined },
        key.current,
      );
      key.current = null;
      onDone(res.tripId, res.executionId);
    } catch (e) {
      setError(actionFailure(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 12 }}>
      <T w="b8" size={15} color={colors.ink}>
        Use this trip
      </T>
      <Field label="Start date (YYYY-MM-DD)" value={startDate} onChange={setStartDate} />
      <Field label="Travellers" value={travellers} onChange={setTravellers} numeric />
      <Field label="Starting from" value={origin} onChange={setOrigin} placeholder="Your city" />
      <Field label="Budget per person (₹, optional)" value={budget} onChange={setBudget} numeric />
      {error ? (
        <T size={13} color={colors.coral}>
          {error}
        </T>
      ) : null}
      <PrimaryButton label={valid ? 'Plan my copy' : 'Fill in the date, travellers and city'} loading={sending} onPress={() => void submit()} />
    </View>
  );
}

export default function CommunityTripScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ cid: string }>();
  const cid = Array.isArray(params.cid) ? params.cid[0] : params.cid;
  const [trip, setTrip] = useState<CommunityTripDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [cloning, setCloning] = useState(false);
  const { toast, show } = useToast();

  const load = useCallback(() => {
    if (!cid) return;
    setError(null);
    api.communityTrip(cid).then(setTrip).catch((e: unknown) => setError(actionFailure(e)));
    api
      .myFollows()
      .then((list) => setFollowing(list.some((f) => f.id === cid)))
      .catch(() => setFollowing(false));
  }, [cid]);

  useEffect(load, [load]);

  const toggleFollow = async () => {
    if (!trip || following === null) return;
    try {
      const res = following ? await api.unfollow(trip.id) : await api.follow(trip.id);
      setFollowing(res.following);
      setTrip({ ...trip, followers: res.followers });
    } catch (e) {
      show(actionFailure(e), true);
    }
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/community'));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardScroll contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: insets.bottom + 40, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconButton icon="back" label="Back" onPress={back} size={40} />
          <T w="b8" size={11} color={colors.marigold} upper numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
            Shared trip
          </T>
        </View>

        {error ? (
          <View style={{ gap: 12 }}>
            <T size={14} color={colors.coral}>
              {error}
            </T>
            <PrimaryButton label="Try again" onPress={load} />
          </View>
        ) : !trip ? (
          <ActivityIndicator color={colors.marigold} size="large" />
        ) : (
          <>
            <View style={{ gap: 4 }}>
              <T w="b8" size={11.5} color={colors.marigold} upper numberOfLines={1}>
                {`${trip.origin} → ${trip.destination}`}
              </T>
              <T w="d7" size={22} color={colors.ink}>
                {trip.title}
              </T>
              <T size={13} color={colors.muted} numberOfLines={1}>
                {`${trip.durationDays} ${trip.durationDays === 1 ? 'day' : 'days'} · ${GROUPS[trip.group]} · ${SEASONS[trip.season]}${trip.authorDisplay ? ` · by ${trip.authorDisplay}` : ''}${trip.experience === 'travelled' ? ' · travelled' : ''}`}
              </T>
              <T w="b8" size={14} color={colors.ink} style={{ marginTop: 4 }}>
                {costLine(trip)}
              </T>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <VoteButtons id={`community-${trip.id}`} score={seedScore(trip.id)} />
            {!trip.isAuthor ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={following ? 'Unfollow this trip' : 'Follow this trip'}
                disabled={following === null}
                onPress={() => void toggleFollow()}
                style={({ pressed }) => ({ height: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center', borderWidth: 1, borderColor: colors.selectedLine, backgroundColor: following ? tint(colors.marigold, 0.12) : pressed ? colors.surface2 : colors.surface })}
              >
                <T w="b8" size={12.5} color={colors.marigold}>
                  {following ? `Following · ${trip.followers}` : `Follow · ${trip.followers}`}
                </T>
              </Pressable>
            ) : (
              <T size={12.5} color={colors.muted} style={{ flex: 1, minWidth: 0 }}>
                {`You shared this trip · ${trip.followers} following · ${trip.clones} used it`}
              </T>
            )}
            </View>

            <View style={{ backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line }}>
              {trip.itinerary.map((leg, i) => (
                <View key={`${leg.title}-${i}`} style={{ flexDirection: 'row', gap: 12, padding: 14, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
                  <View style={{ width: 32, height: 32, flexShrink: 0, borderRadius: 10, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={legIcon[leg.kind]} color={colors.ink} size={16} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <T w="b8" size={14} color={colors.ink} numberOfLines={2}>
                      {leg.title}
                    </T>
                    {leg.subtitle ? (
                      <T size={12} color={colors.muted} numberOfLines={1}>
                        {leg.subtitle}
                      </T>
                    ) : null}
                  </View>
                  {leg.amount != null ? (
                    <T w="b8" size={13} color={colors.ink} style={{ flexShrink: 0 }}>
                      {formatINR(leg.amount)}
                    </T>
                  ) : null}
                </View>
              ))}
            </View>

            {trip.tips.length ? (
              <View style={{ gap: 6 }}>
                <T w="b8" size={12} color={colors.muted} upper>
                  Tips
                </T>
                {trip.tips.map((tip) => (
                  <T key={tip} size={13} color={colors.ink} style={{ lineHeight: 19 }}>
                    {`• ${tip}`}
                  </T>
                ))}
              </View>
            ) : null}

            {trip.isAuthor ? null : cloning ? (
              <CloneForm
                trip={trip}
                onDone={(tripId, executionId) =>
                  router.replace({ pathname: '/speak', params: { tripId, executionId, cloneTitle: trip.title } })
                }
              />
            ) : (
              <PrimaryButton label="Use this trip" onPress={() => setCloning(true)} />
            )}
          </>
        )}
      </KeyboardScroll>
      <Toast toast={toast} />
    </View>
  );
}
