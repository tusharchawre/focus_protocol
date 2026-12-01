// Design tokens, taken from design/screens/*.html. Match these exactly.

export const colors = {
  background: '#000000',
  card: '#161616',
  cardBorder: '#262626',
  chip: '#1F1F1F',
  chipBorder: '#333333',
  divider: '#222222',
  checkboxBorder: '#444444',
  text: '#F5F5F5',
  muted: '#8E8E93',
  onLight: '#000000',

  good: '#3DD26B',
  goodSoftBg: '#0E2A17',
  goodSoftText: '#5FE08A',

  offTask: '#FF9F43',
  offTaskSoftBg: '#2A1A08',
  offTaskSoftText: '#FFB86B',

  action: '#5B9BF5',
  actionSoftBg: '#0F2140',
  actionSoftText: '#7DB3FF',
} as const;

// Each weight is its own family; RN can't synthesize weights for custom fonts.
export const fonts = {
  sans400: 'InstrumentSans_400Regular',
  sans500: 'InstrumentSans_500Medium',
  sans600: 'InstrumentSans_600SemiBold',
  sans700: 'InstrumentSans_700Bold',
  serif: 'InstrumentSerif_400Regular',
  serifItalic: 'InstrumentSerif_400Regular_Italic',
} as const;

/**
 * Corners (the redesign: squarer, no pills except the tab bar). Cards, buttons and fields 12;
 * the selected part inside a control 9; chips and small tags 8; app and site logos 9 (rounded
 * squares); pill only for round things (dots, rings, progress bars).
 */
export const radius = {
  card: 12,
  control: 12,
  inner: 9,
  chip: 8,
  tile: 9,
  sheet: 16,
  pill: 999,
} as const;

export const layout = {
  screenPaddingX: 16,
  screenPaddingTop: 22,
  minTouch: 44,
} as const;
