import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type WalletCategory = 'ticket' | 'id_card' | 'epassport' | 'booking' | 'visa';

export interface WalletDocument {
  id: string;
  category: WalletCategory;
  title: string;
  docNumber: string;
  holderName: string;
  issuerOrOperator: string;
  validUntilOrDate: string;
  status: 'VERIFIED' | 'CONFIRMED' | 'ACTIVE';
  details: { label: string; value: string }[];
  accentColor: string;
}

export const INITIAL_WALLET_DOCS: WalletDocument[] = [];

interface WalletState {
  documents: WalletDocument[];
  addDocument: (doc: Omit<WalletDocument, 'id'>) => void;
  removeDocument: (id: string) => void;
}

export const useWalletStore = create<WalletState>()(
  persist(
    (set) => ({
      documents: INITIAL_WALLET_DOCS,

      addDocument: (newDoc) =>
        set((state) => ({
          documents: [
            {
              ...newDoc,
              id: `wallet-doc-${Date.now()}`,
            },
            ...state.documents,
          ],
        })),

      removeDocument: (id) =>
        set((state) => ({
          documents: state.documents.filter((d) => d.id !== id),
        })),
    }),
    {
      name: 'tavira_travel_wallet_v2',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);

