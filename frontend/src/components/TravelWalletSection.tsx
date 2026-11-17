import { useOnboardingStore } from '../store/onboarding';
import { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { Icon } from './Icon';
import { Pill } from './Pill';
import { T } from './T';
import {
  useWalletStore,
  type WalletCategory,
  type WalletDocument,
} from '../store/wallet';
import { colors, fonts, tint } from '../theme';

export function TravelWalletSection() {
  const documents = useWalletStore((s) => s.documents);
  const addDocument = useWalletStore((s) => s.addDocument);

  const [activeCategory, setActiveCategory] = useState<'all' | WalletCategory>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);

  // New Doc Form State
  const [newCategory, setNewCategory] = useState<WalletCategory>('ticket');
  const [newTitle, setNewTitle] = useState('');
  const [newNumber, setNewNumber] = useState('');
  const userName = useOnboardingStore((st) => st.user?.name ?? '');
  const [newHolder, setNewHolder] = useState(userName);
  const [newIssuer, setNewIssuer] = useState('');
  const [newValidity, setNewValidity] = useState('');

  const handleCopy = (id: string, text: string) => {
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleCreateDocument = () => {
    if (!newTitle.trim() || !newNumber.trim()) return;

    let accentColor = '#D97706';
    if (newCategory === 'epassport') accentColor = '#1E3A8A';
    else if (newCategory === 'id_card') accentColor = '#DC2626';
    else if (newCategory === 'booking') accentColor = '#0D9488';
    else if (newCategory === 'visa') accentColor = '#7C3AED';

    addDocument({
      category: newCategory,
      title: newTitle.trim(),
      docNumber: newNumber.trim(),
      holderName: newHolder.trim() || userName,
      issuerOrOperator: newIssuer.trim() || 'Authorized Issuer',
      validUntilOrDate: newValidity.trim() || 'Active',
      status: 'VERIFIED',
      details: [
        { label: 'Added', value: 'Stored securely in Tavira Wallet' },
        { label: 'Security', value: 'Offline Encrypted' },
      ],
      accentColor,
    });

    setNewTitle('');
    setNewNumber('');
    setNewIssuer('');
    setNewValidity('');
    setShowAddModal(false);
  };

  const filteredDocs =
    activeCategory === 'all'
      ? documents
      : documents.filter((d) => d.category === activeCategory);

  return (
    <View style={{ gap: 14 }}>
      {/* Wallet Section Header */}
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: 24,
          padding: 18,
          gap: 12,
          borderWidth: 1,
          borderColor: colors.line,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: tint(colors.marigold, 0.2),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="ticket" color={colors.marigold} size={18} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="d7" size={19} color={colors.cream} numberOfLines={2}>
                Traveler Digital Wallet
              </T>
              <T size={12} color={colors.muted} numberOfLines={1}>
                Tickets, ID Cards, E-Passport, Bookings & Visas
              </T>
            </View>
          </View>

          <Pill
            label={`${documents.length} Docs`}
            bg={colors.surface2}
            fg={colors.marigold}
            size={11}
            w="b8"
            px={8}
            py={4}
          />
        </View>

        {/* Security / Vault Notice */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            backgroundColor: colors.surface2,
            borderRadius: 12,
            paddingVertical: 8,
            paddingHorizontal: 10,
          }}
        >
          <Icon name="check" color={colors.mint} size={14} strokeWidth={2.4} />
          <T size={11.5} color={colors.mint} style={{ flex: 1, minWidth: 0 }}>
            Offline Vault Active · Available without internet during journey check-in
          </T>
        </View>
      </View>

      {/* Category Filter Pills */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        <CategoryPill
          label={`All (${documents.length})`}
          active={activeCategory === 'all'}
          onPress={() => setActiveCategory('all')}
        />
        <CategoryPill
          label="Tickets"
          active={activeCategory === 'ticket'}
          onPress={() => setActiveCategory('ticket')}
        />
        <CategoryPill
          label="ID Cards"
          active={activeCategory === 'id_card'}
          onPress={() => setActiveCategory('id_card')}
        />
        <CategoryPill
          label="e-Passport"
          active={activeCategory === 'epassport'}
          onPress={() => setActiveCategory('epassport')}
        />
        <CategoryPill
          label="Bookings"
          active={activeCategory === 'booking'}
          onPress={() => setActiveCategory('booking')}
        />
        <CategoryPill
          label="Visas"
          active={activeCategory === 'visa'}
          onPress={() => setActiveCategory('visa')}
        />
      </ScrollView>

      {/* List of Wallet Documents */}
      <View style={{ gap: 14 }}>
        {filteredDocs.map((doc) => {
          const isCopied = copiedId === doc.id;
          return (
            <View
              key={doc.id}
              style={{
                backgroundColor: colors.surface,
                borderRadius: 20,
                overflow: 'hidden',
                borderWidth: 1,
                borderColor: colors.line,
              }}
            >
              <View style={{ padding: 16, gap: 12 }}>
                {/* Header */}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minWidth: 0 }}>
                    <View
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 3.5,
                        backgroundColor: doc.accentColor || colors.marigold,
                      }}
                    />
                    <Pill
                      label={doc.category.toUpperCase().replace('_', ' ')}
                      bg={colors.surface2}
                      fg={colors.cream}
                      size={9.5}
                      w="b8"
                      px={8}
                      py={3}
                    />
                  </View>

                  <Pill
                    label={`● ${doc.status}`}
                    bg={doc.status === 'VERIFIED' ? tint(colors.mint, 0.16) : tint(colors.marigold, 0.16)}
                    fg={doc.status === 'VERIFIED' ? colors.mint : colors.marigold}
                    size={10}
                    w="b8"
                    px={8}
                    py={3}
                  />
                </View>

                {/* Doc Title & Issuer */}
                <View style={{ gap: 2 }}>
                  <T w="d7" size={17} color={colors.cream} numberOfLines={2}>
                    {doc.title}
                  </T>
                  <T size={12} color={colors.muted} numberOfLines={1}>
                    {doc.issuerOrOperator}
                  </T>
                </View>

                {/* Document Number & Copy Button */}
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: colors.surface2,
                    borderRadius: 14,
                    paddingVertical: 10,
                    paddingHorizontal: 12,
                    gap: 8,
                  }}
                >
                  <View style={{ gap: 2, flex: 1, minWidth: 0 }}>
                    <T size={10.5} color={colors.muted} upper>
                      Number / Identifier
                    </T>
                    <T w="b8" size={14.5} color={colors.cream} style={{ letterSpacing: 0.5 }} numberOfLines={1} ellipsizeMode="tail">
                      {doc.docNumber}
                    </T>
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    onPress={() => handleCopy(doc.id, doc.docNumber)}
                    style={{
                      paddingVertical: 6,
                      paddingHorizontal: 12,
                      borderRadius: 10,
                      backgroundColor: isCopied ? colors.green : colors.surface,
                      borderWidth: 1,
                      borderColor: isCopied ? colors.green : colors.line,
                      flexShrink: 0,
                    }}
                  >
                    <T w="b8" size={11} color={isCopied ? colors.cream : colors.marigold} numberOfLines={1}>
                      {isCopied ? 'Copied ✓' : 'Copy'}
                    </T>
                  </Pressable>
                </View>

                {/* Holder & Date Details */}
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <T size={10.5} color={colors.muted} upper>Holder Name</T>
                    <T w="b7" size={12.5} color={colors.cream} numberOfLines={1}>{doc.holderName}</T>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-end' }}>
                    <T size={10.5} color={colors.muted} upper>Validity / Date</T>
                    <T w="b7" size={12} color={colors.cream} style={{ textAlign: 'right' }}>{doc.validUntilOrDate}</T>
                  </View>
                </View>

                {/* Key Details Grid */}
                <View
                  style={{
                    borderTopWidth: 1,
                    borderTopColor: colors.line,
                    paddingTop: 10,
                    gap: 6,
                  }}
                >
                  {doc.details.map((dt) => (
                    <View key={dt.label} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                      <T size={12} color={colors.muted} style={{ flexShrink: 0 }}>{dt.label}</T>
                      <T w="b6" size={12} color={colors.cream} style={{ flex: 1, minWidth: 0, textAlign: 'right' }}>{dt.value}</T>
                    </View>
                  ))}
                </View>
              </View>
            </View>
          );
        })}
      </View>

      {/* Add Document Button */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add document to wallet"
        onPress={() => setShowAddModal(true)}
        style={{
          height: 48,
          borderRadius: 24,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: tint(colors.marigold, 0.4),
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          marginTop: 2,
          paddingHorizontal: 16,
        }}
      >
        <Icon name="arrow" color={colors.marigold} size={14} />
        <T w="b8" size={13} color={colors.marigold} numberOfLines={1} style={{ flexShrink: 1 }}>
          + Add Document to Wallet (Ticket, ID, Visa)
        </T>
      </Pressable>

      {/* Add Document Modal Form */}
      {showAddModal && (
        <View
          style={{
            backgroundColor: colors.surface,
            borderRadius: 22,
            padding: 18,
            gap: 12,
            borderWidth: 1.5,
            borderColor: colors.marigold,
          }}
        >
          <T w="b8" size={15} color={colors.cream}>
            Add Document to Travel Wallet
          </T>

          {/* Category Selector */}
          <View style={{ gap: 6 }}>
            <T size={12} color={colors.muted}>Document Type</T>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {(['ticket', 'id_card', 'epassport', 'booking', 'visa'] as WalletCategory[]).map((cat) => {
                const on = newCategory === cat;
                return (
                  <Pressable
                    key={cat}
                    onPress={() => setNewCategory(cat)}
                    style={{
                      paddingVertical: 6,
                      paddingHorizontal: 10,
                      borderRadius: 12,
                      backgroundColor: on ? colors.marigold : colors.surface2,
                    }}
                  >
                    <T w="b7" size={11.5} color={on ? colors.onMarigold : colors.cream}>
                      {cat.replace('_', ' ').toUpperCase()}
                    </T>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <T size={12} color={colors.muted}>Document Title</T>
            <TextInput
              value={newTitle}
              onChangeText={setNewTitle}
              placeholder="e.g. Return Flight Ticket / Voter ID Card"
              placeholderTextColor={colors.muted}
              style={{
                height: 42,
                backgroundColor: colors.surface2,
                borderRadius: 12,
                paddingHorizontal: 12,
                color: colors.cream,
                fontFamily: fonts.b5,
                fontSize: 13,
              }}
            />
          </View>

          <View style={{ gap: 6 }}>
            <T size={12} color={colors.muted}>Document / PNR Number</T>
            <TextInput
              value={newNumber}
              onChangeText={setNewNumber}
              placeholder="e.g. PNR-981249 / Z9482103"
              placeholderTextColor={colors.muted}
              style={{
                height: 42,
                backgroundColor: colors.surface2,
                borderRadius: 12,
                paddingHorizontal: 12,
                color: colors.cream,
                fontFamily: fonts.b5,
                fontSize: 13,
              }}
            />
          </View>

          <View style={{ gap: 6 }}>
            <T size={12} color={colors.muted}>Issuer / Airline / Agency</T>
            <TextInput
              value={newIssuer}
              onChangeText={setNewIssuer}
              placeholder="e.g. IndiGo / IRCTC / Govt of India"
              placeholderTextColor={colors.muted}
              style={{
                height: 42,
                backgroundColor: colors.surface2,
                borderRadius: 12,
                paddingHorizontal: 12,
                color: colors.cream,
                fontFamily: fonts.b5,
                fontSize: 13,
              }}
            />
          </View>

          <View style={{ gap: 6 }}>
            <T size={12} color={colors.muted}>Validity or Travel Date</T>
            <TextInput
              value={newValidity}
              onChangeText={setNewValidity}
              placeholder="e.g. 26 Nov 2026 / Valid till 2035"
              placeholderTextColor={colors.muted}
              style={{
                height: 42,
                backgroundColor: colors.surface2,
                borderRadius: 12,
                paddingHorizontal: 12,
                color: colors.cream,
                fontFamily: fonts.b5,
                fontSize: 13,
              }}
            />
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setShowAddModal(false)}
              style={{
                paddingVertical: 8,
                paddingHorizontal: 14,
                borderRadius: 12,
                backgroundColor: colors.surface2,
              }}
            >
              <T size={12} color={colors.muted}>Cancel</T>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={handleCreateDocument}
              style={({ pressed }) => ({
                paddingVertical: 8,
                paddingHorizontal: 18,
                borderRadius: 12,
                backgroundColor: pressed ? colors.darkBrown : colors.marigold,
              })}
            >
              <T w="b8" size={12.5} color={colors.onMarigold}>Save to Wallet</T>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

function CategoryPill({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 18,
        backgroundColor: active ? colors.surface2 : colors.surface,
        borderWidth: 1,
        borderColor: active ? colors.marigold : colors.line,
      }}
    >
      <T
        w={active ? 'b8' : 'b6'}
        size={12.5}
        color={active ? colors.cream : colors.muted}
      >
        {label}
      </T>
    </Pressable>
  );
}

