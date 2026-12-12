import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RideStatus, TripStop } from '../api/hop-api';
import { useActiveJourneyLive } from '../composables/active-journey';
import type { Journey, JourneyLegStop, RideLeg, Stay, StoredJourneys } from '../journeys/types';
import { JOURNEYS_KEY } from '../journeys/types';
import { useJourneysStore } from '../stores/journeys';
import { flushPromises, mockApi, mountApp } from '../test-utils';

import ActiveJourney from './active-journey.vue';

const ZONE = 'Europe/Ljubljana';
const NOW = new Date('2026-12-01T07:55:00+01:00');

function legStop(id: string, name: string, lat: number, lon: number, platform: string | null = null): JourneyLegStop {
  return { id, name, lat, lon, timeZone: ZONE, platform };
}

const LJUBLJANA = legStop('ijpp_1122804', 'Ljubljana', 46.0586, 14.513, '2');
const KRANJ = legStop('ijpp_1122811', 'Kranj', 46.23614, 14.35536);
const LESCE = legStop('ijpp_1122816', 'Lesce-Bled', 46.35993, 14.15745);

function stay(id: string, stop: JourneyLegStop, overrides: Partial<Stay> = {}): Stay {
  return {
    id,
    name: stop.name,
    kind: 'stop',
    lat: stop.lat,
    lon: stop.lon,
    timeZone: ZONE,
    stop: { id: stop.id as string, name: stop.name, lat: stop.lat, lon: stop.lon, modes: ['rail'], time_zone: ZONE },
    arrival: null,
    departure: null,
    nights: 0,
    sights: '',
    ...overrides,
  };
}

function ride(id: string, line: string, from: JourneyLegStop, to: JourneyLegStop, times: [string, string]): RideLeg {
  return {
    kind: 'ride',
    id,
    tripId: `e2e-trip-${id}`,
    mode: 'rail',
    line,
    headsign: 'Jesenice',
    operator: null,
    from,
    to,
    scheduledDeparture: times[0],
    scheduledArrival: times[1],
    ticketUrl: null,
    geometry: [],
    plan: { departure: times[0], arrival: times[1], price: null },
    realisation: {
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
    },
  };
}

/** Ljubljana → Kranj (0 nights) → Lesce-Bled, active; the second ride departs 10 minutes after the first arrives. */
function journey(): Journey {
  return {
    id: 'j1',
    name: 'Ljubljana – Lesce-Bled',
    currency: 'EUR',
    startedAt: '2026-12-01T07:00:00+01:00',
    endedAt: null,
    reportOpened: false,
    stays: [
      stay('s1', LJUBLJANA, { departure: '2026-12-01T08:00:00+01:00' }),
      stay('s2', KRANJ),
      stay('s3', LESCE, { arrival: '2026-12-01T09:10:00+01:00' }),
    ],
    sections: [
      {
        id: 'x1',
        fromStayId: 's1',
        toStayId: 's2',
        transport: {
          kind: 'connection',
          legs: [ride('r1', 'LPV 2418', LJUBLJANA, KRANJ, ['2026-12-01T08:05:00+01:00', '2026-12-01T08:35:00+01:00'])],
        },
      },
      {
        id: 'x2',
        fromStayId: 's2',
        toStayId: 's3',
        transport: {
          kind: 'connection',
          legs: [ride('r2', 'LPV 2420', KRANJ, LESCE, ['2026-12-01T08:45:00+01:00', '2026-12-01T09:05:00+01:00'])],
        },
      },
    ],
    alternatives: [],
    unclassified: [],
  };
}

function seed(value: Journey): void {
  const stored: StoredJourneys = { version: 1, activeJourneyId: value.id, journeys: [value] };
  window.localStorage.setItem(JOURNEYS_KEY, JSON.stringify(stored));
}

function tripStop(overrides: Partial<TripStop>): TripStop {
  return {
    id: 'ijpp_1122804',
    name: 'Ljubljana',
    lat: 46.0586,
    lon: 14.513,
    scheduled_arrival: null,
    expected_arrival: null,
    scheduled_departure: null,
    expected_departure: null,
    time_zone: ZONE,
    delay_minutes: 0,
    delay_source: 'official',
    platform: '2',
    cancelled: false,
    passed: false,
    ...overrides,
  };
}

function status(boarding: Partial<TripStop>, exit: Partial<TripStop>, overrides: Partial<RideStatus> = {}): RideStatus {
  return {
    trip_id: 'e2e-trip-r1',
    state: 'upcoming',
    cancelled: false,
    real_time: true,
    ticket_url: null,
    boarding: tripStop(boarding),
    exit: tripStop({ id: 'ijpp_1122811', name: 'Kranj', platform: null, ...exit }),
    ...overrides,
  };
}

async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await flushPromises();
  }
}

function regionNames(wrapper: VueWrapper): string[] {
  return wrapper.findAll('section[aria-labelledby]').map((section) => {
    const label = document.getElementById(section.attributes('aria-labelledby') ?? '');
    return label?.textContent?.trim() ?? '';
  });
}

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find((candidate) => candidate.text() === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found;
}

async function render(props: { rideFactsOnMap?: boolean } = {}) {
  const mounted = await mountApp(ActiveJourney, { props: { journey: journey(), ...props } });
  const store = useJourneysStore();
  await mounted.wrapper.setProps({ journey: store.activeJourney as Journey });
  await settle();
  return mounted;
}

describe('ActiveJourney', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(NOW);
    window.localStorage.clear();
    window.sessionStorage.clear();
    seed(journey());
    mockApi('get', '/trips/:id/status', status({}, {}));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the region "Active journey" with the journey name and its regions in order', async () => {
    const { wrapper } = await render();

    expect(regionNames(wrapper)[0]).toBe('Active journey');
    expect(wrapper.get('h2').text()).toBe('Ljubljana – Lesce-Bled');
    expect(button(wrapper, 'End journey').exists()).toBe(true);
    expect(regionNames(wrapper)).toEqual(['Active journey', 'Current ride', 'Alternatives', 'Coming up']);
  });

  it('names the current ride and counts down to its departure', async () => {
    const { wrapper } = await render();

    const current = wrapper.get('[data-current-ride-heading]');
    expect(current.element.tagName).toBe('H3');
    expect(current.text()).toBe('Train LPV 2418 to Jesenice');
    expect(wrapper.text()).toContain('Departs in 10 min');
    expect(wrapper.text()).toContain('Did I miss it?');
  });

  it('shows the delay, the platform and "Your stop is cancelled" from the trip status', async () => {
    const { wrapper } = await render();
    useActiveJourneyLive().setStatuses(
      {
        r1: status(
          {
            scheduled_departure: '2026-12-01T08:05:00+01:00',
            expected_departure: '2026-12-01T08:08:00+01:00',
            delay_minutes: 3,
            platform: '4',
          },
          { cancelled: true },
        ),
      },
      { r1: NOW.getTime() },
      new Set(),
    );
    await settle();

    expect(wrapper.text()).toContain('Departs in 13 min (3 min late)');
    expect(wrapper.text()).toContain('+3 min');
    expect(wrapper.text()).toContain('Platform 4');
    const alerts = wrapper.findAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].text()).toBe('Your stop is cancelled');
  });

  it('leaves the ride facts to the ride map, keeping the countdown, a cancelled stop and "Did I miss it"', async () => {
    const { wrapper } = await render({ rideFactsOnMap: true });
    useActiveJourneyLive().setStatuses(
      {
        r1: status(
          {
            scheduled_departure: '2026-12-01T08:05:00+01:00',
            expected_departure: '2026-12-01T08:08:00+01:00',
            delay_minutes: 3,
            platform: '4',
          },
          { cancelled: true },
        ),
      },
      { r1: NOW.getTime() },
      new Set(),
    );
    await settle();

    const region = wrapper.get('section.current-ride');
    const heading = region.get('[data-current-ride-heading]');
    expect(heading.element.tagName).toBe('H3');
    expect(heading.text()).toBe('Train LPV 2418 to Jesenice');
    expect(region.text()).not.toContain('08:05');
    expect(region.text()).toContain('Departs in 13 min (3 min late)');
    expect(region.text()).not.toContain('+3 min');
    expect(region.text()).not.toContain('Platform 4');
    expect(region.get('[role="alert"]').text()).toBe('Your stop is cancelled');
    expect(region.text()).toContain('Did I miss it?');
    expect(regionNames(wrapper)).toEqual(['Active journey', 'Current ride', 'Alternatives', 'Coming up']);
  });

  it('lists the transfer and the last stay in "Coming up"', async () => {
    const { wrapper } = await render();

    const items = wrapper.findAll('.coming-up__item').map((item) => item.text());
    expect(items.some((item) => item.includes('Transfer at Kranj to Train LPV 2420, 10 min'))).toBe(true);
    expect(items.at(-1)).toContain('Lesce-Bled: arrive');
  });

  it('shows "Delay impact" with the margin of the next transfer when the current ride is late', async () => {
    const { wrapper } = await render();
    useActiveJourneyLive().setStatuses(
      {
        r1: status(
          { scheduled_departure: '2026-12-01T08:05:00+01:00', expected_departure: '2026-12-01T08:05:00+01:00' },
          {
            scheduled_arrival: '2026-12-01T08:35:00+01:00',
            expected_arrival: '2026-12-01T08:47:00+01:00',
            delay_minutes: 12,
          },
        ),
      },
      { r1: NOW.getTime() },
      new Set(),
    );
    await settle();

    expect(regionNames(wrapper)).toEqual([
      'Active journey',
      'Current ride',
      'Alternatives',
      'Delay impact',
      'Coming up',
    ]);
    expect(wrapper.text()).toContain('Transfer at Kranj to Train LPV 2420: missed by 2 min');
    expect(wrapper.text()).toContain('Missed');
  });

  it('answers the catch-up search for a paid ride after the current ride is marked missed', async () => {
    const value = journey();
    const [first, second] = value.sections.map((section) => section.transport);
    if (first?.kind !== 'connection' || second?.kind !== 'connection') throw new Error('no connections');
    (first.legs[0] as RideLeg).realisation.missed = true;
    (second.legs[0] as RideLeg).realisation.paid = true;
    seed(value);
    const searches = mockApi('get', '/journeys', { detail: 'Unavailable.' }, { status: 502 });
    const { wrapper } = await render();
    await vi.waitFor(() => expect(wrapper.text()).toContain('Not available right now'));

    expect(searches.length).toBeGreaterThan(0);
    expect(wrapper.text()).not.toContain('Looking for a way to catch your paid ride');
  });

  it('"End journey" asks first, then ends the journey and opens its report', async () => {
    const { wrapper, router } = await render();
    await button(wrapper, 'End journey').trigger('click');
    await settle();

    const dialog = document.body.querySelector<HTMLElement>(
      '.v-overlay--active [role="dialog"], .v-overlay--active[role="dialog"]',
    );
    expect(dialog?.textContent).toContain('End journey?');
    expect(dialog?.textContent).toContain('End Ljubljana – Lesce-Bled? Its report opens.');
    [...(dialog?.querySelectorAll('button') ?? [])].find((element) => element.textContent?.trim() === 'Yes')?.click();
    await settle();

    expect(router.currentRoute.value.fullPath).toBe('/journeys/j1/report');
    const stored = JSON.parse(window.localStorage.getItem(JOURNEYS_KEY) ?? '{}') as StoredJourneys;
    expect(stored.activeJourneyId).toBeNull();
    expect(stored.journeys[0].endedAt).not.toBeNull();
  });
});
