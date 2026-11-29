import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouteRecordRaw } from 'vue-router';

import { takeJourneyPageHandoff } from '../journeys/page-handoff';
import type { OtherTransport } from '../journeys/types';
import { plannerJourney, seedJourneys, storedJourneys } from '../test-journey-planner';
import { itinerary } from '../test-journeys';
import { flushPromises, mountApp, STUB_ROUTES } from '../test-utils';

import SaveJourneyButtons from './save-journey-buttons.vue';

const ROUTES: RouteRecordRaw[] = [
  ...STUB_ROUTES.filter((route) => !route.path.startsWith('/journeys')),
  { path: '/journeys/:journeyId', component: { render: () => null } },
];

const CAR_SHARE: OtherTransport = {
  kind: 'other',
  description: 'Car share',
  departure: '2026-11-27T10:00:00+01:00',
  arrival: '2026-11-27T12:00:00+01:00',
};

async function render(route = '/') {
  return mountApp(SaveJourneyButtons, { props: { itinerary: itinerary() }, routes: ROUTES, route });
}

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await flushPromises();
  }
}

function button(text: string, root: HTMLElement = document.body): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

function dialog(title: string): HTMLElement | undefined {
  return [...document.body.querySelectorAll<HTMLElement>('[aria-labelledby]')].find(
    (candidate) =>
      document.getElementById(candidate.getAttribute('aria-labelledby') ?? '')?.textContent?.trim() === title &&
      candidate.closest('.v-overlay--active'),
  );
}

function radio(root: HTMLElement, label: string): HTMLInputElement | undefined {
  return [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
    (input) => input.closest('.v-radio')?.textContent?.trim() === label,
  );
}

function status(): string {
  return document.querySelector('.save-journey [role="status"]')?.textContent?.trim() ?? '';
}

describe('SaveJourneyButtons', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-27T07:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves the connection as a new journey and links it next to the status message', async () => {
    await render();
    expect(button('Add to existing journey')).toBeUndefined();
    expect(button('Use for Ljubljana to Koper')).toBeUndefined();

    button('Save as my journey')!.click();
    await settle();

    expect(status()).toBe('Journey saved: Ljubljana – Koper.');
    const stored = storedJourneys();
    expect(stored.journeys).toHaveLength(1);
    expect(stored.journeys[0]).toMatchObject({ name: 'Ljubljana – Koper', currency: 'EUR' });
    const link = [...document.querySelectorAll<HTMLAnchorElement>('.save-journey a')].find(
      (anchor) => anchor.textContent?.trim() === 'Open Ljubljana – Koper',
    );
    expect(link?.getAttribute('href')).toBe(`/journeys/${stored.journeys[0].id}`);
    expect(button('Add to existing journey')).toBeDefined();
  });

  it('disables its buttons while the journeys are read-only', async () => {
    seedJourneys([plannerJourney()], { version: 2 });
    await render('/?journey=j1&section=x1');
    for (const text of ['Use for Ljubljana to Koper', 'Save as my journey', 'Add to existing journey']) {
      expect(button(text)?.disabled).toBe(true);
    }
  });

  it('adds the connection to the empty section it fills', async () => {
    seedJourneys([plannerJourney()]);
    await render();

    button('Add to existing journey')!.click();
    await settle();
    const add = dialog('Add to existing journey')!;
    expect(radio(add, 'Coast and lakes')?.checked).toBe(true);
    button('Add')!.click();
    await settle();

    expect(status()).toBe('Added to Coast and lakes: Ljubljana to Koper.');
    expect(storedJourneys().journeys[0].sections[0].transport?.kind).toBe('connection');
    expect(document.activeElement?.textContent?.trim()).toBe('Add to existing journey');
  });

  it('lists the active journey first and marks it', async () => {
    seedJourneys([plannerJourney({ id: 'j0', name: 'Alps' }), plannerJourney()], { activeJourneyId: 'j1' });
    await render();

    button('Add to existing journey')!.click();
    await settle();
    const labels = [...dialog('Add to existing journey')!.querySelectorAll('.v-radio')].map((item) =>
      item.textContent?.trim(),
    );
    expect(labels).toEqual(['Coast and lakes (active)', 'Alps']);
  });

  it('asks where a connection goes that fills no empty section, and adds nothing on Cancel', async () => {
    const journey = plannerJourney();
    journey.sections[0] = { ...journey.sections[0], transport: CAR_SHARE };
    seedJourneys([journey]);
    await render();

    button('Add to existing journey')!.click();
    await settle();
    button('Add')!.click();
    await settle();

    const where = dialog('Where does this connection go?')!;
    expect(where.textContent).toContain('Ljubljana – Koper, 10:05 does not fill an empty section of Coast and lakes.');
    expect(radio(where, 'Unclassified')?.checked).toBe(true);
    button('Cancel', where)!.click();
    await settle();

    expect(storedJourneys().journeys[0].unclassified).toHaveLength(0);
    expect(status()).toBe('');
    expect(document.activeElement?.textContent?.trim()).toBe('Add to existing journey');
  });

  it('adds a connection to Unclassified connections from the classification dialog', async () => {
    const journey = plannerJourney();
    journey.sections[0] = { ...journey.sections[0], transport: CAR_SHARE };
    seedJourneys([journey]);
    await render();

    button('Add to existing journey')!.click();
    await settle();
    button('Add')!.click();
    await settle();
    button('Save')!.click();
    await settle();

    expect(status()).toBe('Added to Coast and lakes: Unclassified connections.');
    expect(storedJourneys().journeys[0].unclassified).toHaveLength(1);
    expect(document.activeElement?.textContent?.trim()).toBe('Add to existing journey');
  });

  it('uses the connection for the section the planner finds transport for and opens the journey', async () => {
    seedJourneys([plannerJourney()]);
    const { router } = await render('/?journey=j1&section=x1');

    button('Use for Ljubljana to Koper')!.click();
    await settle();

    expect(router.currentRoute.value.fullPath).toBe('/journeys/j1');
    expect(storedJourneys().journeys[0].sections[0].transport?.kind).toBe('connection');
    expect(takeJourneyPageHandoff('j1')).toEqual({
      journeyId: 'j1',
      focusSectionId: 'x1',
      status: 'Transport of Ljubljana to Koper set.',
    });
  });
});
