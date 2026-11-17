export const colors = {
  bg: '#FAF6EF',
  surface: '#FFFFFF',
  surface2: '#F4ECE0',
  line: '#EAE1D2',
  cream: '#1C1917',
  sand: '#F3ECE0',
  ink: '#1C1917',
  inkMuted: '#78716C',
  muted: '#857C72',
  marigold: '#8C532B',
  coral: '#653818',
  darkBrown: '#54280E',
  mint: '#059669',
  /** Presence: connection lost (orange). */
  offline: '#C2410C',
  green: '#10B981',
  onMarigold: '#FFFFFF',
  onCoral: '#FFFFFF',
  onDarkBrown: '#FFFFFF',
  onMint: '#FFFFFF',
  warnBg: '#F7EBE1',
  warnFg: '#7C441E',
  sandLine: '#E2D7C5',
  selectedLine: '#8C532B',
  white: '#FFFFFF',
} as const;

export type ColorName = keyof typeof colors;

export const tint = (hex: string, alpha: number) =>
  `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;

export const fonts = {
  d5: 'BricolageGrotesque_500Medium',
  d7: 'BricolageGrotesque_700Bold',
  d8: 'BricolageGrotesque_800ExtraBold',
  b4: 'Manrope_400Regular',
  b5: 'Manrope_500Medium',
  b6: 'Manrope_600SemiBold',
  b7: 'Manrope_700Bold',
  b8: 'Manrope_800ExtraBold',
} as const;

export type FontWeight = keyof typeof fonts;

export const radius = { sm: 12, md: 18, lg: 22, xl: 28, pill: 999 } as const;

/** Formats integer rupees (the backend's money unit) in Indian grouping, e.g. 124300 → ₹1,24,300. */
export const formatINR = (amount: number | null | undefined) => {
  if (amount == null) return '₹ —';
  const rupees = Math.round(amount);
  const sign = rupees < 0 ? '−' : '';
  const digits = String(Math.abs(rupees));
  if (digits.length <= 3) return `${sign}₹${digits}`;
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${sign}₹${head},${digits.slice(-3)}`;
};
