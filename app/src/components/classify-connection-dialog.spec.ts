import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConnectionLeg, RideLeg } from '../journeys/types';
import type { JourneyChangeResult } from '../stores/journeys';
import { plannerJourney, seedJourneys, storedJourneys } from '../test-journey-planner';
import { flushPromises, mountApp } from '../test-utils';

import ClassifyConnectionDialog from './classify-connection-dialog.vue';

const REALISATION: RideLeg['realisation'] = {
  used: false,
  usedByUser: false,
  paid: false,
  pricePaid: null,
  hasTicket: false,
  missed: false,
  departure: null,
  arrival: null,
  departureByUser: false,
  arrivalByUser: false,
  cancelled: false,
  notInTimetable: false,
};

/** A bus from Ljubljana to Bled: both ends are stays, with Koper between them. */
const LJUBLJANA_BLED: ConnectionLeg[] = [
  {
    kind: 'ride',
    id: 'r9',
    tripId: 'trip-9',
    mode: 'bus',
    line: '400',
    headsign: 'Bled',
    operator: null,
    from: {
      id: 'id:Ljubljana',
      name: 'Ljubljana',
      lat: 46.0584,
      lon: 14.5127,
      timeZone: 'Europe/Ljubljana',
      platform: null,
    },
    to: { id: 'ijpp_1123395', name: 'Bled', lat: 46.3688, lon: 14.1141, timeZone: 'Europe/Ljubljana', platform: null },
    scheduledDeparture: '2026-11-27T11:00:00+01:00',
    scheduledArrival: '2026-11-27T12:20:00+01:00',
    ticketUrl: null,
    geometry: [],
    plan: { departure: '2026-11-27T11:00:00+01:00', arrival: '2026-11-27T12:20:00+01:00', price: null },
    realisation: REALISATION,
  },
];

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await flushPromises();
  }
}

function overlay(): HTMLElement {
  const found = document.querySelector<HTMLElement>('.v-overlay--active');
  if (!found) throw new Error('No open dialog');
  return found;
}

function radio(label: string): HTMLInputElement {
  const found = [...overlay().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
    (input) => input.closest('.v-radio')?.textContent?.trim() === label,
  );
  if (!found) throw new Error(`No radio ${label}`);
  return found;
}

function button(text: string): HTMLButtonElement {
  const found = [...overlay().querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!found) throw new Error(`No button ${text}`);
  return found;
}

async function render(showIntro = false) {
  const journey = plannerJourney({ unclassified: [{ id: 'u1', legs: LJUBLJANA_BLED }] });
  seedJourneys([journey]);
  const done: JourneyChangeResult[] = [];
  const mounted = await mountApp(ClassifyConnectionDialog, {
    props: {
      journeyId: 'j1',
      source: { kind: 'unclassified', id: 'u1' },
      showIntro,
      onDone: (r: JourneyChangeResult) => done.push(r),
    },
    models: { modelValue: true },
  });
  await settle();
  return { ...mounted, done };
}

describe('ClassifyConnectionDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-27T07:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens on "Unclassified", focused, without the intro for an unclassified connection', async () => {
    await render();

    const title = overlay().querySelector('h2');
    expect(title?.textContent?.trim()).toBe('Where does this connection go?');
    expect(overlay().textContent).not.toContain('does not fill an empty section');
    expect(radio('Unclassified').checked).toBe(true);
    expect(document.activeElement).toBe(radio('Unclassified'));
    expect(overlay().querySelector('[role="radiogroup"], .v-radio-group')?.textContent).toContain(
      'Use the connection as',
    );
  });

  it("shows the intro with the connection's description", async () => {
    await render(true);
    expect(overlay().textContent).toContain(
      'Ljubljana – Bled, 11:00 does not fill an empty section of Coast and lakes.',
    );
  });

  it('disables "New stays" when both ends are stays with other stays between them, and says why', async () => {
    await render();
    const newStays = radio('New stays');
    expect(newStays.disabled).toBe(true);
    const description = document.getElementById(newStays.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent?.trim()).toBe('Both ends are stays already, with other stays between them.');
  });

  it('offers the sections, the first empty one chosen', async () => {
    await render();
    radio('Transport of a section').click();
    await settle();
    expect(overlay().querySelector('.classify-detail')?.textContent).toContain('Ljubljana to Koper');
  });

  it('creates an alternative between the stays nearest to its ends, out of Unclassified connections', async () => {
    const { done, wrapper } = await render();
    radio('Alternative route').click();
    await settle();
    const detail = overlay().querySelector('.classify-detail')?.textContent ?? '';
    expect(detail).toContain('Leaves from');
    expect(detail).toContain('Ljubljana');
    expect(detail).toContain('Rejoins at');
    expect(detail).toContain('Bled');

    button('Save').click();
    await settle();

    expect(done).toHaveLength(1);
    expect(done[0].ok).toBe(true);
    const journey = storedJourneys().journeys[0];
    expect(journey.unclassified).toHaveLength(0);
    expect(
      journey.alternatives.some((alt) => alt.fromStayId === 's1' && alt.toStayId === 's3' && !alt.stays.length),
    ).toBe(true);
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false]);
  });

  it('closes on Escape without a change', async () => {
    const { done, wrapper } = await render();
    (document.activeElement ?? overlay()).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(done).toHaveLength(0);
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false]);
    expect(storedJourneys().journeys[0].unclassified).toHaveLength(1);
  });
});
