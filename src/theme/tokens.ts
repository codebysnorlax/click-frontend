import { Platform, TextStyle } from 'react-native';

export type ThemeMode = 'dark' | 'light';

export const brandColors = {
  syncSage: '#4E9F76',
  infoBlue: '#7EB6FF',
  cancelMuted: '#C26D6D',
  glassWhite: '#FFFFFF',
  obsidian: '#0A0D12',
  slateDeep: '#11161F',
} as const;

export interface ThemePalette {
  mode: ThemeMode;
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  error: string;
  onError: string;
  surface: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  // Optical Glass surface & rim tokens
  glassTint: 'dark' | 'light';
  glassSurface: string;
  glassSurfacePressed: string;
  glassModalSurface: string;
  glassBackdropScrim: string;
  glassPrimarySurface: string;
  glassPrimaryBorder: string;
  glassDangerSurface: string;
  glassDangerBorder: string;
  specularBorder: string;
  specularHighlight: string;
  hairline: string;
  inputUnderline: string;
  ambientSageGlow: string;
  ambientSlateGlow: string;
  toggleTrackOff: string;
  toggleTrackOn: string;
  toggleThumb: string;
}

export const darkPalette: ThemePalette = {
  mode: 'dark',
  primary: '#89C4A5',
  onPrimary: '#0E2419',
  primaryContainer: '#2D5944',
  onPrimaryContainer: '#E2F2E9',
  secondary: '#9FB5AA',
  onSecondary: '#13241C',
  secondaryContainer: '#23352C',
  onSecondaryContainer: '#CBDAD2',
  error: '#E5A1A1',
  onError: '#451212',
  surface: '#0A0D12',
  surfaceContainerLow: '#10151E',
  surfaceContainer: '#161C28',
  surfaceContainerHigh: '#1E2636',
  onSurface: '#EDF1F5',
  onSurfaceVariant: '#94A0B2',
  outline: '#64748B',
  outlineVariant: '#283244',
  glassTint: 'dark',
  glassSurface: 'rgba(255, 255, 255, 0.08)',
  glassSurfacePressed: 'rgba(255, 255, 255, 0.15)',
  glassModalSurface: 'rgba(16, 21, 30, 0.86)',
  glassBackdropScrim: 'rgba(6, 9, 13, 0.62)',
  glassPrimarySurface: 'rgba(78, 159, 118, 0.34)',
  glassPrimaryBorder: 'rgba(137, 196, 165, 0.42)',
  glassDangerSurface: 'rgba(194, 109, 109, 0.24)',
  glassDangerBorder: 'rgba(194, 109, 109, 0.42)',
  specularBorder: 'rgba(255, 255, 255, 0.24)',
  specularHighlight: 'rgba(255, 255, 255, 0.36)',
  hairline: 'rgba(255, 255, 255, 0.09)',
  inputUnderline: 'rgba(255, 255, 255, 0.16)',
  ambientSageGlow: 'rgba(78, 159, 118, 0.10)',
  ambientSlateGlow: 'rgba(148, 160, 178, 0.09)',
  toggleTrackOff: 'rgba(100, 116, 139, 0.32)',
  toggleTrackOn: 'rgba(78, 159, 118, 0.65)',
  toggleThumb: '#FFFFFF',
};

export const lightPalette: ThemePalette = {
  mode: 'light',
  primary: '#2F6B50',
  onPrimary: '#FFFFFF',
  primaryContainer: '#D8EDE2',
  onPrimaryContainer: '#103524',
  secondary: '#4A6357',
  onSecondary: '#FFFFFF',
  secondaryContainer: '#DCE8E1',
  onSecondaryContainer: '#24382F',
  error: '#9E4747',
  onError: '#FFFFFF',
  surface: '#F5F7F6',
  surfaceContainerLow: '#EFF2F0',
  surfaceContainer: '#E8ECEA',
  surfaceContainerHigh: '#E0E5E2',
  onSurface: '#14181C',
  onSurfaceVariant: '#4B5563',
  outline: '#6B7280',
  outlineVariant: '#CBD5E1',
  glassTint: 'light',
  glassSurface: 'rgba(255, 255, 255, 0.72)',
  glassSurfacePressed: 'rgba(255, 255, 255, 0.90)',
  glassModalSurface: 'rgba(245, 247, 246, 0.90)',
  glassBackdropScrim: 'rgba(20, 24, 28, 0.28)',
  glassPrimarySurface: 'rgba(34, 88, 64, 0.92)',
  glassPrimaryBorder: 'rgba(34, 88, 64, 0.50)',
  glassDangerSurface: 'rgba(158, 71, 71, 0.14)',
  glassDangerBorder: 'rgba(158, 71, 71, 0.34)',
  specularBorder: 'rgba(20, 24, 28, 0.12)',
  specularHighlight: 'rgba(255, 255, 255, 0.95)',
  hairline: 'rgba(20, 24, 28, 0.08)',
  inputUnderline: 'rgba(20, 24, 28, 0.16)',
  ambientSageGlow: 'rgba(47, 107, 80, 0.06)',
  ambientSlateGlow: 'rgba(148, 160, 178, 0.12)',
  toggleTrackOff: 'rgba(107, 114, 128, 0.26)',
  toggleTrackOn: 'rgba(47, 107, 80, 0.85)',
  toggleThumb: '#FFFFFF',
};

export const spacing = {
  gutterXs: 4,
  gutterSm: 8,
  gutterMd: 12,
  gutterLg: 16,
  gutterXl: 24,
  section: 20,
  pageMargin: 16,
} as const;

export const radii = {
  sm: 8,
  default: 12,
  md: 16,
  lg: 22,
  xl: 28,
  full: 9999,
} as const;

const sansFamily = Platform.select({
  android: 'sans-serif',
  default: 'System',
});

const sansMediumFamily = Platform.select({
  android: 'sans-serif-medium',
  default: 'System',
});

const monoFamily = Platform.select({
  android: 'monospace',
  default: 'monospace',
});

export const tabularNumsStyle: Pick<TextStyle, 'fontVariant'> = {
  fontVariant: ['tabular-nums'],
};

export const typography = {
  displayLg: {
    fontFamily: sansFamily,
    fontSize: 36,
    fontWeight: '400',
    lineHeight: 42,
    letterSpacing: -0.5,
  } as TextStyle,
  displayLgMobile: {
    fontFamily: sansFamily,
    fontSize: 28,
    fontWeight: '400',
    lineHeight: 34,
    letterSpacing: -0.25,
  } as TextStyle,
  headlineLg: {
    fontFamily: sansFamily,
    fontSize: 34,
    fontWeight: '400',
    lineHeight: 40,
    letterSpacing: -0.25,
  } as TextStyle,
  headlineLgMobile: {
    fontFamily: sansMediumFamily,
    fontSize: 22,
    fontWeight: '500',
    lineHeight: 28,
    letterSpacing: -0.2,
  } as TextStyle,
  titleLg: {
    fontFamily: sansMediumFamily,
    fontSize: 18,
    fontWeight: '600',
    lineHeight: 24,
    letterSpacing: -0.1,
  } as TextStyle,
  titleMd: {
    fontFamily: sansMediumFamily,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
    letterSpacing: 0,
  } as TextStyle,
  bodyLg: {
    fontFamily: sansFamily,
    fontSize: 15,
    fontWeight: '400',
    lineHeight: 22,
    letterSpacing: 0,
  } as TextStyle,
  bodyMd: {
    fontFamily: sansFamily,
    fontSize: 14,
    fontWeight: '400',
    lineHeight: 20,
    letterSpacing: 0,
  } as TextStyle,
  bodySm: {
    fontFamily: sansFamily,
    fontSize: 12,
    fontWeight: '400',
    lineHeight: 16,
    letterSpacing: 0.1,
  } as TextStyle,
  labelLg: {
    fontFamily: sansMediumFamily,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 18,
    letterSpacing: 0.1,
  } as TextStyle,
  labelMd: {
    fontFamily: sansMediumFamily,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
    letterSpacing: 0.2,
  } as TextStyle,
  labelSm: {
    fontFamily: sansMediumFamily,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 14,
    letterSpacing: 0.4,
  } as TextStyle,
  monoSm: {
    fontFamily: monoFamily,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
    letterSpacing: 0,
    fontVariant: ['tabular-nums'],
  } as TextStyle,
} as const;

export const motion = {
  stateChangeMs: 120,
  surfaceEnterMs: 240,
  surfaceExitMs: 160,
  ambientDriftMs: 18000,
} as const;

export const blurTokens = {
  controlIntensity: 28,
  surfaceIntensity: 24,
  modalIntensity: 36,
  backdropScrimBlurRadius: 24,
} as const;

export const statusDotColors = {
  blue: brandColors.infoBlue,
  red: brandColors.cancelMuted,
  green: brandColors.syncSage,
} as const;

export function getTheme(mode: ThemeMode): ThemePalette {
  return mode === 'light' ? lightPalette : darkPalette;
}
