import { useCallback, useEffect, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../src/components/Icon';
import { DevJourneyPanel } from '../src/components/DevJourneyPanel';
import { HealLocationToggle } from '../src/components/HealLocationToggle';
import { LiveSharingToggle } from '../src/components/LiveSharingToggle';
import { tripName } from '../src/lib/tripPick';
import { HomeCityEditor } from '../src/components/HomeCityEditor';
import { Pill } from '../src/components/Pill';
import { T } from '../src/components/T';
import { TravelMapCard, travelStats } from '../src/components/TravelMapCard';
import { useTripLifecycle } from '../src/store/tripLifecycle';
import { useOnboardingStore } from '../src/store/onboarding';
import { api, type CircleMember } from '../src/api/client';
import { initialsOf, isFullMember, travellerTrip, useFamilyStore } from '../src/store/family';
import { inviteFromContact, showInviteCode } from '../src/lib/circleInvite';
import type { Me } from '../src/api/types';
import { answerRows, type BackendPreferences } from '../src/lib/preferences';
import { useWalletStore } from '../src/store/wallet';
import { colors, fonts, tint } from '../src/theme';
import { KeyboardScroll } from '../src/components/KeyboardScroll';

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const user = useOnboardingStore((s) => s.user);
  const signOut = useOnboardingStore((s) => s.signOut);
  const walletDocCount = useWalletStore((s) => s.documents.length);

  const [showDev, setShowDev] = useState(false);

  const handleSignOut = async () => {
    await signOut();
    router.replace('/(tabs)');
  };


  const resetOnboarding = useOnboardingStore((s) => s.resetOnboarding);
  const [me, setMe] = useState<Me | null>(null);
  const [answers, setAnswers] = useState<BackendPreferences | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { trips, selectedTripId, circle, load: loadFamily, join } = useFamilyStore();
  const ownTrip = travellerTrip(trips, selectedTripId, useFamilyStore.getState().plans);
  const circleMembers = (circle?.members ?? []).filter(isFullMember).filter((m) => m.inviteStatus !== 'removed');
  const [joinCode, setJoinCode] = useState('');
  const [joinFeedback, setJoinFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Packing Checklist State
  const [checklist, setChecklist] = useState<Array<{ id: string; text: string; category: string; checked: boolean }>>([
    { id: '1', text: 'Passport & Visas (or DigiLocker IDs)', category: 'Docs', checked: true },
    { id: '2', text: 'Universal travel adapter & fast chargers', category: 'Gear', checked: true },
    { id: '3', text: 'Prescription medicines & emergency first aid', category: 'Health', checked: false },
    { id: '4', text: 'Offline flight boarding pass & vouchers', category: 'Docs', checked: true },
    { id: '5', text: 'Light jackets & comfortable walking shoes', category: 'Wear', checked: false },
    { id: '6', text: 'Power bank (10,000+ mAh, carry-on only)', category: 'Gear', checked: false },
    { id: '7', text: 'Forex travel card & local emergency cash', category: 'Money', checked: false },
  ]);
  const [newChecklistText, setNewChecklistText] = useState('');


  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const handleToggleChecklist = (id: string) => {
    setChecklist((prev) =>
      prev.map((item) => (item.id === id ? { ...item, checked: !item.checked } : item))
    );
  };

  const handleAddChecklistItem = () => {
    if (!newChecklistText.trim()) return;
    const newItem = {
      id: Date.now().toString(),
      text: newChecklistText.trim(),
      category: 'Custom',
      checked: false,
    };
    setChecklist((prev) => [newItem, ...prev]);
    setNewChecklistText('');
    showToast('Added to packing checklist');
  };

  const handleRemoveChecklistItem = (id: string) => {
    setChecklist((prev) => prev.filter((item) => item.id !== id));
    showToast('Item removed');
  };



  const packedCount = checklist.filter((i) => i.checked).length;
  const progressPercent = checklist.length > 0 ? Math.round((packedCount / checklist.length) * 100) : 0;

  useEffect(() => {
    void loadFamily();
  }, [loadFamily]);

  const handleJoin = async () => {
    if (joinCode.length !== 8) {
      setJoinFeedback({ ok: false, text: 'Enter the 8-character code from the invite' });
      return;
    }
    const res = await join(joinCode);
    if (res.ok) setJoinCode('');
    setJoinFeedback(res.ok ? { ok: true, text: `You're following ${res.tripTitle}` } : { ok: false, text: res.message });
  };

  const handleMemberCode = (member: CircleMember) => {
    if (member.inviteCode) showInviteCode(member, member.inviteCode);
  };

  // Identity from GET /v1/me, answers from GET /v1/me/preferences.
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [profile, prefs] = await Promise.all([api.me(), api.getPreferences(), useTripLifecycle.getState().loadTravelMap()]);
      setMe(profile);
      setAnswers(prefs.preferences);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load your profile.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRetake = () => {
    resetOnboarding();
    router.replace('/(tabs)');
  };

  const displayName = me?.name ?? user?.name ?? '';
  const displayEmail = me?.email ?? user?.email ?? null;
  const displayPhone = me?.phone ?? user?.phone ?? null;
  const displayAge = me?.age ?? null;
  const contactLine = [displayEmail, displayPhone, displayAge != null ? `Age ${displayAge}` : null].filter(Boolean).join(' · ');
  const displayInitials = initialsOf(displayName, displayEmail);

  const followingCount = trips.filter((t) => t.role === 'circle' && t.status !== 'completed').length;
  // Trips = finished trips; places = unique destinations on the travel map.
  const travelMap = useTripLifecycle((s) => s.travelMap);
  const stats = travelMap ? travelStats(travelMap) : null;

  return (
    <KeyboardScroll
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{
        paddingTop: insets.top + 16,
        paddingHorizontal: 20,
        paddingBottom: insets.bottom + 40,
        gap: 18,
      }}
    >
      {/* Top Header with Back Button */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to Home"
          onPress={() => router.back()}
          style={{
            width: 42,
            height: 42,
            borderRadius: 21,
            backgroundColor: colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: colors.line,
          }}
        >
          <Icon name="back" color={colors.cream} size={18} />
        </Pressable>

        <T w="b8" size={17} color={colors.cream} numberOfLines={1} style={{ flexShrink: 1, marginHorizontal: 8 }}>Traveler Profile</T>

        <View style={{ width: 42 }} />
      </View>

      {/* User Identity Card */}
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: 22,
          padding: 20,
          alignItems: 'center',
          gap: 12,
          borderWidth: 1,
          borderColor: colors.line,
        }}
      >
        {/* Profile Photo */}
        <View
          style={{
            width: 70,
            height: 70,
            borderRadius: 35,
            backgroundColor: colors.surface2,
            borderWidth: 1.5,
            borderColor: colors.line,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <T w="b8" size={24} color={colors.marigold}>
            {displayInitials}
          </T>
        </View>

        {/* Name + Bio */}
        <View style={{ alignItems: 'center', gap: 3 }}>
          <T w="d7" size={21} color={colors.cream}>{displayName}</T>
          {contactLine ? (
            <T size={11.5} color={colors.muted} style={{ marginTop: 2, textAlign: 'center' }}>{contactLine}</T>
          ) : null}
          {loadError ? (
            <Pressable accessibilityRole="button" onPress={load}>
              <T size={11.5} color={colors.coral} style={{ marginTop: 2, textAlign: 'center' }}>{loadError} Tap to retry.</T>
            </Pressable>
          ) : null}
        </View>

        {/* Profile Stats / Details */}
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-around',
            width: '100%',
            backgroundColor: colors.surface2,
            borderRadius: 14,
            paddingVertical: 10,
            paddingHorizontal: 12,
            marginTop: 2,
          }}
        >
          <View style={{ alignItems: 'center', gap: 2 }}>
            <T w="b8" size={15} color={colors.cream}>{followingCount}</T>
            <T size={10.5} color={colors.muted}>Following</T>
          </View>
          <View style={{ width: 1, backgroundColor: colors.line }} />
          <View style={{ alignItems: 'center', gap: 2 }}>
            <T w="b8" size={15} color={colors.cream}>{stats?.trips ?? '—'}</T>
            <T size={10.5} color={colors.muted}>Trips</T>
          </View>
          <View style={{ width: 1, backgroundColor: colors.line }} />
          <View style={{ alignItems: 'center', gap: 2 }}>
            <T w="b8" size={15} color={colors.cream}>{stats?.places ?? '—'}</T>
            <T size={10.5} color={colors.muted}>Places</T>
          </View>
        </View>
      </View>

      <TravelMapCard />

      {/* Travel Wallet Navigation Card - Minimal Apple Wallet Style */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open Travel Wallet"
        onPress={() => router.push('/wallet')}
        style={{
          backgroundColor: colors.surface,
          borderRadius: 20,
          padding: 16,
          gap: 12,
          borderWidth: 1,
          borderColor: colors.line,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: colors.surface2,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="ticket" color={colors.marigold} size={18} />
            </View>
            <View style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <T w="d7" size={17} color={colors.cream} numberOfLines={1}>
                Travel Wallet
              </T>
              <T size={11.5} color={colors.muted} numberOfLines={1}>
                {walletDocCount} passes & documents stored offline
              </T>
            </View>
          </View>

          <Icon name="arrow" color={colors.muted} size={16} />
        </View>

        {/* Minimal Category Dots */}
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surface2 }}>
            <T size={10.5} color={colors.muted}>Tickets</T>
          </View>
          <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surface2 }}>
            <T size={10.5} color={colors.muted}>ID Cards</T>
          </View>
          <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surface2 }}>
            <T size={10.5} color={colors.muted}>e-Passport</T>
          </View>
          <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surface2 }}>
            <T size={10.5} color={colors.muted}>Bookings</T>
          </View>
          <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surface2 }}>
            <T size={10.5} color={colors.muted}>Visas</T>
          </View>
        </View>
      </Pressable>

      {/* 1. Packing Checklist Section */}
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: 22,
          padding: 18,
          gap: 14,
          borderWidth: 1,
          borderColor: colors.line,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: colors.surface2,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="check" color={colors.marigold} size={18} strokeWidth={2.4} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="d7" size={17} color={colors.cream} numberOfLines={1}>Packing Checklist</T>
              <T size={11.5} color={colors.muted} numberOfLines={1}>
                {packedCount} of {checklist.length} packed · {progressPercent}% ready
              </T>
            </View>
          </View>

          <Pill
            label={`${progressPercent}%`}
            bg={progressPercent === 100 ? tint(colors.green, 0.25) : tint(colors.marigold, 0.2)}
            fg={progressPercent === 100 ? colors.mint : colors.marigold}
            size={11}
            w="b8"
            px={8}
            py={4}
          />
        </View>

        {/* Minimal Progress Bar */}
        <View style={{ height: 6, backgroundColor: colors.surface2, borderRadius: 3, overflow: 'hidden' }}>
          <View
            style={{
              height: '100%',
              width: `${progressPercent}%`,
              backgroundColor: progressPercent === 100 ? colors.mint : colors.marigold,
              borderRadius: 3,
            }}
          />
        </View>

        {/* Items List */}
        <View style={{ gap: 8 }}>
          {checklist.map((item) => (
            <View
              key={item.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                backgroundColor: colors.surface2,
                paddingVertical: 10,
                paddingHorizontal: 12,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: item.checked ? tint(colors.green, 0.3) : colors.line,
                gap: 10,
              }}
            >
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: item.checked }}
                accessibilityLabel={item.text}
                onPress={() => handleToggleChecklist(item.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}
              >
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 6,
                    backgroundColor: item.checked ? colors.mint : colors.surface,
                    borderWidth: 1.5,
                    borderColor: item.checked ? colors.mint : colors.line,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {item.checked && <Icon name="check" color="#1C1917" size={13} strokeWidth={3} />}
                </View>
                <T
                  w={item.checked ? 'b5' : 'b7'}
                  size={12.5}
                  color={item.checked ? colors.muted : colors.cream}
                  style={{ flexShrink: 1, ...(item.checked ? { textDecorationLine: 'line-through' as const } : null) }}
                  numberOfLines={2}
                >
                  {item.text}
                </T>
              </Pressable>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: colors.surface }}>
                  <T size={9.5} color={colors.muted}>{item.category}</T>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Remove item"
                  hitSlop={8}
                  onPress={() => handleRemoveChecklistItem(item.id)}
                >
                  <Icon name="close" color={colors.muted} size={14} />
                </Pressable>
              </View>
            </View>
          ))}
        </View>

        {/* Add custom item input */}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
          <TextInput
            value={newChecklistText}
            onChangeText={setNewChecklistText}
            placeholder="Add packing item…"
            placeholderTextColor={colors.muted}
            accessibilityLabel="New packing item"
            onSubmitEditing={handleAddChecklistItem}
            style={{
              flex: 1,
              height: 40,
              backgroundColor: colors.surface2,
              borderRadius: 14,
              paddingHorizontal: 12,
              color: colors.cream,
              fontFamily: fonts.b5,
              fontSize: 12.5,
              borderWidth: 1,
              borderColor: colors.line,
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add checklist item"
            onPress={handleAddChecklistItem}
            style={{
              height: 40,
              paddingHorizontal: 14,
              borderRadius: 14,
              backgroundColor: colors.marigold,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <T w="b8" size={12.5} color={colors.onMarigold}>+ Add</T>
          </Pressable>
        </View>
      </View>

      {/* Family Circle: invite codes per member (traveller) or join with a code (family) */}
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: 22,
          padding: 18,
          gap: 12,
          borderWidth: 1,
          borderColor: colors.line,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
            <Icon name="people" color={colors.marigold} size={18} />
            <T w="b8" size={15} color={colors.cream} numberOfLines={1}>Your Family Circle</T>
          </View>
          {ownTrip ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Invite family from contacts" onPress={() => void inviteFromContact()}>
              <T w="b7" size={12} color={colors.marigold}>+ Invite</T>
            </Pressable>
          ) : null}
        </View>

        {ownTrip ? (
          <>
            <T size={12} color={colors.muted}>
              Each person gets their own 8-character code for {ownTrip.title}. They join in the Live tab, signed in with the number you invited.
            </T>
            {circleMembers.length === 0 ? (
              <T size={12} color={colors.muted}>No one invited yet.</T>
            ) : (
              circleMembers.map((m) => (
                <View
                  key={m.id}
                  style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.surface2, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, gap: 8 }}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <T w="b7" size={13} color={colors.cream} numberOfLines={1}>{m.name}</T>
                    <T size={11} color={colors.muted} numberOfLines={1}>{m.phone}</T>
                  </View>
                  {m.inviteStatus === 'accepted' ? (
                    <T w="b7" size={12} color={colors.mint} style={{ flexShrink: 0 }}>Joined</T>
                  ) : (
                    <Pressable accessibilityRole="button" accessibilityLabel={`Invite code for ${m.name}`} onPress={() => handleMemberCode(m)}>
                      <T w="d7" size={16} color={colors.marigold} style={{ letterSpacing: 2 }}>
                        {m.inviteCode ?? '—'}
                      </T>
                    </Pressable>
                  )}
                </View>
              ))
            )}
          </>
        ) : (
          <>
            <T size={12} color={colors.muted}>Join with a code: enter the 8-character code a traveller sent you.</T>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={joinCode}
                onChangeText={(text) => {
                  setJoinCode(text.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                  if (joinFeedback) setJoinFeedback(null);
                }}
                placeholder="8-character code"
                placeholderTextColor={colors.muted}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={8}
                accessibilityLabel="Invite code"
                style={{ flex: 1, height: 40, backgroundColor: colors.surface2, borderRadius: 12, paddingHorizontal: 12, color: colors.cream, fontFamily: fonts.b7, fontSize: 13, letterSpacing: 1 }}
              />
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleJoin()}
                style={{ paddingHorizontal: 16, height: 40, borderRadius: 12, backgroundColor: colors.marigold, alignItems: 'center', justifyContent: 'center' }}
              >
                <T w="b8" size={12.5} color={colors.onMarigold}>Join</T>
              </Pressable>
            </View>
            {joinFeedback ? (
              <T size={11} color={joinFeedback.ok ? colors.mint : colors.coral}>{joinFeedback.text}</T>
            ) : null}
          </>
        )}
      </View>

      {/* Travel Preferences (the 7 onboarding answers + home city, from GET /v1/me/preferences) */}
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: 22,
          padding: 16,
          gap: 12,
          borderWidth: 1,
          borderColor: colors.line,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <T w="b8" size={14} color={colors.cream}>Travel Preferences</T>
          <Pressable accessibilityRole="button" accessibilityLabel="Retake the travel questions" onPress={handleRetake}>
            <T w="b7" size={12} color={colors.marigold}>Retake ↺</T>
          </Pressable>
        </View>
        {answers ? (
          <>
            <HomeCityEditor city={answers.homeCity} onSaved={(view) => setAnswers(view.preferences)} />
            {answerRows(answers)
              .filter((row) => row.label !== 'Home city')
              .map((row) => <SettingRow key={row.label} label={row.label} value={row.value} icon={row.icon} />)}
          </>
        ) : (
          <T size={12} color={colors.muted}>{loadError ? 'Not loaded.' : 'Loading…'}</T>
        )}
      </View>

      {/* App Preferences & Settings */}
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: 22,
          padding: 16,
          gap: 12,
          borderWidth: 1,
          borderColor: colors.line,
        }}
      >
        <Pressable
          accessibilityRole="text"
          delayLongPress={600}
          onLongPress={() => setShowDev((v) => !v)}
        >
          <T w="b8" size={14} color={colors.cream}>App Settings</T>
        </Pressable>
        <SettingRow label="Default Currency" value="Indian Rupee (₹ INR)" icon="ticket" />
        {ownTrip ? <LiveSharingToggle tripId={ownTrip.id} tripName={tripName(ownTrip, useFamilyStore.getState().plans[ownTrip.id])} bordered /> : null}
        <HealLocationToggle />
        {showDev && <DevJourneyPanel />}
      </View>

      {/* Sign Out Button */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Log out of Tavira"
        onPress={handleSignOut}
        style={{
          height: 50,
          borderRadius: 25,
          borderWidth: 1.5,
          borderColor: colors.coral,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          marginTop: 6,
        }}
      >
        <T w="b8" size={14} color={colors.coral}>Log Out / Switch Account</T>
      </Pressable>

      {/* Instant Feedback Toast */}
      {toastMessage && (
        <View
          style={{
            backgroundColor: '#1C1917',
            paddingVertical: 10,
            paddingHorizontal: 16,
            borderRadius: 14,
            alignItems: 'center',
            borderWidth: 1,
            borderColor: colors.line,
          }}
        >
          <T w="b7" size={12.5} color={colors.cream}>
            {toastMessage}
          </T>
        </View>
      )}

    </KeyboardScroll>
  );
}



function SettingRow({ label, value, icon }: { label: string; value: string; icon: any }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderBottomColor: tint(colors.line, 0.4),
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
        <Icon name={icon} color={colors.marigold} size={15} />
        <T size={13} color={colors.cream} numberOfLines={1}>{label}</T>
      </View>
      <T size={12} color={colors.muted} w="b6" numberOfLines={1} style={{ flexShrink: 1, textAlign: 'right', maxWidth: '62%' }}>{value}</T>
    </View>
  );
}
