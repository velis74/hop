import { describe, expect, it } from 'vitest';

import { contrastRatio } from './composables/journey-map-style';
import { DARK_THEME, LIGHT_THEME } from './theme';

const BACKGROUNDS = ['background', 'surface', 'surface-bright', 'surface-light', 'raise', 'select'];
const TEXT = [
  'on-surface',
  'primary',
  'secondary',
  'warning',
  'error',
  'info',
  'success',
  'late',
  'track',
  'route-bus',
];
const FILLED = ['primary', 'secondary', 'warning', 'error', 'info', 'success'];

describe.each([
  ['light', LIGHT_THEME],
  ['dark', DARK_THEME],
])('the %s theme', (_name, theme) => {
  const colours = theme.colors as Record<string, string>;

  it.each(TEXT.flatMap((text) => BACKGROUNDS.map((background) => [text, background])))(
    'gives %s text a contrast of at least 4.5:1 on %s (WCAG 1.4.3)',
    (text, background) => {
      expect(contrastRatio(colours[text], colours[background])).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(FILLED)('gives on-%s a contrast of at least 4.5:1 on %s', (fill) => {
    expect(contrastRatio(colours[`on-${fill}`], colours[fill])).toBeGreaterThanOrEqual(4.5);
  });

  it('gives secondary text a contrast of at least 4.5:1 on every background', () => {
    // Vuetify's defaults: high emphasis 0.87 (light) or 1 (dark), medium emphasis 0.6 or 0.7.
    const variables = theme.variables ?? {};
    const high = Number(variables['high-emphasis-opacity'] ?? (theme.dark ? 1 : 0.87));
    const opacity = high * Number(variables['medium-emphasis-opacity'] ?? (theme.dark ? 0.7 : 0.6));
    for (const background of BACKGROUNDS) {
      const [text, under] = [colours['on-surface'], colours[background]].map((hex) =>
        [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)),
      );
      const blended = `#${text
        .map((channel, index) => Math.round(channel * opacity + under[index] * (1 - opacity)))
        .map((channel) => channel.toString(16).padStart(2, '0'))
        .join('')}`;
      expect(contrastRatio(blended, colours[background]), background).toBeGreaterThanOrEqual(4.5);
    }
  });
});
