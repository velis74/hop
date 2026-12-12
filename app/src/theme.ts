import type { ThemeDefinition } from 'vuetify';

/** The theme choices: the system's colour scheme, or a fixed light or dark theme. */
export const THEME_CHOICES = ['system', 'light', 'dark'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export const THEME_ICONS: Record<ThemeChoice, string> = {
  system: 'mdi-brightness-auto',
  light: 'mdi-weather-sunny',
  dark: 'mdi-weather-night',
};

/**
 * The light theme. Besides Vuetify's colours: `raise` (raised controls), `line` (borders), `select` (selected
 * rows), `late` (delays), `track` (rail) and `route-bus` (bus).
 */
export const LIGHT_THEME: ThemeDefinition = {
  dark: false,
  colors: {
    background: '#eef3f1',
    'on-background': '#172e28',
    surface: '#ffffff',
    'on-surface': '#172e28',
    'surface-bright': '#ffffff',
    'surface-light': '#f4f8f6',
    'surface-variant': '#4b655d',
    'on-surface-variant': '#eef3f1',
    primary: '#075747',
    'on-primary': '#ffffff',
    secondary: '#5943bf',
    'on-secondary': '#ffffff',
    warning: '#795000',
    'on-warning': '#ffffff',
    error: '#b3261e',
    'on-error': '#ffffff',
    info: '#0b57d0',
    'on-info': '#ffffff',
    success: '#146c2e',
    'on-success': '#ffffff',
    raise: '#f4f8f6',
    line: '#c1d1cb',
    select: '#e1f3eb',
    late: '#795000',
    track: '#097352',
    'route-bus': '#5943bf',
  },
  // Secondary text keeps 4.5:1 on every background of the theme (WCAG 1.4.3): `text-medium-emphasis` at 0.82, and the
  // label of a field, also a hovered filled one, at 0.82 of the field's 0.87 text (0.87 × 0.82).
  variables: { 'medium-emphasis-opacity': 0.82 },
};

/** The dark theme, with the colours of {@link LIGHT_THEME}. */
export const DARK_THEME: ThemeDefinition = {
  dark: true,
  colors: {
    background: '#18242b',
    'on-background': '#f2f7f6',
    surface: '#22323b',
    'on-surface': '#f2f7f6',
    'surface-bright': '#2a3d47',
    'surface-light': '#2a3d47',
    'surface-variant': '#b3c6cb',
    'on-surface-variant': '#18242b',
    primary: '#a7e8d0',
    'on-primary': '#133b2e',
    secondary: '#b4a9ff',
    'on-secondary': '#18242b',
    warning: '#ffdf9a',
    'on-warning': '#18242b',
    error: '#ffb4ab',
    'on-error': '#690005',
    info: '#a8c7fa',
    'on-info': '#062e6f',
    success: '#6dd58c',
    'on-success': '#00391a',
    raise: '#2a3d47',
    line: '#455963',
    select: '#294a46',
    late: '#ffdf9a',
    track: '#7be0bc',
    'route-bus': '#b4a9ff',
  },
};
