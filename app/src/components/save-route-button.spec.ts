import { describe, expect, it } from 'vitest';

import type { TransportMode } from '../api/hopwatch-api';
import { ROUTES_KEY } from '../stores/routes';
import { flushPromises, mountApp } from '../test-utils';

import SaveRouteButton from './save-route-button.vue';

const LJUBLJANA = {
  id: 'ijpp_1122804',
  name: 'Ljubljana',
  lat: 46.058509,
  lon: 14.512924,
  modes: ['rail', 'bus'] as TransportMode[],
};
const KRANJ = { id: 'ijpp_1122811', name: 'Kranj', lat: 46.238955, lon: 14.348073, modes: ['rail'] as TransportMode[] };

async function render(props: Record<string, unknown>) {
  const { wrapper } = await mountApp(SaveRouteButton, { props });
  return wrapper;
}

function stored() {
  return JSON.parse(window.localStorage.getItem(ROUTES_KEY) ?? 'null');
}

describe('SaveRouteButton', () => {
  it('is not shown without two different stops with ids', async () => {
    for (const props of [
      { from: LJUBLJANA, to: null },
      { from: null, to: KRANJ },
      { from: LJUBLJANA, to: LJUBLJANA },
      { from: { ...LJUBLJANA, id: null }, to: KRANJ },
    ]) {
      const wrapper = await render(props);
      expect(wrapper.find('button').exists()).toBe(false);
      wrapper.unmount();
    }
  });

  it('saves the route and says so in a status message', async () => {
    const wrapper = await render({ from: LJUBLJANA, to: KRANJ });
    const status = wrapper.get('[role="status"]');
    expect(status.text()).toBe('');
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.get('button').text()).toBe('Save route');
    expect(status.text()).toBe('Route saved: Ljubljana – Kranj.');
    expect(stored().routes).toHaveLength(1);
    expect(stored().routes[0]).toMatchObject({
      name: 'Ljubljana – Kranj',
      from: { id: LJUBLJANA.id },
      to: { id: KRANJ.id },
    });

    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(status.text()).toBe('This route is already in My routes.');
    await wrapper.setProps({ from: KRANJ, to: LJUBLJANA });
    expect(status.text()).toBe('');
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(status.text()).toBe('This route is already in My routes.');
    expect(stored().routes).toHaveLength(1);
  });

  it('says when My routes is full', async () => {
    const routes = Array.from({ length: 50 }, (_, index) => ({
      id: `far-${index}`,
      name: `A${index} – B${index}`,
      from: { id: `a${index}`, name: `A${index}`, lat: 40, lon: 10 },
      to: { id: `b${index}`, name: `B${index}`, lat: 40, lon: 10.05 },
    }));
    window.localStorage.setItem(ROUTES_KEY, JSON.stringify({ version: 1, routes }));
    const wrapper = await render({ from: LJUBLJANA, to: KRANJ });
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toBe('My routes is full (50 routes). Remove a route first.');
    expect(stored().routes).toHaveLength(50);
  });

  it('is disabled for routes saved by a newer version', async () => {
    window.localStorage.setItem(ROUTES_KEY, JSON.stringify({ version: 2, routes: [] }));
    const wrapper = await render({ from: LJUBLJANA, to: KRANJ });
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  });
});
