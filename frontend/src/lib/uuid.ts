import { requireOptionalNativeModule } from 'expo-modules-core';

// Never import 'expo-crypto' directly: it throws at load time when the ExpoCrypto native
// module is missing (some Expo Go builds). requireOptionalNativeModule returns null instead.
const native = requireOptionalNativeModule<{ randomUUID?: () => string }>('ExpoCrypto');

const fallback = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

export function randomUUID(): string {
  try {
    if (native?.randomUUID) return native.randomUUID();
  } catch {
    // fall through
  }
  return fallback();
}
