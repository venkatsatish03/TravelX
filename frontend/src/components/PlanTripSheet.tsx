import { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid, type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { openSpeak } from '../lib/openSpeak';
import { colors, tint } from '../theme';
import { Icon } from './Icon';
import { PrimaryButton } from './PrimaryButton';
import { T } from './T';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const label = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
const longLabel = (d: Date) => `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** "Trip to Munnar from 20 Nov to 24 Nov", or "… from 20 Nov" when the end is left open. */
export function tripPrefill(place: string, start: Date, end: Date | null) {
  return end ? `Trip to ${place} from ${label(start)} to ${label(end)}` : `Trip to ${place} from ${label(start)}`;
}

const usePlanTripSheet = create<{ place: string | null; open: (place: string) => void; close: () => void }>()((set) => ({
  place: null,
  open: (place) => set({ place }),
  close: () => set({ place: null }),
}));

/** Opens the date sheet for an Explore place; Speak is prefilled from it. */
export const planTrip = (place: string, delayMs = 0) => {
  if (delayMs) setTimeout(() => usePlanTripSheet.getState().open(place), delayMs);
  else usePlanTripSheet.getState().open(place);
};

type Field = 'start' | 'end';

function DateField({ title, value, placeholder, active, onPress }: { title: string; value: string | null; placeholder: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}: ${value ?? placeholder}`}
      onPress={onPress}
      style={{
        flex: 1,
        minWidth: 0,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: active ? colors.selectedLine : colors.line,
        backgroundColor: active ? tint(colors.marigold, 0.08) : colors.surface,
        padding: 12,
        gap: 2,
      }}
    >
      <T w="b7" size={11} color={colors.muted} upper>
        {title}
      </T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="clock" color={colors.marigold} size={14} />
        <T w="b8" size={15} color={value ? colors.ink : colors.muted} numberOfLines={1} style={{ flexShrink: 1, minWidth: 0 }}>
          {value ?? placeholder}
        </T>
      </View>
    </Pressable>
  );
}

function Tabs({ value, onChange }: { value: Field; onChange: (f: Field) => void }) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.line, borderRadius: 14, padding: 3 }}>
      {(['start', 'end'] as Field[]).map((f) => {
        const on = value === f;
        return (
          <Pressable
            key={f}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(f)}
            style={{ flex: 1, paddingVertical: 8, borderRadius: 11, alignItems: 'center', backgroundColor: on ? colors.surface : 'transparent' }}
          >
            <T w="b8" size={13} color={on ? colors.marigold : colors.inkMuted}>
              {f === 'start' ? 'Start date' : 'End date'}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function PlanTripSheet() {
  const insets = useSafeAreaInsets();
  const { place, close } = usePlanTripSheet();
  const today = startOfDay(new Date());
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState<Date | null>(null);
  const [editing, setEditing] = useState<Field>('start');

  useEffect(() => {
    if (!place) return;
    setStart(startOfDay(new Date()));
    setEnd(null);
    setEditing('start');
  }, [place]);

  const pick = (field: Field, date: Date) => {
    const day = startOfDay(date);
    if (field === 'start') {
      const s = day < today ? today : day;
      setStart(s);
      if (end && end < s) setEnd(s);
    } else {
      setEnd(day < start ? start : day);
    }
  };

  const edit = (field: Field) => {
    const value = field === 'start' ? start : (end ?? start);
    const minimumDate = field === 'start' ? today : start;
    setEditing(field);
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value,
        mode: 'date',
        minimumDate,
        display: 'default',
        onChange: (e: DateTimePickerEvent, date?: Date) => {
          if (e.type === 'set' && date) pick(field, date);
        },
      });
    }
  };

  const go = () => {
    if (!place) return;
    const text = tripPrefill(place, start, end);
    close();
    setTimeout(() => openSpeak({ prefill: text }), Platform.OS === 'ios' ? 350 : 0);
  };

  return (
    <Modal visible={place !== null} transparent animationType="slide" onRequestClose={close}>
      <Pressable accessibilityLabel="Close" style={{ flex: 1, backgroundColor: 'rgba(28,25,23,0.45)' }} onPress={close} />
      {place ? (
        <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '90%' }}>
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 20, gap: 14 }}>
          <View style={{ gap: 4 }}>
            <T w="b8" size={11} color={colors.marigold} upper>
              Plan a trip
            </T>
            <T w="d7" size={20} color={colors.ink} numberOfLines={2}>
              {place}
            </T>
            <T size={12.5} color={colors.muted} style={{ lineHeight: 18 }}>
              Pick your dates. You can leave the end date for later.
            </T>
          </View>

          <T w="b8" size={15} color={colors.ink} accessibilityLiveRegion="polite">
            Start: {label(start)} · End: {end ? label(end) : 'Decide later'}
          </T>

          {Platform.OS === 'android' ? (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <DateField title="Start" value={longLabel(start)} placeholder="" active={false} onPress={() => edit('start')} />
              <DateField title="End" value={end ? longLabel(end) : null} placeholder="Decide later" active={false} onPress={() => edit('end')} />
            </View>
          ) : (
            <>
              <Tabs value={editing} onChange={setEditing} />
              <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' }}>
                <DateTimePicker
                  key={editing}
                  value={editing === 'start' ? start : (end ?? start)}
                  mode="date"
                  display="inline"
                  themeVariant="light"
                  textColor={colors.ink}
                  accentColor={colors.marigold}
                  minimumDate={editing === 'start' ? today : start}
                  onChange={(_e: DateTimePickerEvent, date?: Date) => date && pick(editing, date)}
                />
              </View>
            </>
          )}

          {end ? (
            <Pressable accessibilityRole="button" onPress={() => setEnd(null)} style={{ alignSelf: 'flex-end' }} hitSlop={6}>
              <T w="b7" size={12.5} color={colors.inkMuted} style={{ textDecorationLine: 'underline' }}>
                Decide the end date later
              </T>
            </Pressable>
          ) : null}

          <PrimaryButton label="Continue" onPress={go} />
          </ScrollView>
        </View>
      ) : null}
    </Modal>
  );
}
