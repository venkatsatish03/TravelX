import { forwardRef, useImperativeHandle, useRef, type ComponentRef } from 'react';
import { AccessibilityInfo, findNodeHandle, Pressable, TextInput, View } from 'react-native';
import { T } from '../T';
import { colors, fonts } from '../../theme';

export interface ComposerHandle {
  focusInput: () => void;
  focusAtEnd: () => void;
  focusSend: () => void;
}

interface Props {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  placeholder: string;
  disabled?: boolean;
  highlight?: boolean;
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(
  { value, onChange, onSend, placeholder, disabled, highlight },
  ref,
) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const send = useRef<ComponentRef<typeof Pressable>>(null);
  const canSend = !disabled && value.trim().length > 0;

  useImperativeHandle(ref, () => ({
    focusInput: () => input.current?.focus(),
    focusAtEnd: () => {
      input.current?.focus();
      const end = value.length;
      input.current?.setSelection?.(end, end);
    },
    focusSend: () => {
      const node = send.current ? findNodeHandle(send.current) : null;
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    },
  }));

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-end',
        gap: 10,
        minHeight: 52,
        borderRadius: 26,
        backgroundColor: colors.surface,
        paddingLeft: 18,
        paddingRight: 6,
        paddingVertical: 6,
        borderWidth: 1,
        borderColor: highlight ? colors.marigold : colors.line,
      }}
    >
      <TextInput
        ref={input}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        editable={!disabled}
        multiline
        accessibilityLabel={placeholder}
        style={{ flex: 1, minWidth: 0, color: colors.ink, fontFamily: fonts.b5, fontSize: 15, paddingTop: 10, paddingBottom: 10, maxHeight: 120 }}
      />
      <Pressable
        ref={send}
        accessibilityRole="button"
        accessibilityLabel="Send"
        accessibilityState={{ disabled: !canSend }}
        disabled={!canSend}
        onPress={onSend}
        style={({ pressed }) => ({
          height: 40,
          flexShrink: 0,
          paddingHorizontal: 18,
          borderRadius: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: !canSend ? colors.line : pressed ? colors.darkBrown : colors.marigold,
        })}
      >
        <T w="b8" size={13} color={canSend ? colors.onMarigold : colors.muted}>
          Send
        </T>
      </Pressable>
    </View>
  );
});
