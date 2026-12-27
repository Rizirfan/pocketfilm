import type { TextStyle } from 'react-native';

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceElevated: string;
  surfaceSubtle: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  accent: string;
  accentPressed: string;
  accentSubtle: string;
  border: string;
  separator: string;
  danger: string;
  success: string;
  warning: string;
  scrim: string;
  tabBarBackground: string;
}

export interface AppTheme {
  mode: 'light' | 'dark';
  colors: ThemeColors;
  spacing: typeof spacing;
  radii: typeof radii;
  typography: typeof typography;
}

export const MIN_TOUCH_TARGET = 48;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const radii = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export const typography: Record<string, TextStyle> = {
  largeTitle: {
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  sectionTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  body: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '400',
  },
  bodyMedium: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '500',
  },
  callout: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '400',
  },
  calloutMedium: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    letterSpacing: 0.1,
  },
  tabLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
  },
};

export const lightTheme: AppTheme = {
  mode: 'light',
  colors: {
    background: '#F5F5F7',
    surface: '#FFFFFF',
    surfaceElevated: '#FFFFFF',
    surfaceSubtle: '#EAEAEF',
    textPrimary: '#171717',
    textSecondary: '#777777',
    textTertiary: '#9B9BA1',
    accent: '#007AFF',
    accentPressed: '#0062CC',
    accentSubtle: 'rgba(0, 122, 255, 0.10)',
    border: 'rgba(23, 23, 23, 0.08)',
    separator: 'rgba(23, 23, 23, 0.07)',
    danger: '#D93025',
    success: '#1E8E3E',
    warning: '#B06000',
    scrim: 'rgba(0, 0, 0, 0.38)',
    tabBarBackground: '#FFFFFF',
  },
  spacing,
  radii,
  typography,
};

export const darkTheme: AppTheme = {
  mode: 'dark',
  colors: {
    background: '#171719',
    surface: '#252529',
    surfaceElevated: '#2D2D32',
    surfaceSubtle: '#1E1E22',
    textPrimary: '#FFFFFF',
    textSecondary: '#AAAAAA',
    textTertiary: '#77777E',
    accent: '#0A84FF',
    accentPressed: '#409CFF',
    accentSubtle: 'rgba(10, 132, 255, 0.16)',
    border: 'rgba(255, 255, 255, 0.09)',
    separator: 'rgba(255, 255, 255, 0.08)',
    danger: '#FF453A',
    success: '#32D74B',
    warning: '#FF9F0A',
    scrim: 'rgba(0, 0, 0, 0.56)',
    tabBarBackground: '#1D1D20',
  },
  spacing,
  radii,
  typography,
};
