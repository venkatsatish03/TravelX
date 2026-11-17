import AsyncStorage from '@react-native-async-storage/async-storage';

export const OFFLINE_PREFIX = 'tavira-offline-bundle:';

export async function clearSavedBundles(): Promise<void> {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(OFFLINE_PREFIX));
  if (keys.length) await AsyncStorage.multiRemove(keys);
}
