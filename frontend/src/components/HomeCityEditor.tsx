import { useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';
import type { PreferencesView } from '../api/client';
import type { HomeCity } from '../api/types';
import { saveHomeCity } from '../lib/homeCity';
import { colors, fonts, tint } from '../theme';
import { HomeCityStatus, type HomeCityState } from './HomeCityStatus';
import { Icon } from './Icon';
import { T } from './T';

interface Props {
  city: HomeCity | undefined;
  onSaved: (view: PreferencesView) => void;
}

export function HomeCityEditor({ city, onSaved }: Props) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<HomeCityState>(null);

  const save = async (value = text) => {
    if (!value.trim() || saving) return;
    setSaving(true);
    setStatus(null);
    const res = await saveHomeCity(value);
    setSaving(false);
    if (res.ok) {
      setStatus({ kind: 'saved', shown: res.shown });
      setEditing(false);
      onSaved(res.view);
    } else setStatus({ kind: 'error', message: res.message, suggestions: res.suggestions });
  };

  return (
    <View style={{ gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: tint(colors.line, 0.4) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="pin" color={colors.marigold} size={15} />
        <T size={13} color={colors.cream} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
          Home city
        </T>
        {!editing ? (
          <>
            <T size={12} color={colors.muted} w="b6" numberOfLines={1} style={{ flexShrink: 1, textAlign: 'right', maxWidth: '52%' }}>
              {city?.name ?? 'Not answered'}
            </T>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Change home city"
              hitSlop={8}
              style={{ flexShrink: 0 }}
              onPress={() => {
                setText(city?.label ?? city?.name ?? '');
                setStatus(null);
                setEditing(true);
              }}
            >
              <T w="b7" size={12} color={colors.marigold}>
                Change
              </T>
            </Pressable>
          </>
        ) : null}
      </View>
      {editing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput
            value={text}
            onChangeText={(t) => {
              setText(t);
              if (status?.kind === 'error') setStatus(null);
            }}
            placeholder="Your home city, e.g. Hyderabad"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Home city"
            autoCapitalize="words"
            autoCorrect={false}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => void save()}
            style={{
              flex: 1,
              height: 40,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: status?.kind === 'error' ? colors.coral : colors.line,
              backgroundColor: colors.bg,
              paddingHorizontal: 12,
              color: colors.ink,
              fontFamily: fonts.b5,
              fontSize: 14,
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save home city"
            disabled={saving}
            onPress={() => void save()}
            style={({ pressed }) => ({ height: 40, flexShrink: 0, paddingHorizontal: 14, borderRadius: 12, justifyContent: 'center', backgroundColor: pressed ? colors.darkBrown : colors.marigold })}
          >
            {saving ? <ActivityIndicator size="small" color={colors.onMarigold} /> : <T w="b8" size={12.5} color={colors.onMarigold}>Save</T>}
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={8} onPress={() => { setEditing(false); setStatus(null); }}>
            <Icon name="close" color={colors.muted} size={15} />
          </Pressable>
        </View>
      ) : null}
      <HomeCityStatus
        state={status}
        disabled={saving}
        onPick={(picked) => {
          setText(picked);
          void save(picked);
        }}
      />
    </View>
  );
}
