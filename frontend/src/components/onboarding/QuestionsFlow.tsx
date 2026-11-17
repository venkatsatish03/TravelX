import { useEffect, useRef, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../Icon';
import { T } from '../T';
import { colors, fonts, tint } from '../../theme';
import { useOnboardingStore } from '../../store/onboarding';
import { api, hasBackend } from '../../api/client';
import { patchForQuestion } from '../../lib/preferences';
import { saveHomeCity } from '../../lib/homeCity';
import { HomeCityStatus, type HomeCityState } from '../HomeCityStatus';
import { KeyboardScroll } from '../KeyboardScroll';

interface Props {
  onBackToIntro: () => void;
  onComplete: () => void;
}

export function QuestionsFlow({ onBackToIntro, onComplete }: Props) {
  const insets = useSafeAreaInsets();
  const [currentQuestion, setCurrentQuestion] = useState(1); // 1 to 7

  const {
    preferences,
    updatePreferences,
    toggleVibe,
    toggleTransitMode,
    toggleCompanion,
    loadPreferences,
  } = useOnboardingStore();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [cityStatus, setCityStatus] = useState<HomeCityState>(null);
  const [savedCity, setSavedCity] = useState<string | null>(null);
  const [savingCity, setSavingCity] = useState(false);

  const inflight = useRef<{ text: string; done: Promise<boolean> } | null>(null);

  const saveCity = (text: string): Promise<boolean> => {
    if (inflight.current?.text === text) return inflight.current.done;
    const done = runCitySave(text).finally(() => {
      if (inflight.current?.done === done) inflight.current = null;
    });
    inflight.current = { text, done };
    return done;
  };

  const runCitySave = async (text: string): Promise<boolean> => {
    if (!hasBackend) return true;
    setSavingCity(true);
    const res = await saveHomeCity(text);
    setSavingCity(false);
    if (res.ok) {
      setSavedCity(res.city.name);
      setCityStatus({ kind: 'saved', shown: res.shown });
      return true;
    }
    setCityStatus({ kind: 'error', message: res.message, suggestions: res.suggestions });
    return false;
  };

  const citySaveNeeded = () => {
    const city = useOnboardingStore.getState().preferences.homeCity.trim();
    return city && city !== savedCity ? city : null;
  };

  // Pre-fill with the answers already saved on the backend (empty for a new account; filled on Retake).
  useEffect(() => {
    loadPreferences().catch(() => undefined);
  }, [loadPreferences]);

  const finish = async () => {
    if (hasBackend) await api.completeOnboarding().catch(() => undefined);
    onComplete();
  };

  // Saves this question's answer (PATCH /v1/me/preferences) before moving on.
  const handleNext = async () => {
    if (saving) return;
    setSaveError(null);
    setSaving(true);
    try {
      if (currentQuestion === 1) {
        const city = citySaveNeeded();
        if (city && !(await saveCity(city))) {
          setSaving(false);
          return;
        }
      }
      if (hasBackend) {
        try {
          await api.patchPreferences(patchForQuestion(currentQuestion, preferences));
        } catch (backendErr) {
          console.warn('Could not sync preferences to backend:', backendErr);
        }
      }
      if (currentQuestion < 7) setCurrentQuestion((q) => q + 1);
      else await finish();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save your answer. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleBack = () => {
    setSaveError(null);
    if (currentQuestion > 1) {
      setCurrentQuestion((q) => q - 1);
    } else {
      onBackToIntro();
    }
  };

  // Skip leaves this question unanswered (nothing is saved for it).
  const handleSkip = async () => {
    if (saving) return;
    setSaveError(null);
    if (currentQuestion < 7) {
      setCurrentQuestion((q) => q + 1);
      return;
    }
    setSaving(true);
    try {
      await finish();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not finish. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const progressPercent = (currentQuestion / 7) * 100;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Top Header Bar */}
      <View
        style={{
          paddingTop: insets.top + 12,
          paddingHorizontal: 20,
          paddingBottom: 14,
          backgroundColor: colors.bg,
          gap: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.line,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={handleBack}
            style={{
              flexShrink: 0,
              width: 40,
              height: 40,
              borderRadius: 20,
              backgroundColor: colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Icon name="back" color={colors.cream} size={18} />
          </Pressable>

          <View style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
            <T w="b8" size={14} color={colors.marigold} numberOfLines={1} style={{ letterSpacing: 0.5 }}>
              Question {currentQuestion} of 7
            </T>
            <T size={11} color={colors.muted} numberOfLines={1}>
              Personalizing Tavira
            </T>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip question"
            onPress={handleSkip}
            style={{
              flexShrink: 0,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 16,
              backgroundColor: colors.surface,
            }}
          >
            <T w="b7" size={13} color={colors.muted}>
              Skip
            </T>
          </Pressable>
        </View>

        {/* Progress Bar */}
        <View style={{ height: 5, backgroundColor: colors.surface, borderRadius: 3, overflow: 'hidden' }}>
          <View
            style={{
              height: '100%',
              width: `${progressPercent}%`,
              backgroundColor: colors.marigold,
              borderRadius: 3,
            }}
          />
        </View>
      </View>

      {/* Question Content */}
      <KeyboardScroll
        contentContainerStyle={{
          paddingTop: 20,
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 95,
          gap: 20,
        }}
      >
        {currentQuestion === 1 && (
          <Question1
            selected={preferences.vibes}
            onToggle={toggleVibe}
            homeCity={preferences.homeCity}
            onChangeHomeCity={(homeCity) => {
              updatePreferences({ homeCity });
              if (cityStatus) setCityStatus(null);
            }}
            onSubmitHomeCity={() => {
              const city = citySaveNeeded();
              if (city) void saveCity(city);
            }}
            cityStatus={cityStatus}
            onPickCity={(city) => {
              updatePreferences({ homeCity: city });
              void saveCity(city);
            }}
            savingCity={savingCity}
          />
        )}
        {currentQuestion === 2 && (
          <Question2
            selected={preferences.transitModes}
            onToggle={toggleTransitMode}
          />
        )}
        {currentQuestion === 3 && (
          <Question3
            selected={preferences.trainClass}
            onSelect={(val) => updatePreferences({ trainClass: val })}
          />
        )}
        {currentQuestion === 4 && (
          <Question4
            selected={preferences.budgetStyle}
            onSelect={(val) => updatePreferences({ budgetStyle: val })}
          />
        )}
        {currentQuestion === 5 && (
          <Question5
            selected={preferences.tripPace}
            onSelect={(val) => updatePreferences({ tripPace: val })}
          />
        )}
        {currentQuestion === 6 && (
          <Question6
            selected={preferences.companions}
            onToggle={toggleCompanion}
          />
        )}
        {currentQuestion === 7 && (
          <Question7
            selectedFood={preferences.foodType}
            selectedStay={preferences.stayType}
            onSelectFood={(val) => updatePreferences({ foodType: val })}
            onSelectStay={(val) => updatePreferences({ stayType: val })}
          />
        )}
        {saveError ? (
          <T size={13} color={colors.coral} style={{ lineHeight: 18 }}>
            {saveError}
          </T>
        ) : null}
      </KeyboardScroll>

      {/* Floating Bottom Navigation */}
      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          paddingTop: 12,
          paddingBottom: Math.max(insets.bottom, 16),
          paddingHorizontal: 20,
          backgroundColor: colors.bg,
          borderTopWidth: 1,
          borderTopColor: colors.line,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous question"
          onPress={handleBack}
          style={{
            flexShrink: 0,
            height: 52,
            paddingHorizontal: 18,
            borderRadius: 26,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.line,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <T w="b7" size={14} color={colors.cream}>
            Back
          </T>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={currentQuestion === 7 ? 'Complete Questions' : 'Next Question'}
          accessibilityState={{ busy: saving }}
          onPress={handleNext}
          style={({ pressed }) => ({
            flex: 1,
            minWidth: 0,
            paddingHorizontal: 14,
            height: 52,
            borderRadius: 26,
            backgroundColor: pressed ? colors.darkBrown : colors.marigold,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            shadowColor: pressed ? colors.darkBrown : colors.marigold,
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.3,
            shadowRadius: 10,
          })}
        >
          <T w="b8" size={15} color={colors.onMarigold} numberOfLines={1} style={{ flexShrink: 1 }}>
            {saving ? 'Saving…' : currentQuestion === 7 ? 'Complete & Meet Tavira' : 'Next Question'}
          </T>
          <Icon name="arrow" color={colors.onMarigold} size={18} strokeWidth={2.5} />
        </Pressable>
      </View>
    </View>
  );
}

// ==========================================
// QUESTION 1: WHAT DO YOU LOVE ON A TRIP?
// ==========================================
function Question1({
  selected,
  onToggle,
  homeCity,
  onChangeHomeCity,
  onSubmitHomeCity,
  cityStatus,
  onPickCity,
  savingCity,
}: {
  selected: string[];
  onToggle: (vibe: string) => void;
  homeCity: string;
  onChangeHomeCity: (text: string) => void;
  onSubmitHomeCity: () => void;
  cityStatus: HomeCityState;
  onPickCity: (city: string) => void;
  savingCity: boolean;
}) {
  const options = [
    { title: 'Beaches', emoji: '🏖️', desc: 'Sun, sand, waves & coastal shacks' },
    { title: 'Mountains', emoji: '🏔️', desc: 'Snow peaks, pine forests & alpine hikes' },
    { title: 'Heritage', emoji: '🏛️', desc: 'Ancient forts, temples & royal palaces' },
    { title: 'Nightlife', emoji: '🍸', desc: 'Live music, rooftop lounges & night bazaars' },
    { title: 'Adventure', emoji: '🧗', desc: 'Rafting, paragliding, skiing & treks' },
    { title: 'Food', emoji: '🍜', desc: 'Street food, regional thalis & food tours' },
    { title: 'Nature', emoji: '🌿', desc: 'Wildlife sanctuaries, waterfalls & tea estates' },
    { title: 'Spiritual', emoji: '🛕', desc: 'Sacred ghats, ashrams & meditation spots' },
    { title: 'Shopping', emoji: '🛍️', desc: 'Artisan handicrafts, silk & street markets' },
  ];

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 6 }}>
        <T w="b7" size={13} color={colors.cream}>
          Where do you usually start your trips from?
        </T>
        <View
          style={{
            height: 52,
            borderRadius: 20,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: cityStatus?.kind === 'error' ? colors.coral : colors.line,
            paddingHorizontal: 16,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <Icon name="pin" color={colors.muted} size={18} />
          <TextInput
            value={homeCity}
            onChangeText={onChangeHomeCity}
            placeholder="Your home city, e.g. Hyderabad"
            placeholderTextColor={colors.muted}
            autoCapitalize="words"
            autoCorrect={false}
            accessibilityLabel="Home city"
            returnKeyType="done"
            onEndEditing={onSubmitHomeCity}
            style={{ flex: 1, minWidth: 0, color: colors.cream, fontFamily: fonts.b5, fontSize: 15 }}
          />
        </View>
        <HomeCityStatus state={cityStatus} onPick={onPickCity} disabled={savingCity} />
      </View>

      <View style={{ gap: 4 }}>
        <T w="d7" size={26} color={colors.cream}>
          What do you love on a trip?
        </T>
        <T size={14} color={colors.muted}>
          Select all the vibes that excite you (multi-select).
        </T>
      </View>

      <View style={{ gap: 10 }}>
        {options.map((opt) => {
          const isSelected = selected.includes(opt.title);
          return (
            <Pressable
              key={opt.title}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
              onPress={() => onToggle(opt.title)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                backgroundColor: isSelected ? tint(colors.marigold, 0.12) : colors.surface,
                paddingVertical: 14,
                paddingHorizontal: 16,
                borderRadius: 20,
                borderWidth: 1.5,
                borderColor: isSelected ? colors.marigold : colors.line,
              }}
            >
              <View
                style={{
                  width: 44,
                  height: 44,
                  flexShrink: 0,
                  borderRadius: 22,
                  backgroundColor: isSelected ? colors.marigold : colors.surface2,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <T size={20}>{opt.emoji}</T>
              </View>

              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <T w="b7" size={15} color={isSelected ? colors.marigold : colors.cream}>
                  {opt.title}
                </T>
                <T size={12} color={colors.muted}>
                  {opt.desc}
                </T>
              </View>

              <View
                style={{
                  width: 24,
                  height: 24,
                  flexShrink: 0,
                  borderRadius: 12,
                  backgroundColor: isSelected ? colors.marigold : 'transparent',
                  borderWidth: 1.5,
                  borderColor: isSelected ? colors.marigold : colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isSelected && <Icon name="check" color={colors.onMarigold} size={14} strokeWidth={3} />}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ==========================================
// QUESTION 2: HOW DO YOU LIKE TO TRAVEL?
// ==========================================
function Question2({ selected, onToggle }: { selected: string[]; onToggle: (mode: string) => void }) {
  const options = [
    { title: 'Train', emoji: '🚆', desc: 'Scenic railway journeys & relaxed overnight berths' },
    { title: 'Flight', emoji: '✈️', desc: 'Fastest transit for long-distance & weekend trips' },
    { title: 'Bus', emoji: '🚌', desc: 'Overnight sleeper coaches & budget connectivity' },
    { title: 'Road Trip', emoji: '🚗', desc: 'Self-drive, cabs & exploring at your own pace' },
  ];

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 4 }}>
        <T w="d7" size={26} color={colors.cream}>
          How do you like to travel?
        </T>
        <T size={14} color={colors.muted}>
          Pick your preferred ways to move between cities.
        </T>
      </View>

      <View style={{ gap: 12 }}>
        {options.map((opt) => {
          const isSelected = selected.includes(opt.title);
          return (
            <Pressable
              key={opt.title}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
              onPress={() => onToggle(opt.title)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                backgroundColor: isSelected ? tint(colors.marigold, 0.12) : colors.surface,
                padding: 18,
                borderRadius: 22,
                borderWidth: 1.5,
                borderColor: isSelected ? colors.marigold : colors.line,
              }}
            >
              <View
                style={{
                  width: 48,
                  height: 48,
                  flexShrink: 0,
                  borderRadius: 24,
                  backgroundColor: isSelected ? colors.marigold : colors.surface2,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <T size={22}>{opt.emoji}</T>
              </View>

              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <T w="b7" size={16} color={isSelected ? colors.marigold : colors.cream}>
                  {opt.title}
                </T>
                <T size={12} color={colors.muted}>
                  {opt.desc}
                </T>
              </View>

              <View
                style={{
                  width: 24,
                  height: 24,
                  flexShrink: 0,
                  borderRadius: 12,
                  backgroundColor: isSelected ? colors.marigold : 'transparent',
                  borderWidth: 1.5,
                  borderColor: isSelected ? colors.marigold : colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isSelected && <Icon name="check" color={colors.onMarigold} size={14} strokeWidth={3} />}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ==========================================
// QUESTION 3: YOUR USUAL TRAIN CLASS
// ==========================================
function Question3({ selected, onSelect }: { selected: string; onSelect: (val: string) => void }) {
  const options = [
    { title: 'Sleeper (SL)', badge: 'Budget', desc: 'Open windows, classic breeze & economical travel' },
    { title: '3AC', badge: 'Popular', desc: 'Air-conditioned comfort with 6-berth compartments' },
    { title: '2AC', badge: 'Comfort', desc: 'Spacious 4-berth bays with privacy curtains' },
    { title: '1AC', badge: 'Premium', desc: 'Lockable coupes, bedding & quiet cabins' },
    { title: 'No preference', badge: 'Flexible', desc: 'Whatever fits the schedule & availability' },
  ];

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 4 }}>
        <T w="d7" size={26} color={colors.cream}>
          Your usual train class
        </T>
        <T size={14} color={colors.muted}>
          Tavira will prioritize this class when quoting rail tickets.
        </T>
      </View>

      <View style={{ gap: 12 }}>
        {options.map((opt) => {
          const isSelected = selected === opt.title;
          return (
            <Pressable
              key={opt.title}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              onPress={() => onSelect(opt.title)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                backgroundColor: isSelected ? tint(colors.marigold, 0.12) : colors.surface,
                padding: 16,
                borderRadius: 20,
                borderWidth: 1.5,
                borderColor: isSelected ? colors.marigold : colors.line,
              }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <T w="b8" size={16} color={isSelected ? colors.marigold : colors.cream} style={{ flexShrink: 1 }}>
                    {opt.title}
                  </T>
                  <View
                    style={{
                      flexShrink: 0,
                      paddingHorizontal: 8,
                      paddingVertical: 2,
                      borderRadius: 8,
                      backgroundColor: isSelected ? colors.marigold : colors.surface2,
                    }}
                  >
                    <T w="b7" size={10} color={isSelected ? colors.onMarigold : colors.muted} upper>
                      {opt.badge}
                    </T>
                  </View>
                </View>
                <T size={12} color={colors.muted}>
                  {opt.desc}
                </T>
              </View>

              <View
                style={{
                  width: 22,
                  height: 22,
                  flexShrink: 0,
                  borderRadius: 11,
                  borderWidth: 2,
                  borderColor: isSelected ? colors.marigold : colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isSelected && (
                  <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.marigold }} />
                )}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ==========================================
// QUESTION 4: BUDGET STYLE
// ==========================================
function Question4({ selected, onSelect }: { selected: string; onSelect: (val: string) => void }) {
  const options = [
    {
      title: 'Budget',
      emoji: '🏷️',
      price: '₹1,500 – ₹3,000 / day',
      desc: 'Value-first choices, clean hostels/budget hotels, public transit & local eateries.',
    },
    {
      title: 'Mid-range',
      emoji: '⚖️',
      price: '₹3,000 – ₹7,000 / day',
      desc: 'Comfortable private rooms, 3AC trains, mixed cabs, and reliable dining.',
    },
    {
      title: 'Comfort',
      emoji: '✨',
      price: '₹7,000+ / day',
      desc: 'Top boutique stays, flights/1AC trains, private car transfers & curated experiences.',
    },
  ];

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 4 }}>
        <T w="d7" size={26} color={colors.cream}>
          Budget style
        </T>
        <T size={14} color={colors.muted}>
          How do you prefer to spend on accommodation, travel & activities?
        </T>
      </View>

      <View style={{ gap: 12 }}>
        {options.map((opt) => {
          const isSelected = selected === opt.title;
          return (
            <Pressable
              key={opt.title}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              onPress={() => onSelect(opt.title)}
              style={{
                gap: 10,
                backgroundColor: isSelected ? tint(colors.marigold, 0.12) : colors.surface,
                padding: 18,
                borderRadius: 22,
                borderWidth: 1.5,
                borderColor: isSelected ? colors.marigold : colors.line,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                  <T size={24}>{opt.emoji}</T>
                  <T w="b8" size={17} color={isSelected ? colors.marigold : colors.cream} numberOfLines={1} style={{ flexShrink: 1, minWidth: 0 }}>
                    {opt.title}
                  </T>
                </View>

                <View
                  style={{
                    width: 22,
                    height: 22,
                    flexShrink: 0,
                    borderRadius: 11,
                    borderWidth: 2,
                    borderColor: isSelected ? colors.marigold : colors.line,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {isSelected && (
                    <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.marigold }} />
                  )}
                </View>
              </View>

              <View style={{ gap: 4 }}>
                <T w="b7" size={12} color={colors.marigold}>
                  {opt.price}
                </T>
                <T size={12} color={colors.muted} style={{ lineHeight: 18 }}>
                  {opt.desc}
                </T>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ==========================================
// QUESTION 5: TRIP PACE
// ==========================================
function Question5({ selected, onSelect }: { selected: string; onSelect: (val: string) => void }) {
  const options = [
    {
      title: 'Relaxed',
      emoji: '🧘',
      tag: '1-2 activities / day',
      desc: 'Late mornings, leisurely café afternoons, and ample downtime to soak in the destination.',
    },
    {
      title: 'Balanced',
      emoji: '🚶',
      tag: '2-4 activities / day',
      desc: 'See the top highlights with built-in buffer time to rest, explore streets, and avoid exhaustion.',
    },
    {
      title: 'Packed',
      emoji: '⚡',
      tag: '5+ activities / day',
      desc: 'Early starts, full itineraries, and checking off every must-see landmark on the map.',
    },
  ];

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 4 }}>
        <T w="d7" size={26} color={colors.cream}>
          Trip pace
        </T>
        <T size={14} color={colors.muted}>
          How full should your day-by-day itineraries be?
        </T>
      </View>

      <View style={{ gap: 12 }}>
        {options.map((opt) => {
          const isSelected = selected === opt.title;
          return (
            <Pressable
              key={opt.title}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              onPress={() => onSelect(opt.title)}
              style={{
                gap: 8,
                backgroundColor: isSelected ? tint(colors.marigold, 0.12) : colors.surface,
                padding: 18,
                borderRadius: 22,
                borderWidth: 1.5,
                borderColor: isSelected ? colors.marigold : colors.line,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                  <T size={24}>{opt.emoji}</T>
                  <T w="b8" size={17} color={isSelected ? colors.marigold : colors.cream} numberOfLines={1} style={{ flexShrink: 1, minWidth: 0 }}>
                    {opt.title}
                  </T>
                </View>

                <View
                  style={{
                    flexShrink: 0,
                    paddingHorizontal: 10,
                    paddingVertical: 3,
                    borderRadius: 10,
                    backgroundColor: isSelected ? colors.marigold : colors.surface2,
                  }}
                >
                  <T w="b7" size={11} color={isSelected ? colors.onMarigold : colors.muted}>
                    {opt.tag}
                  </T>
                </View>
              </View>

              <T size={13} color={colors.muted} style={{ lineHeight: 18 }}>
                {opt.desc}
              </T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ==========================================
// QUESTION 6: WHO DO YOU USUALLY TRAVEL WITH?
// ==========================================
function Question6({ selected, onToggle }: { selected: string[]; onToggle: (comp: string) => void }) {
  const options = [
    { title: 'Solo', emoji: '🎒', desc: 'Spontaneous freedom, solo hostels & single transit bookings' },
    { title: 'Partner', emoji: '💑', desc: 'Romantic retreats, double rooms & private dining' },
    { title: 'Family', emoji: '👨‍👩‍👧‍👦', desc: 'Kid-friendly, senior-accessible stays & interconnected cabs' },
    { title: 'Friends', emoji: '👯', desc: 'Group villas, split expenses & shared adventures' },
  ];

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 4 }}>
        <T w="d7" size={26} color={colors.cream}>
          Who do you usually travel with?
        </T>
        <T size={14} color={colors.muted}>
          Helps Tavira size room occupancies and taxi sizes accurately.
        </T>
      </View>

      <View style={{ gap: 12 }}>
        {options.map((opt) => {
          const isSelected = selected.includes(opt.title);
          return (
            <Pressable
              key={opt.title}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
              onPress={() => onToggle(opt.title)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                backgroundColor: isSelected ? tint(colors.marigold, 0.12) : colors.surface,
                padding: 18,
                borderRadius: 22,
                borderWidth: 1.5,
                borderColor: isSelected ? colors.marigold : colors.line,
              }}
            >
              <View
                style={{
                  width: 48,
                  height: 48,
                  flexShrink: 0,
                  borderRadius: 24,
                  backgroundColor: isSelected ? colors.marigold : colors.surface2,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <T size={22}>{opt.emoji}</T>
              </View>

              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <T w="b7" size={16} color={isSelected ? colors.marigold : colors.cream}>
                  {opt.title}
                </T>
                <T size={12} color={colors.muted}>
                  {opt.desc}
                </T>
              </View>

              <View
                style={{
                  width: 24,
                  height: 24,
                  flexShrink: 0,
                  borderRadius: 12,
                  backgroundColor: isSelected ? colors.marigold : 'transparent',
                  borderWidth: 1.5,
                  borderColor: isSelected ? colors.marigold : colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isSelected && <Icon name="check" color={colors.onMarigold} size={14} strokeWidth={3} />}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ==========================================
// QUESTION 7: FOOD AND STAY PREFERENCES
// ==========================================
function Question7({
  selectedFood,
  selectedStay,
  onSelectFood,
  onSelectStay,
}: {
  selectedFood: string;
  selectedStay: string;
  onSelectFood: (val: string) => void;
  onSelectStay: (val: string) => void;
}) {
  const foodOptions = [
    { title: 'Veg', emoji: '🥗', desc: 'Vegetarian' },
    { title: 'Non-veg', emoji: '🍗', desc: 'All meals' },
    { title: 'Vegan', emoji: '🥑', desc: 'Plant-based' },
    { title: 'Jain', emoji: '🌾', desc: 'No root veg' },
  ];

  const stayOptions = [
    { title: 'Hostel', emoji: '🎒', desc: 'Social & budget' },
    { title: 'Budget Hotel', emoji: '🏨', desc: 'Private & clean' },
    { title: 'Premium', emoji: '🏰', desc: 'Resorts & views' },
    { title: 'Homestay', emoji: '🏡', desc: 'Local & cozy' },
  ];

  return (
    <View style={{ gap: 24 }}>
      <View style={{ gap: 4 }}>
        <T w="d7" size={26} color={colors.cream}>
          Food and stay
        </T>
        <T size={14} color={colors.muted}>
          Your final choices to lock in customized recommendations.
        </T>
      </View>

      {/* Part A: Dietary Preference */}
      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="utensils" color={colors.marigold} size={16} />
          <T w="b8" size={14} color={colors.cream} upper>
            Dietary preference
          </T>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {foodOptions.map((opt) => {
            const isSelected = selectedFood === opt.title;
            return (
              <Pressable
                key={opt.title}
                onPress={() => onSelectFood(opt.title)}
                style={{
                  width: '48%',
                  backgroundColor: isSelected ? tint(colors.marigold, 0.14) : colors.surface,
                  borderRadius: 18,
                  padding: 14,
                  borderWidth: 1.5,
                  borderColor: isSelected ? colors.marigold : colors.line,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <T size={20}>{opt.emoji}</T>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T w="b7" size={14} color={isSelected ? colors.marigold : colors.cream} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                    {opt.title}
                  </T>
                  <T size={11} color={colors.muted} numberOfLines={2}>
                    {opt.desc}
                  </T>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Part B: Stay Preference */}
      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="bed" color={colors.marigold} size={16} />
          <T w="b8" size={14} color={colors.cream} upper>
            Preferred stay style
          </T>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {stayOptions.map((opt) => {
            const isSelected = selectedStay === opt.title;
            return (
              <Pressable
                key={opt.title}
                onPress={() => onSelectStay(opt.title)}
                style={{
                  width: '48%',
                  backgroundColor: isSelected ? tint(colors.marigold, 0.14) : colors.surface,
                  borderRadius: 18,
                  padding: 14,
                  borderWidth: 1.5,
                  borderColor: isSelected ? colors.marigold : colors.line,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <T size={20}>{opt.emoji}</T>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T w="b7" size={14} color={isSelected ? colors.marigold : colors.cream} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                    {opt.title}
                  </T>
                  <T size={11} color={colors.muted} numberOfLines={2}>
                    {opt.desc}
                  </T>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

