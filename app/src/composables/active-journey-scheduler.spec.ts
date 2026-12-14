import { HttpResponse } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineComponent } from 'vue';

import type { RideStatus } from '../api/hop-api';
import { connection, journey, ms, ride, status, stay, ZONE } from '../journeys/test-data';
import { JOURNEYS_KEY, type Journey, type RideLeg, type StoredJourneys } from '../journeys/types';
import { useJourneysStore } from '../stores/journeys';
import { flushPromises, mockApi, mountApp } from '../test-utils';

import { useActiveJourneyLive, useActiveJourneyScheduler } from './active-journey';
import type { RefreshClock } from './use-refresh-scheduler';

const browserZone = process.env.TZ;

let current = 0;
const clock: RefreshClock = { now: () => current, every: () => () => undefined };

let tick: () => Promise<void> = async () => undefined;

const Host = defineComponent({
  setup() {
    ({ tick } = useActiveJourneyScheduler({ clock }));
    return () => null;
  },
});

/** Ljubljana → Kranj (0 nights) → Lesce-Bled, active: ride a 08:05–08:35, ride b 09:45–10:05. */
function active(): Journey {
  const a = ride('a', 'ljubljana', 'kranj', '08:05', '08:35');
  const b = ride('b', 'kranj', 'lesce', '09:45', '10:05');
  return journey([stay('ljubljana'), stay('kranj'), stay('lesce')], [connection(a), connection(b)], {
    startedAt: '2026-12-01T07:00:00+01:00',
  });
}

function seed(value: Journey, activeJourneyId: string | null = value.id): void {
  const stored: StoredJourneys = { version: 1, activeJourneyId, journeys: [value] };
  window.localStorage.setItem(JOURNEYS_KEY, JSON.stringify(stored));
}

function rides(value: Journey): [RideLeg, RideLeg] {
  const [a, b] = value.sections.map((entry) =>
    entry.transport?.kind === 'connection' ? entry.transport.legs[0] : null,
  );
  if (a?.kind !== 'ride' || b?.kind !== 'ride') throw new Error('expected rides');
  return [a, b];
}

function tripsOf(requests: { url: URL }[]): string[] {
  return requests.map((request) => decodeURIComponent(request.url.pathname.split('/').at(-2) ?? ''));
}

async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await flushPromises();
  }
}

describe('useActiveJourneyScheduler', () => {
  beforeEach(() => {
    process.env.TZ = ZONE;
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  afterEach(() => {
    process.env.TZ = browserZone;
  });

  it('polls the next ride of the active journey departing more than 30 minutes later (F item 72)', async () => {
    const value = active();
    seed(value);
    const [a] = rides(value);
    const requests = mockApi('get', '/trips/:id/status', status(a));
    current = ms('07:55');
    await mountApp(Host);
    await settle();

    const trips = tripsOf(requests);
    expect(trips).toContain('trip-a');
    expect(trips).toContain('trip-b');
  });

  it('opens the report when the journey ends by itself in journey mode (F item 68)', async () => {
    seed(active());
    mockApi('get', '/trips/:id/status', { detail: 'Refused.' }, { status: 502 });
    current = ms('10:36');
    const { router } = await mountApp(Host);
    await settle();

    expect(router.currentRoute.value.fullPath).toBe('/journeys/j1/report');
    expect(useActiveJourneyLive().endedBanner).toBeNull();
  });

  it('shows the "Journey ended" banner when the journey ends by itself while another page is shown', async () => {
    seed(active());
    mockApi('get', '/trips/:id/status', { detail: 'Refused.' }, { status: 502 });
    current = ms('10:36');
    const { router } = await mountApp(Host, { route: '/departures' });
    await settle();

    const live = useActiveJourneyLive();
    expect(router.currentRoute.value.fullPath).toBe('/departures');
    expect(live.endedBanner).toEqual({ journeyId: 'j1', name: 'Test journey' });
  });

  it('waits for the late last ride of the active journey while another page is shown', async () => {
    const value = active();
    seed(value);
    const [, b] = rides(value);
    const requests = mockApi('get', '/trips/:id/status', status(b, { arrival: '10:25', passed: true }));
    current = ms('10:36');
    await mountApp(Host, { route: '/settings' });
    await settle();

    expect(tripsOf(requests)).toEqual(['trip-b']);
    expect(useJourneysStore().activeJourneyId).toBe('j1');
    expect(useActiveJourneyLive().endedBanner).toBeNull();
  });

  it('marks the previous current ride used when it arrived while another page was shown (D item 51a)', async () => {
    const value = active();
    seed(value);
    const [a, b] = rides(value);
    const answers: Record<string, RideStatus> = { 'trip-a': status(a), 'trip-b': status(b) };
    mockApi('get', '/trips/:id/status', ({ params }: { params: Record<string, unknown> }) =>
      HttpResponse.json(answers[params.id as string]),
    );
    current = ms('07:56');
    const { router } = await mountApp(Host);
    await settle();
    await router.push('/settings');
    current = ms('07:57');
    await tick();
    answers['trip-a'] = status(a, { state: 'arrived', departure: '08:06', arrival: '08:36', passed: true });
    current = ms('08:50');
    await tick();
    await router.push('/');
    current = ms('08:51');
    await tick();
    await settle();

    const [ridden] = rides(useJourneysStore().journeyById('j1') as Journey);
    expect(ridden.realisation.used).toBe(true);
  });

  it('polls the current ride of the active journey once while its journey page is shown', async () => {
    const value = active();
    seed(value);
    const [a] = rides(value);
    const requests = mockApi('get', '/trips/:id/status', status(a));
    current = ms('08:10');
    await mountApp(Host, { route: '/journeys/j1' });
    await settle();

    const trips = tripsOf(requests);
    expect(trips.filter((trip) => trip === 'trip-a')).toHaveLength(1);
    expect(trips.filter((trip) => trip === 'trip-b')).toHaveLength(1);
  });

  it('polls nothing without an active journey while another page is shown', async () => {
    seed(active(), null);
    const requests = mockApi('get', '/trips/:id/status', { detail: 'Refused.' }, { status: 502 });
    current = ms('08:10');
    await mountApp(Host, { route: '/settings' });
    await settle();

    expect(requests).toEqual([]);
  });
});
