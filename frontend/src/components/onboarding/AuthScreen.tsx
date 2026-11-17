import { useState } from 'react';
import { Image, Pressable, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../Icon';
import { T } from '../T';
import { colors, fonts, tint } from '../../theme';
import { api, ApiError, hasBackend } from '../../api/client';
import type { AuthResponse } from '../../api/types';
import { KeyboardScroll } from '../KeyboardScroll';

interface Props {
  onBack: () => void;
  onSuccess: (auth: AuthResponse) => Promise<void> | void;
}

type Mode = 'login' | 'signup';
type Field = 'name' | 'age' | 'email' | 'phone' | 'password';
type FieldErrors = Partial<Record<Field, string>>;

const FIELDS: Field[] = ['name', 'age', 'email', 'phone', 'password'];

/** Maps a backend failure to inline field errors and a general message. */
function errorsFrom(err: unknown): { fields: FieldErrors; general?: string } {
  if (!(err instanceof ApiError)) return { fields: {}, general: 'Something went wrong. Please try again.' };
  if (err.code === 'EMAIL_TAKEN') return { fields: { email: 'An account with this email already exists. Sign in instead.' } };
  if (err.code === 'PHONE_TAKEN') return { fields: { phone: 'This mobile number is already registered.' } };
  if (err.code === 'INVALID_CREDENTIALS') return { fields: {}, general: 'Email or password is incorrect.' };
  if (err.code === 'TOO_MANY_ATTEMPTS') return { fields: {}, general: 'Too many attempts. Wait a few minutes and try again.' };
  if (err.code === 'VALIDATION_FAILED' && Array.isArray(err.details)) {
    const fields: FieldErrors = {};
    for (const issue of err.details as { path?: unknown[]; message?: string }[]) {
      const key = issue.path?.[0];
      if (typeof key === 'string' && (FIELDS as string[]).includes(key) && !fields[key as Field]) {
        fields[key as Field] = issue.message ?? 'Check this field';
      }
    }
    if (Object.keys(fields).length) return { fields };
  }
  return { fields: {}, general: err.message };
}

/** Checks the same limits as the backend's SignupBody / LoginBody before sending. */
function validate(mode: Mode, v: Record<Field, string>): FieldErrors {
  const e: FieldErrors = {};
  if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) e.email = 'Enter a valid email address';
  if (mode === 'login') {
    if (!v.password) e.password = 'Enter your password';
    return e;
  }
  const name = v.name.trim();
  if (name.length < 2 || name.length > 60) e.name = 'Name must be 2 to 60 characters';
  const age = Number(v.age);
  if (!/^\d+$/.test(v.age.trim()) || age < 13 || age > 100) e.age = 'Age must be a whole number from 13 to 100';
  if (v.phone.replace(/\D/g, '').length < 10) e.phone = 'Enter a 10-digit mobile number';
  if (v.password.length < 8 || v.password.length > 72 || !/[A-Za-z]/.test(v.password) || !/\d/.test(v.password)) {
    e.password = 'Use 8 to 72 characters with at least one letter and one digit';
  }
  return e;
}

export function AuthScreen({ onBack, onSuccess }: Props) {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('login');
  const [values, setValues] = useState<Record<Field, string>>({ name: '', age: '', email: '', phone: '', password: '' });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const set = (field: Field) => (text: string) => {
    setValues((prev) => ({ ...prev, [field]: text }));
    if (fieldErrors[field]) setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setFieldErrors({});
    setGeneralError(null);
  };

  const submit = async () => {
    if (loading) return;
    setGeneralError(null);

    const local = validate(mode, values);
    setFieldErrors(local);
    if (Object.keys(local).length) return;

    setLoading(true);
    try {
      if (!hasBackend) {
        setGeneralError('The Tavira server isn’t set up in this build, so you can’t sign in.');
        return;
      }

      const email = values.email.trim();
      const auth =
        mode === 'login'
          ? await api.login({ email, password: values.password })
          : await api.signup({
              name: values.name.trim(),
              age: Number(values.age),
              email,
              phone: values.phone.trim(),
              password: values.password,
            });
      await onSuccess(auth);
    } catch (err) {
      const { fields, general } = errorsFrom(err);
      setFieldErrors(fields);
      setGeneralError(general ?? null);
    } finally {
      setLoading(false);
    }
  };

  const input = (
    field: Field,
    label: string,
    icon: 'mail' | 'phone' | 'user' | 'shield',
    opts: { placeholder: string; keyboardType?: KeyboardTypeOptions; secure?: boolean; autoCapitalize?: 'none' | 'words' },
  ) => (
    <View style={{ gap: 6 }}>
      <T w="b7" size={13} color={colors.cream}>
        {label}
      </T>
      <View
        style={{
          height: 52,
          borderRadius: 20,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: fieldErrors[field] ? colors.coral : colors.line,
          paddingHorizontal: 16,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <Icon name={icon} color={colors.muted} size={18} />
        <TextInput
          value={values[field]}
          onChangeText={set(field)}
          placeholder={opts.placeholder}
          placeholderTextColor={colors.muted}
          keyboardType={opts.keyboardType}
          secureTextEntry={opts.secure}
          autoCapitalize={opts.autoCapitalize ?? 'none'}
          autoCorrect={false}
          accessibilityLabel={label}
          style={{ flex: 1, minWidth: 0, color: colors.cream, fontFamily: fonts.b5, fontSize: 15 }}
        />
      </View>
      {fieldErrors[field] ? (
        <T size={12} color={colors.coral}>
          {fieldErrors[field]}
        </T>
      ) : null}
    </View>
  );

  const toggle = (value: Mode, label: string, icon: 'user' | 'mail') => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: mode === value }}
      onPress={() => switchMode(value)}
      style={{
        flex: 1,
        minWidth: 0,
        paddingHorizontal: 8,
        height: 40,
        borderRadius: 16,
        backgroundColor: mode === value ? colors.marigold : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: 8,
      }}
    >
      <Icon name={icon} color={mode === value ? colors.onMarigold : colors.muted} size={16} />
      <T w={mode === value ? 'b8' : 'b6'} size={13} color={mode === value ? colors.onMarigold : colors.cream} numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </T>
    </Pressable>
  );

  return (
    <KeyboardScroll containerStyle={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingHorizontal: 24,
          paddingBottom: insets.bottom + 24,
          gap: 22,
        }}
      >
        {/* Back and Logo */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to welcome"
            onPress={onBack}
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Icon name="back" color={colors.cream} size={18} />
          </Pressable>

          <Image
            source={require('../../../assets/logo.png')}
            style={{ width: 36, height: 36 }}
            resizeMode="contain"
          />
        </View>

        {/* Title */}
        <View style={{ gap: 6, marginTop: 4 }}>
          <T w="d7" size={28} color={colors.cream}>
            Welcome to Tavira
          </T>
          <T size={14} color={colors.muted}>
            Sign in or sign up to save itineraries, sync offline plans, and get personalized routes.
          </T>
        </View>

        {/* Mode Toggle: Sign in vs Create account */}
        <View
          style={{
            flexDirection: 'row',
            backgroundColor: colors.surface,
            borderRadius: 20,
            padding: 4,
            borderWidth: 1,
            borderColor: colors.line,
          }}
        >
          {toggle('login', 'Sign in', 'mail')}
          {toggle('signup', 'Create account', 'user')}
        </View>

        {/* Input Form */}
        <View style={{ gap: 14 }}>
          {mode === 'signup' && input('name', 'Full name', 'user', { placeholder: 'Your name', autoCapitalize: 'words' })}
          {mode === 'signup' && input('age', 'Age', 'user', { placeholder: 'e.g. 26', keyboardType: 'number-pad' })}
          {input('email', 'Email address', 'mail', { placeholder: 'name@example.com', keyboardType: 'email-address' })}
          {mode === 'signup' && input('phone', 'Mobile number', 'phone', { placeholder: '98765 43210', keyboardType: 'phone-pad' })}
          {input('password', 'Password', 'shield', {
            placeholder: mode === 'signup' ? '8+ characters, a letter and a digit' : 'Your password',
            secure: true,
          })}

          {generalError ? (
            <T size={13} color={colors.coral} style={{ lineHeight: 18 }}>
              {generalError}
            </T>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mode === 'login' ? 'Sign in' : 'Create account'}
            accessibilityState={{ busy: loading }}
            onPress={submit}
            style={({ pressed }) => ({
              backgroundColor: pressed ? colors.darkBrown : colors.marigold,
              height: 52,
              borderRadius: 26,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: loading ? 0.7 : 1,
            })}
          >
            <T w="b8" size={15} color={colors.onMarigold}>
              {mode === 'login' ? (loading ? 'Signing in…' : 'Sign In') : loading ? 'Creating account…' : 'Create Account'}
            </T>
          </Pressable>

        </View>

        <T size={11} color={colors.muted} style={{ textAlign: 'center', lineHeight: 16 }}>
          By continuing, you agree to Tavira's Terms of Service and Privacy Policy.
        </T>
      </KeyboardScroll>
  );
}
