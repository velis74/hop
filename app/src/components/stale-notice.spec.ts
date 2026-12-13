import { config } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { mountApp } from '../test-utils';

import StaleNotice from './stale-notice.vue';

// Attributes reach the alert element through VAlert's transition; the test-utils transition stub keeps them on itself.
config.global.stubs = { ...config.global.stubs, transition: false };

const NOW = Date.parse('2026-11-27T08:00:00Z');
const UPDATED = NOW - 3 * 60 * 1000;

async function render(props: Record<string, unknown>) {
  const { wrapper } = await mountApp(StaleNotice, { props: { updatedAt: UPDATED, now: NOW, ...props } });
  return wrapper;
}

describe('StaleNotice', () => {
  it('is a polite live region without a role, never an alert', async () => {
    const wrapper = await render({});
    const region = wrapper.get('.stale-notice');
    expect(region.attributes('role')).toBeUndefined();
    expect(region.attributes('aria-live')).toBe('polite');
    expect(region.attributes('aria-atomic')).toBe('true');
    expect(region.text()).toMatch(/^Not updated since \d\d:\d\d$/u);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
  });

  it('keeps the polite region while the data is fresh', async () => {
    const wrapper = await render({ updatedAt: NOW - 60 * 1000 });
    const region = wrapper.get('.stale-notice');
    expect(region.attributes('aria-live')).toBe('polite');
    expect(region.attributes('role')).toBeUndefined();
    expect(region.text()).toBe('');
  });

  it('is neither a live region nor an alert with live false', async () => {
    const wrapper = await render({ live: false });
    expect(wrapper.text()).toMatch(/^Not updated since \d\d:\d\d$/u);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.find('[aria-live]').exists()).toBe(false);
  });

  it('looks like a tonal warning alert', async () => {
    const wrapper = await render({});
    expect(wrapper.get('.v-alert').classes()).toEqual(
      expect.arrayContaining(['v-alert--variant-tonal', 'text-warning']),
    );
  });
});
