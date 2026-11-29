import { describe, expect, it } from 'vitest';

import { isAmount, normaliseAmount } from './journey-dialog-actions';

describe('journey dialog amounts', () => {
  it.each(['0', '4', '4.2', '4,20', ' 12.40 ', '1000'])('accepts %j', (text) => {
    expect(isAmount(text)).toBe(true);
  });

  it.each(['-1', '4.205', '4.', '.5', 'abc', '1 000', '4,2,0'])('refuses %j', (text) => {
    expect(isAmount(text)).toBe(false);
  });

  it('stores an amount with a decimal point and two decimals, and nothing for an empty text', () => {
    expect(normaliseAmount('4,2')).toBe('4.20');
    expect(normaliseAmount(' 12 ')).toBe('12.00');
    expect(normaliseAmount('')).toBeNull();
    expect(normaliseAmount(null)).toBeNull();
  });
});
