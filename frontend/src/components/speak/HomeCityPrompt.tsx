import { useEffect, useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { saveHomeCity } from '../../lib/homeCity';
import { colors, fonts } from '../../theme';
import { HomeCityStatus, type HomeCityState } from '../HomeCityStatus';
import { PrimaryButton } from '../PrimaryButton';
import { T } from '../T';

const CONTINUE_AFTER_MS = 1400;

export function HomeCityPrompt({ onSaved }: { onSaved: () => void }) {
  const [city, setCity] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<HomeCityState>(null);
  const done = useRef(onSaved);
  done.current = onSaved;

  useEffect(() => {
    if (status?.kind !== 'saved') return undefined;
    const t = setTimeout(() => done.current(), CONTINUE_AFTER_MS);
    return () => clearTimeout(t);
  }, [status]);

  const save = async (text = city) => {
    if (!text.trim() || saving || status?.kind === 'saved') return;
    setSaving(true);
    setStatus(null);
    const res = await saveHomeCity(text);
    setSaving(false);
    if (res.ok) {
      setCity(res.city.name);
      setStatus({ kind: 'saved', shown: res.shown });
    } else setStatus({ kind: 'error', message: res.message, suggestions: res.suggestions });
  };

  return (
    <View style={{ gap: 10 }} accessibilityLiveRegion="polite">
      <T w="b7" size={15} color={colors.ink}>
        Where are you starting from?
      </T>
      <T size={12.5} color={colors.muted}>
        Tavira plans new trips from your home city. It’s saved to your profile.
      </T>
      <TextInput
        value={city}
        onChangeText={(t) => {
          setCity(t);
          if (status?.kind === 'error') setStatus(null);
        }}
        placeholder="Your city, e.g. Hyderabad"
        placeholderTextColor={colors.muted}
        accessibilityLabel="Where are you starting from?"
        autoFocus
        editable={status?.kind !== 'saved'}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        style={{
          height: 48,
          borderRadius: 24,
          borderWidth: 1,
          borderColor: status?.kind === 'error' ? colors.coral : colors.line,
          backgroundColor: colors.bg,
          paddingHorizontal: 16,
          color: colors.ink,
          fontFamily: fonts.b5,
          fontSize: 15,
        }}
      />
      <HomeCityStatus
        state={status}
        disabled={saving}
        onPick={(picked) => {
          setCity(picked);
          void save(picked);
        }}
      />
      <PrimaryButton
        label={status?.kind === 'saved' ? 'Planning…' : 'Save and plan'}
        loading={saving}
        onPress={() => void save()}
      />
    </View>
  );
}
