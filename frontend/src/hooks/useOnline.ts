import NetInfo, { useNetInfo, type NetInfoState } from '@react-native-community/netinfo';

export const isOfflineState = (s: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>) =>
  s.isConnected === false || (s.isConnected === true && s.isInternetReachable === false);

export async function isOfflineNow(): Promise<boolean> {
  try {
    return isOfflineState(await NetInfo.fetch());
  } catch {
    return false;
  }
}

export function useIsOffline(): boolean {
  return isOfflineState(useNetInfo());
}
