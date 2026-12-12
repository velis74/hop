import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent } from 'vue';
import type { RouteRecordRaw } from 'vue-router';

import { formatJourneyTime } from '../composables/use-journey-text';
import { at, connection, journey, ms, ride, stay, ZONE } from '../journeys/test-data';
import { type Journey, JOURNEYS_KEY } from '../journeys/types';
import { flushPromises, mountApp } from '../test-utils';

import NextJourneyCard from './next-journey-card.vue';

const Blank = defineComponent({ render: () => null });
const ROUTES: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: Blank },
  { path: '/journeys/:journeyId', name: 'myJourney', component: Blank },
];

const NOW = ms('07:00');

/** A journey from Ljubljana to Kranj whose ride departs at `departure` (local time on 1 December, or ISO 8601). */
function trip(id: string, name: string, departure: string, overrides: Partial<Journey> = {}): Journey {
  const arrival = new Date(Date.parse(at(departure)) + 30 * 60 * 1000).toISOString();
  return journey(
    [stay('ljubljana'), stay('kranj')],
    [connection(ride(`${id}-r1`, 'ljubljana', 'kranj', departure, arrival))],
    { id, name, ...overrides },
  );
}

function seed(journeys: Journey[], activeJourneyId: string | null = null): void {
  window.localStorage.setItem(JOURNEYS_KEY, JSON.stringify({ version: 1, activeJourneyId, journeys }));
}

async function render() {
  const { wrapper, router } = await mountApp(NextJourneyCard, { routes: ROUTES });
  await flushPromises();
  return { wrapper, router };
}

describe('NextJourneyCard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(NOW);
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the saved journey that starts first within 24 hours, with its start time and first stop', async () => {
    seed([trip('later', 'Trip to Kranj', '10:00'), trip('first', 'Morning trip', '08:05')]);
    const { wrapper, router } = await render();

    const region = wrapper.get('section');
    const heading = wrapper.get('h2');
    expect(heading.text()).toBe('Next journey');
    expect(region.attributes('aria-labelledby')).toBe(heading.attributes('id'));
    const link = wrapper.get('a');
    expect(link.text()).toBe('Morning trip');
    expect(link.attributes('href')).toBe(router.resolve({ name: 'myJourney', params: { journeyId: 'first' } }).href);
    expect(wrapper.get('.next-journey-start').text()).toBe('Starts 08:05 at Ljubljana');
  });

  it('leaves out the active journey, ended journeys and journeys that have started', async () => {
    seed(
      [
        trip('active', 'Active', '07:30'),
        trip('ended', 'Ended', '07:40', { endedAt: at('06:00') }),
        trip('past', 'Past', '06:30'),
        trip('next', 'Next one', '09:00'),
      ],
      'active',
    );
    const { wrapper } = await render();

    expect(wrapper.get('a').text()).toBe('Next one');
  });

  it('shows a journey of the next day with its date, in the zone of its first stop', async () => {
    const start = '2026-12-02T06:00:00+01:00';
    seed([trip('tomorrow', 'Early train', start)]);
    const { wrapper } = await render();

    const time = formatJourneyTime('en-GB', start, ZONE, new Date(NOW));
    expect(time).not.toBe('06:00');
    expect(wrapper.get('.next-journey-start').text()).toBe(`Starts ${time} at Ljubljana`);
  });

  it('renders nothing without a journey starting within 24 hours', async () => {
    seed([trip('far', 'Far away', '2026-12-02T08:00:00+01:00'), journey([stay('ljubljana')], [], { id: 'empty' })]);
    const { wrapper } = await render();

    expect(wrapper.find('section').exists()).toBe(false);
  });

  it('takes the start and the place from the first stay when the journey has no rides', async () => {
    seed([journey([stay('bled', { departure: at('09:30') }), stay('kranj')], [], { id: 'walk', name: 'Lake walk' })]);
    const { wrapper } = await render();

    expect(wrapper.get('a').text()).toBe('Lake walk');
    expect(wrapper.get('.next-journey-start').text()).toBe('Starts 09:30 at Bled');
  });

  it('names the first stay when its departure is the start, not the boarding stop of a later ride', async () => {
    seed([
      journey(
        [stay('ljubljana', { departure: at('08:00') }), stay('kranj'), stay('bled')],
        [null, connection(ride('r1', 'kranj', 'bled', '12:00', '12:40'))],
        { id: 'mixed', name: 'Mixed' },
      ),
    ]);
    const { wrapper } = await render();

    expect(wrapper.get('.next-journey-start').text()).toBe('Starts 08:00 at Ljubljana');
  });

  it('names the boarding stop of the first ride when its departure is the start', async () => {
    seed([
      journey(
        [stay('ljubljana', { departure: at('09:00') }), stay('kranj'), stay('bled')],
        [null, connection(ride('r1', 'kranj', 'bled', '08:30', '09:10'))],
        { id: 'mixed', name: 'Mixed' },
      ),
    ]);
    const { wrapper } = await render();

    expect(wrapper.get('.next-journey-start').text()).toBe('Starts 08:30 at Kranj');
  });

  it('hides the journey once its start has passed', async () => {
    seed([trip('soon', 'Soon', '07:01')]);
    const { wrapper } = await render();
    expect(wrapper.get('a').text()).toBe('Soon');

    vi.advanceTimersByTime(2 * 60 * 1000);
    await flushPromises();
    expect(wrapper.find('section').exists()).toBe(false);
  });
});
