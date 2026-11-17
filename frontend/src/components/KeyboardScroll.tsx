import { KeyboardAvoidingView, Platform, ScrollView, type ScrollViewProps, type StyleProp, type ViewStyle } from 'react-native';

interface Props extends ScrollViewProps {
  /** Style for the outer keyboard-avoiding container (margins, flex). */
  containerStyle?: StyleProp<ViewStyle>;
  /** Extra offset when a header sits above the container (Android only). */
  keyboardOffset?: number;
}

/**
 * A vertical ScrollView that stays usable with the keyboard open: on iOS the scroll insets follow the
 * keyboard and the focused field is scrolled into view; on Android a KeyboardAvoidingView pads the
 * content (edge-to-edge windows don't resize). Taps on buttons go through, dragging dismisses the keyboard.
 */
export function KeyboardScroll({ containerStyle, keyboardOffset = 0, children, ...rest }: Props) {
  const scroll = (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      automaticallyAdjustKeyboardInsets
      {...rest}
    >
      {children}
    </ScrollView>
  );
  return (
    <KeyboardAvoidingView style={[{ flex: 1 }, containerStyle]} behavior={Platform.OS === 'ios' ? undefined : 'padding'} keyboardVerticalOffset={keyboardOffset}>
      {scroll}
    </KeyboardAvoidingView>
  );
}
