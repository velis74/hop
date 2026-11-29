import { describe, expect, it } from 'vitest';
import type { RouteRecordRaw } from 'vue-router';

import { takeJourneyPageHandoff } from '../journeys/page-handoff';
import { plannerJourney, seedJourneys } from '../test-journey-planner';
import { flushPromises, mountApp, STUB_ROUTES } from '../test-utils';

import FindingTransportBanner from './finding-transport-banner.vue';

const ROUTES: RouteRecordRaw[] = [
  ...STUB_ROUTES.filter((route) => !route.path.startsWith('/journeys')),
  { path: '/journeys/:journeyId', component: { render: () => null } },
];

describe('FindingTransportBanner', () => {
  it('names the journey and the section, and goes back to the journey at that section', async () => {
    seedJourneys([plannerJourney()]);
    const { wrapper, router } = await mountApp(FindingTransportBanner, {
      routes: ROUTES,
      route: '/?journey=j1&section=x9',
    });

    const region = wrapper.get('section');
    expect(region.attributes('aria-label')).toBe('Finding transport');
    expect(region.text()).toContain('Finding transport for Coast and lakes: Kranj to Bled');

    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/journeys/j1');
    expect(takeJourneyPageHandoff('j1')).toEqual({ journeyId: 'j1', focusSectionId: 'x9' });
  });

  it('is not shown without a section of a journey on this device', async () => {
    seedJourneys([plannerJourney()]);
    for (const route of ['/', '/?journey=j1', '/?journey=nope&section=x1', '/?journey=j1&section=nope']) {
      const { wrapper } = await mountApp(FindingTransportBanner, { routes: ROUTES, route });
      expect(wrapper.find('section').exists()).toBe(false);
      wrapper.unmount();
    }
  });
});
