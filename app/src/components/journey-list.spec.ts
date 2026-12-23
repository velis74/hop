import { describe, expect, it, vi } from 'vitest';

import type { Journeys } from '../api/hop-api';
import { itinerary, journeysPage, leg, legStop } from '../test-journeys';
import { flushPromises, mountApp } from '../test-utils';

import JourneyList from './journey-list.vue';

function time(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Ljubljana' }).format(
    new Date(iso),
  );
}

async function render(props: { journeys: Journeys | null; error?: boolean; selectedId?: string | null }) {
  const { wrapper } = await mountApp(JourneyList, { props: { selectedId: null, ...props } });
  return wrapper;
}

function rows(wrapper: Awaited<ReturnType<typeof render>>) {
  return wrapper.findAll('[role="row"].df-anchored');
}

function button(wrapper: Awaited<ReturnType<typeof render>>, text: string) {
  return wrapper.findAll('button').filter((candidate) => candidate.text() === text);
}

describe('JourneyList', () => {
  it('is a section headed "Journeys" with a table of itineraries named by the heading', async () => {
    const wrapper = await render({ journeys: journeysPage([itinerary(), itinerary({ id: 'it-2' })]) });

    const heading = wrapper.get('h2');
    expect(heading.text()).toBe('Journeys');
    expect(wrapper.get('section').attributes('aria-labelledby')).toBe(heading.attributes('id'));
    const table = wrapper.get('[role="table"]');
    expect(table.attributes('aria-labelledby')).toBe(heading.attributes('id'));
    expect(rows(wrapper)).toHaveLength(2);
    expect(rows(wrapper)[0].findAll('[role="cell"]')).toHaveLength(2);
  });

  it('names the columns of the table', async () => {
    const wrapper = await render({ journeys: journeysPage([itinerary()]) });

    const headerRowId = wrapper.get('[role="table"]').attributes('aria-owns')!.split(' ')[0];
    const headers = wrapper.get(`[id="${headerRowId}"]`).findAll('[role="columnheader"]');
    expect(headers.map((header) => header.text())).toEqual(['Journey', 'Legs']);
  });

  it('shows a card of two lines: times and the boarding and alighting stop; time per mode and transfers', async () => {
    const wrapper = await render({ journeys: journeysPage([itinerary()]) });

    const card = rows(wrapper)[0].get('.journey-card-select');
    const [first, second] = card.findAll('.journey-card-line');
    expect(first.text()).toBe(`${time('2026-11-27T09:05:00Z')} – ${time('2026-11-27T10:35:00Z')} Ljubljana → Koper`);
    expect(second.findAll('.journey-mode-total').map((total) => total.text())).toEqual([
      'Train 1 h 15 min',
      'Walk 5 min',
      'Bus 10 min',
    ]);
    expect(second.get('.journey-transfers').text()).toBe('1 transfer 1');
    expect(second.get('.journey-transfers').attributes('title')).toBe('1 transfer');
    // Without real-time data there is no delay; the legs are shown only for the selected journey.
    expect(card.find('.journey-delay').exists()).toBe(false);
    expect(rows(wrapper)[0].find('.journey-legs').exists()).toBe(false);
  });

  it('shows only named ride lines in travel order on a collapsed lively card', async () => {
    const legs = [
      leg({ line: 'IC 502' }),
      leg({ mode: 'walk', line: 'Footpath' }),
      leg({ mode: 'bus', line: null }),
      leg({ mode: 'bus', line: 'B12' }),
    ];
    const wrapper = await render({ journeys: journeysPage([itinerary({ legs, transfers: 2 })]) });

    const badges = wrapper.get('.journey-card-select').findAll('.journey-line-badge');
    expect(badges.map((badge) => badge.text())).toEqual(['IC 502', 'B12']);
  });

  it('keeps the simple card free of line badges', async () => {
    window.localStorage.setItem('hop.experience', 'simple');
    const wrapper = await render({ journeys: journeysPage([itinerary()]) });

    const card = wrapper.get('.journey-card-select');
    expect(card.find('.journey-line-badge').exists()).toBe(false);
    expect(card.text()).not.toContain('IC 502');
  });

  it('names the stops of the first and the last ride, and the ends of a journey on foot', async () => {
    const walkLeg = (from: string, to: string) =>
      leg({
        mode: 'walk',
        line: null,
        headsign: null,
        operator: null,
        trip_id: null,
        from: legStop(from, '2026-11-27T09:00:00Z'),
        to: legStop(to, '2026-11-27T09:05:00Z'),
      });
    const wrapper = await render({
      journeys: journeysPage([
        itinerary({ legs: [walkLeg('Home', 'Ljubljana'), leg(), walkLeg('Divača', 'Work')] }),
        itinerary({ id: 'it-2', transfers: 0, duration_minutes: 5, legs: [walkLeg('Home', 'Work')] }),
      ]),
    });

    // The recommended order puts the 5-minute walk first.
    const stops = rows(wrapper).map((row) => row.get('.journey-stops').text());
    expect(stops).toEqual(['Home → Work', 'Ljubljana → Divača']);
  });

  it.each([
    [0, 'No transfers'],
    [2, '2 transfers'],
  ])('counts %i transfers', async (transfers, text) => {
    const wrapper = await render({ journeys: journeysPage([itinerary({ transfers })]) });

    expect(wrapper.get('.journey-transfers').text()).toBe(`${text} ${transfers}`);
  });

  it.each([
    ['2026-11-27T10:39:00Z', '+4 min', true],
    ['2026-11-27T10:35:00Z', 'On time', false],
    ['2026-11-27T10:33:00Z', '2 min early', false],
    // In minutes of the clock, as the expected arrival is shown: 10:37:30 is 10:37.
    ['2026-11-27T10:37:30Z', '+2 min', true],
    ['2026-11-27T10:34:40Z', '1 min early', false],
  ])('shows the delay of the arrival %s', async (expected, text, late) => {
    const wrapper = await render({ journeys: journeysPage([itinerary({ expected_arrival: expected })]) });

    const delay = wrapper.get('.journey-card-select .journey-delay');
    expect(delay.text()).toBe(`Arrival ${text}`);
    expect(delay.get('.visually-hidden').text()).toBe('Arrival');
    expect(delay.classes().includes('text-error')).toBe(late);
  });

  it('gives a long time per mode in hours and minutes', async () => {
    const wrapper = await render({
      journeys: journeysPage([
        itinerary({ legs: [leg({ to: legStop('Divača', '2026-11-27T10:45:00Z') })], transfers: 0 }),
      ]),
    });

    expect(wrapper.get('.journey-mode-total').text()).toBe('Train 1 h 40 min');
  });

  it('shows the legs of the selected journey', async () => {
    const wrapper = await render({
      journeys: journeysPage([itinerary(), itinerary({ id: 'it-2' })]),
      selectedId: 'it-1',
    });

    expect(rows(wrapper)[1].find('.journey-legs').exists()).toBe(false);
    const legs = rows(wrapper)[0].get('ul');
    expect(legs.attributes('aria-label')).toBe('Legs');
    const texts = legs.findAll('li').map((entry) => entry.text());
    expect(texts[0]).toContain('Train IC 502 to Koper');
    expect(texts[0]).toContain(`${time('2026-11-27T09:05:00Z')} Ljubljana – ${time('2026-11-27T10:20:00Z')} Divača`);
    expect(texts[0]).toContain('Platform 3');
    expect(texts[1]).toContain('Walk 240 m');
    expect(texts[2]).toContain('Bus 1 to Koper');
    expect(rows(wrapper)[0].find('.journey-expected').exists()).toBe(false);
  });

  it('shows expected times, delays with their source and ticket links where known', async () => {
    const wrapper = await render({
      selectedId: 'it-1',
      journeys: journeysPage([
        itinerary({
          expected_departure: '2026-11-27T09:07:00Z',
          expected_arrival: '2026-11-27T10:41:00Z',
          legs: [
            leg({ delay_minutes: 2, delay_source: 'official', ticket_url: 'https://tickets.example/ic502' }),
            leg({ mode: 'bus', line: '6', headsign: null, delay_minutes: -1 }),
            leg({ mode: 'tram', line: '2', delay_minutes: 0, delay_source: 'estimate' }),
            leg({ mode: 'walk', line: null, headsign: null, distance_m: null }),
          ],
        }),
      ]),
    });

    expect(wrapper.get('.journey-expected').text()).toBe(
      `Expected departure ${time('2026-11-27T09:07:00Z')}. Expected arrival ${time('2026-11-27T10:41:00Z')}`,
    );
    const legs = wrapper.findAll('.journey-leg');
    expect(legs[0].text()).toContain('+2 min (official)');
    expect(legs[0].find('.text-error').exists()).toBe(true);
    expect(legs[0].get('a').attributes()).toMatchObject({ href: 'https://tickets.example/ic502', target: '_blank' });
    expect(legs[0].get('a').text()).toBe('Tickets');
    expect(legs[1].text()).toContain('Bus 6');
    expect(legs[1].text()).not.toContain(' to ');
    expect(legs[1].text()).toContain('1 min early');
    expect(legs[0].find('.d-sr-only').exists()).toBe(false);
    expect(legs[2].get('.d-sr-only').text()).toBe('(estimate)');
    expect(legs[2].text()).toContain('On time (estimate)');
    expect(legs[2].text()).toContain('Tram 2 to Koper');
    expect(legs[2].text()).toContain('On time');
    expect(legs[3].get('.journey-leg-name').text()).toBe('Walk');
  });

  it('names the platform of a train as a track and of a bus as a platform', async () => {
    const bus = leg({ mode: 'bus', line: '6', from: legStop('Kranj AP', '2026-11-27T10:30:00Z', { platform: '4' }) });
    const { wrapper } = await mountApp(JourneyList, {
      props: { selectedId: 'it-1', journeys: journeysPage([itinerary({ legs: [leg(), bus] })]) },
      locale: 'sl',
    });

    const legs = wrapper.findAll('.journey-leg').map((entry) => entry.text());
    expect(legs[0]).toContain('Tir 3');
    expect(legs[1]).toContain('Peron 4');
  });

  it('tells screen readers that a vehicle late by an estimate can make up a few minutes', async () => {
    const wrapper = await render({
      selectedId: 'it-1',
      journeys: journeysPage([itinerary({ legs: [leg({ delay_minutes: 4, delay_source: 'estimate' })] })]),
    });

    const ride = wrapper.get('.journey-leg');
    expect(ride.get('.d-sr-only').text()).toBe(
      '(estimate: the vehicle can make up a few minutes, and the delay can grow suddenly)',
    );
    expect(ride.text()).toContain(
      '+4 min (estimate: the vehicle can make up a few minutes, and the delay can grow suddenly)',
    );
  });

  it('does not repeat an expected time equal to the timetable', async () => {
    const wrapper = await render({
      journeys: journeysPage([
        itinerary({ expected_departure: '2026-11-27T09:05:00Z', expected_arrival: '2026-11-27T10:35:00Z' }),
      ]),
      selectedId: 'it-1',
    });

    expect(wrapper.find('.journey-legs').exists()).toBe(true);
    expect(wrapper.find('.journey-expected').exists()).toBe(false);
  });

  it('selects a journey for the map with its card, marked as pressed, and unselects it on a second press', async () => {
    const wrapper = await render({
      journeys: journeysPage([itinerary(), itinerary({ id: 'it-2' })]),
      selectedId: 'it-2',
    });

    const cards = rows(wrapper).map((row) => row.get('.journey-card-select'));
    expect(cards.map((entry) => entry.element.tagName)).toEqual(['BUTTON', 'BUTTON']);
    expect(cards.map((entry) => entry.attributes('aria-pressed'))).toEqual(['false', 'true']);

    await cards[0].trigger('click');
    await cards[1].trigger('click');

    expect(wrapper.emitted('select')).toEqual([['it-1'], [null]]);
  });

  it('asks for the earlier and the later page', async () => {
    const wrapper = await render({ journeys: journeysPage([itinerary()]) });

    await button(wrapper, 'Earlier')[0].trigger('click');
    await button(wrapper, 'Later')[0].trigger('click');

    expect(wrapper.emitted('earlier')).toHaveLength(1);
    expect(wrapper.emitted('later')).toHaveLength(1);
  });

  it('disables the pages there are no cursors for', async () => {
    const wrapper = await render({
      journeys: journeysPage([itinerary()], { earlier_cursor: null, later_cursor: null }),
    });

    expect(button(wrapper, 'Earlier')[0].attributes('disabled')).toBeDefined();
    expect(button(wrapper, 'Later')[0].attributes('disabled')).toBeDefined();
  });

  it('moves the focus to the first journey on request', async () => {
    const wrapper = await render({ journeys: journeysPage([itinerary(), itinerary({ id: 'it-2' })]) });

    await (wrapper.vm as unknown as { focusFirst: () => Promise<void> }).focusFirst();

    expect(document.activeElement).toBe(rows(wrapper)[0].get('.journey-card-select').element);
  });

  it('says so when no journey is found', async () => {
    const wrapper = await render({ journeys: journeysPage([]) });

    expect(wrapper.text()).toContain('No journeys found.');
    expect(wrapper.find('[role="table"]').exists()).toBe(false);
  });

  it('says journeys are being found until they arrive', async () => {
    const wrapper = await render({ journeys: null });

    expect(wrapper.text()).toContain('Finding journeys…');
  });

  it('warns when journeys are not available', async () => {
    const wrapper = await render({ journeys: null, error: true });

    expect(wrapper.get('.v-alert[role="alert"]').text()).toContain(
      'Journeys are not available right now. Please try again later.',
    );
  });

  it('names the operator of each ride and tags a favourite one', async () => {
    window.localStorage.setItem('hop.favouriteOperators', '["1123"]');
    const wrapper = await render({ journeys: journeysPage([itinerary()]), selectedId: 'it-1' });

    const [train, walk, bus] = wrapper.findAll('.journey-leg');
    expect(train.get('.journey-leg-operator').text()).toBe('SŽ - Potniški promet, d.o.o.');
    expect(walk.find('.journey-leg-operator').exists()).toBe(false);
    expect(bus.get('.journey-leg-operator').text()).toBe('Arriva d.o.o. Favourite');
    expect(bus.get('.favourite-tag').text()).toBe('Favourite');
  });

  it('opens the details of each itinerary', async () => {
    const wrapper = await render({ journeys: journeysPage([itinerary(), itinerary({ id: 'it-2' })]) });

    const buttons = rows(wrapper).map((row) => row.get('button[aria-label="Details"]'));
    expect(buttons[1].attributes('aria-describedby')).toBe(
      rows(wrapper)[1].get('.journey-card-select').attributes('id'),
    );

    await buttons[1].trigger('click');

    expect(wrapper.emitted('details')).toEqual([['it-2']]);
  });

  it('highlights the journeys a refresh adds or changes, and nothing on another page', async () => {
    const wrapper = await render({ journeys: journeysPage([itinerary(), itinerary({ id: 'it-2' })]) });

    await wrapper.setProps({
      journeys: journeysPage([itinerary(), itinerary({ id: 'it-2', transfers: 2 }), itinerary({ id: 'it-3' })]),
    });

    const card = (id: string) => wrapper.get(`.journey-card[data-pk="${id}"]`).classes();
    // The grid renders an added record once its windowing throttle (100 ms) has passed.
    await vi.waitFor(() => ['it-1', 'it-2', 'it-3'].forEach(card));
    expect(card('it-1')).not.toContain('state-updated');
    expect(card('it-1')).not.toContain('state-adding');
    expect(card('it-2')).toContain('state-updated');
    expect(card('it-3')).toContain('state-adding');

    await wrapper.setProps({ journeys: journeysPage([itinerary({ id: 'it-4' })]) });

    expect(card('it-4')).not.toContain('state-adding');
  });

  it('marks the row of the journey shown on the map', async () => {
    const wrapper = await render({
      journeys: journeysPage([itinerary(), itinerary({ id: 'it-2' })]),
      selectedId: 'it-2',
    });

    expect(wrapper.get('.journey-card[data-pk="it-1"]').classes()).not.toContain('journey-card--selected');
    expect(wrapper.get('.journey-card[data-pk="it-2"]').classes()).toContain('journey-card--selected');
  });

  it('saves the first and the last stop of the selected journey as a route', async () => {
    const wrapper = await render({
      journeys: journeysPage([itinerary(), itinerary({ id: 'it-2' })]),
      selectedId: 'it-1',
    });

    expect(
      rows(wrapper)[1]
        .findAll('button')
        .some((entry) => entry.text() === 'Save route'),
    ).toBe(false);
    const save = rows(wrapper)[0]
      .findAll('button')
      .find((entry) => entry.text() === 'Save route')!;
    expect(save.attributes('aria-describedby')).toBe(rows(wrapper)[0].get('.journey-card-select').attributes('id'));
    await save.trigger('click');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const stored = JSON.parse(window.localStorage.getItem('hop.routes')!);
    expect(stored.routes).toHaveLength(1);
    expect(stored.routes[0]).toMatchObject({
      name: 'Ljubljana – Koper',
      from: { id: 'id:Ljubljana', modes: [] },
      to: { id: 'id:Koper', modes: [] },
    });
    expect(rows(wrapper)[0].get('[role="status"]').text()).toBe('Route saved: Ljubljana – Koper.');
  });
});

describe('JourneyList filter and order', () => {
  /** it-1: train, walk and bus, one transfer, 90 min; it-2: a direct train, 70 min, leaving later. */
  const page = () =>
    journeysPage([
      itinerary(),
      itinerary({
        id: 'it-2',
        scheduled_departure: '2026-11-27T09:30:00Z',
        scheduled_arrival: '2026-11-27T10:40:00Z',
        duration_minutes: 70,
        transfers: 0,
        legs: [
          leg({ from: legStop('Ljubljana', '2026-11-27T09:30:00Z'), to: legStop('Koper', '2026-11-27T10:40:00Z') }),
        ],
      }),
    ]);

  async function renderFiltered(journeys: Journeys = page()) {
    const mounted = await mountApp(JourneyList, {
      props: { selectedId: null, journeys },
      models: { maxTransfers: undefined },
    });
    return mounted.wrapper;
  }

  type Wrapper = Awaited<ReturnType<typeof renderFiltered>>;

  const shownIds = (wrapper: Wrapper) => wrapper.findAll('.journey-card').map((card) => card.attributes('data-pk'));

  async function applyFilter(wrapper: Wrapper, text: string) {
    const input = wrapper.get('.df-filter-input input');
    await input.setValue(text);
    await input.trigger('keydown', { key: 'Enter' });
    await flushPromises();
  }

  it('has a filter field and an order above the list, recommended first', async () => {
    const wrapper = await renderFiltered();

    const controls = wrapper.get('.journey-list-controls');
    expect(controls.get('.df-filter-input label').text()).toBe('Filter journeys');
    expect(controls.get('.journey-sort').text()).toContain('Recommended');
    // 70 minutes without transfers before 90 minutes and a transfer (100).
    expect(shownIds(wrapper)).toEqual(['it-2', 'it-1']);
    expect(wrapper.get('.journey-shown').text()).toBe('');
  });

  it('shows the journeys of the page the applied filter selects and announces how many', async () => {
    const wrapper = await renderFiltered();

    await applyFilter(wrapper, 'bus:>0');

    await vi.waitFor(() => expect(shownIds(wrapper)).toEqual(['it-1']));
    const status = wrapper.get('.journey-shown');
    expect(status.attributes('role')).toBe('status');
    expect(status.attributes('aria-live')).toBe('polite');
    expect(status.text()).toBe('1 of 2 journeys shown');
    const input = wrapper.get('.df-filter-input input');
    const description = document.getElementById(input.attributes('aria-describedby')!.split(' ')[0]);
    expect(description?.textContent).toBe('Bus > 0 min');
  });

  it('says so when the filter hides every journey, and keeps Earlier and Later', async () => {
    const wrapper = await renderFiltered();

    await applyFilter(wrapper, 'operator:nomago');

    await vi.waitFor(() => expect(wrapper.find('.journey-none-match').exists()).toBe(true));
    expect(wrapper.get('.journey-none-match').text()).toBe(
      'No journey on this page matches the filter. Earlier and Later load other journeys.',
    );
    expect(button(wrapper, 'Earlier')).toHaveLength(1);
    expect(button(wrapper, 'Later')).toHaveLength(1);
    expect(wrapper.get('.journey-shown').text()).toBe('0 of 2 journeys shown');
  });

  it('gives the transfer limit of the filter for the journeys query', async () => {
    const wrapper = await renderFiltered();

    await applyFilter(wrapper, 'transfers:<=1 walk:<30min');
    await vi.waitFor(() => expect(wrapper.props('maxTransfers' as never)).toBe(1));

    await applyFilter(wrapper, 'walk:<30min');
    await vi.waitFor(() => expect(wrapper.props('maxTransfers' as never)).toBeUndefined());
  });

  it('counts a relative time from the moment the filter is applied, also when Enter applies it again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-27T09:00:00Z'));
      const wrapper = await renderFiltered();

      // Arrivals 10:35 and 10:40 UTC; before 10:38 only it-1, before 10:43 both.
      vi.setSystemTime(new Date('2026-11-27T09:00:00Z'));
      await applyFilter(wrapper, 'arrival:<+98min');
      await vi.waitFor(() => expect(shownIds(wrapper)).toEqual(['it-1']));

      vi.setSystemTime(new Date('2026-11-27T09:05:00Z'));
      await wrapper.setProps({ journeys: page() });
      expect(shownIds(wrapper)).toEqual(['it-1']);

      await applyFilter(wrapper, 'arrival:<+98min');
      await vi.waitFor(() => expect(shownIds(wrapper)).toEqual(['it-2', 'it-1']));
    } finally {
      vi.useRealTimers();
    }
  });

  it('orders by the choice kept on the device', async () => {
    window.localStorage.setItem('hop.journeySort', 'departure');
    const wrapper = await renderFiltered();
    expect(shownIds(wrapper)).toEqual(['it-1', 'it-2']);

    wrapper.findComponent({ name: 'DfSelect' }).vm.$emit('update:modelValue', 'transfers');
    await vi.waitFor(() => expect(shownIds(wrapper)).toEqual(['it-2', 'it-1']));
    expect(window.localStorage.getItem('hop.journeySort')).toBe('transfers');
  });
});
