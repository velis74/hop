import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';

import type { Departure, RideStatus, TripStop } from '../api/hop-api';
import { flushPromises, HttpResponse, mockApi, mountApp, type RecordedRequest, TEXT_INPUT } from '../test-utils';

import MissedIt from './missed-it.vue';

const ZONE = 'Europe/Ljubljana';
const NOW = new Date('2026-11-29T12:00:00+01:00');
const LJUBLJANA = { id: 'si:1', name: 'Ljubljana', time_zone: ZONE };
const KRANJ = { id: 'si:2', name: 'Kranj', time_zone: ZONE };

function departure(overrides: Partial<Departure> = {}): Departure {
  return {
    trip_id: 'trip-1',
    stop_id: 'si:1',
    stop_name: 'Ljubljana',
    time_zone: ZONE,
    mode: 'rail',
    line: 'LPV 2418',
    headsign: 'Jesenice',
    operator: null,
    scheduled_departure: '2026-11-29T12:10:00+01:00',
    expected_departure: '2026-11-29T12:10:00+01:00',
    delay_minutes: 0,
    delay_source: 'official',
    platform: '3',
    next_stops: [],
    cancelled: false,
    ...overrides,
  };
}

function tripStop(overrides: Partial<TripStop> = {}): TripStop {
  return {
    id: 'si:1',
    name: 'Ljubljana',
    lat: 46,
    lon: 14.5,
    scheduled_arrival: null,
    expected_arrival: null,
    scheduled_departure: '2026-11-29T12:10:00+01:00',
    expected_departure: '2026-11-29T12:10:00+01:00',
    time_zone: ZONE,
    delay_minutes: 0,
    delay_source: 'official',
    platform: '3',
    cancelled: false,
    passed: false,
    ...overrides,
  };
}

function rideStatus(boarding: Partial<TripStop> = {}, overrides: Partial<RideStatus> = {}): RideStatus {
  return {
    trip_id: 'trip-1',
    state: 'upcoming',
    cancelled: false,
    real_time: true,
    ticket_url: null,
    boarding: tripStop(boarding),
    exit: tripStop({ id: 'si:9', name: 'Jesenice', scheduled_departure: null, expected_departure: null }),
    ...overrides,
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await wait(5);
    await flushPromises();
  }
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

/** The open dialog. */
function dialog(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(
    '.v-overlay--active[role="dialog"], .v-overlay--active [role="dialog"]',
  );
}

function dialogButton(text: string): HTMLButtonElement {
  const found = [...(dialog()?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.trim() === text);
  if (!found) throw new Error(`no dialog button "${text}"`);
  return found;
}

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find((candidate) => candidate.text() === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found;
}

async function openDialog(wrapper: VueWrapper): Promise<void> {
  await button(wrapper, 'Did I miss it?').trigger('click');
  await settle();
}

async function search(wrapper: VueWrapper, text: string): Promise<void> {
  await openDialog(wrapper);
  const input = dialog()?.querySelector<HTMLInputElement>(TEXT_INPUT);
  if (!input) throw new Error('no field in the dialog');
  input.value = text;
  input.dispatchEvent(new Event('input'));
  await settle();
  dialogButton('Search').click();
  await settle();
}

function panel(wrapper: VueWrapper) {
  return wrapper.find('section.missed-panel');
}

function liveText(wrapper: VueWrapper): string {
  return panel(wrapper).find('[role="status"]').text();
}

async function render(props: Record<string, unknown> = {}) {
  const { wrapper } = await mountApp(MissedIt, { props: { stops: [LJUBLJANA], ...props } });
  await settle();
  return wrapper;
}

describe('MissedIt', () => {
  let statuses: RecordedRequest[];
  let status: RideStatus;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(NOW);
    status = rideStatus();
    statuses = mockApi('get', '/trips/:id/status', () => HttpResponse.json(status as never));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens the dialog "Did I miss it?" with one field and focuses it', async () => {
    const wrapper = await render();
    await openDialog(wrapper);

    const element = dialog();
    expect(element).not.toBeNull();
    const title = document.getElementById(element?.getAttribute('aria-labelledby') ?? '');
    expect(title?.textContent?.trim()).toBe('Did I miss it?');
    const label = element?.querySelector('label');
    expect(label?.textContent).toContain('Train, line or time');
    expect(dialogButton('Search')).toBeTruthy();
    expect(dialogButton('Cancel')).toBeTruthy();
    expect(document.activeElement).toBe(element?.querySelector(TEXT_INPUT));
  });

  it('requires the field and sends no search without it', async () => {
    const searches = mockApi('get', '/departures', []);
    const wrapper = await render();
    await search(wrapper, '   ');

    expect(dialog()?.textContent).toContain('This field is required.');
    expect(searches).toHaveLength(0);
    expect(panel(wrapper).exists()).toBe(false);
  });

  it('searches a line from 2 hours before now for 4 hours, cancelled departures included', async () => {
    const searches = mockApi('get', '/departures', [departure()]);
    const wrapper = await render();
    await search(wrapper, ' LPV 2418 ');

    expect(dialog()).toBeNull();
    const params = searches[0].url.searchParams;
    expect(params.getAll('stop_id')).toEqual(['si:1']);
    expect(params.get('start')).toBe('2026-11-29T10:00:00+01:00');
    expect(params.get('window_minutes')).toBe('240');
    expect(params.get('include_cancelled')).toBe('true');
    expect(params.get('line')).toBe('LPV 2418');
  });

  it('answers in a region with its heading focused, and asks for the status of the ride', async () => {
    mockApi('get', '/departures', [departure()]);
    const wrapper = await render();
    await search(wrapper, 'LPV 2418');

    const region = panel(wrapper);
    const heading = region.get('h3');
    expect(region.attributes('aria-labelledby')).toBe(heading.attributes('id'));
    expect(heading.text()).toBe('Did I miss it?');
    expect(document.activeElement).toBe(heading.element);
    expect(region.text()).toContain('Departs in 10 min');
    expect(region.text()).toContain('Train LPV 2418 to Jesenice');
    expect(region.text()).toContain('From Ljubljana');
    expect(region.text()).toContain('Platform 3');
    expect(statuses).toHaveLength(1);
    expect(statuses[0].url.pathname).toBe('/api/v1/trips/trip-1/status');
    expect(statuses[0].url.searchParams.get('from_stop_id')).toBe('si:1');
    expect(statuses[0].url.searchParams.get('at')).toBe('2026-11-29T12:10:00+01:00');
  });

  it('gives the heading level 4 in a route card', async () => {
    mockApi('get', '/departures', []);
    const wrapper = await render({ headingLevel: 4 });
    await search(wrapper, 'ZZZ 99999');

    expect(panel(wrapper).find('h4').text()).toBe('Did I miss it?');
    expect(panel(wrapper).find('h3').exists()).toBe(false);
  });

  const TIMETABLE_ONLY = {
    delay_minutes: null,
    expected_departure: null,
    scheduled_departure: '2026-11-29T11:50:00+01:00',
  };
  it.each([
    [{ delay_minutes: 3, expected_departure: '2026-11-29T12:13:00+01:00' }, {}, 'Departs in 13 min (3 min late)', {}],
    [{ delay_minutes: -1, expected_departure: '2026-11-29T12:09:00+01:00' }, {}, 'Departs in 9 min (1 min early)', {}],
    [{ expected_departure: '2026-11-29T12:00:30+01:00' }, {}, 'Departs now', {}],
    [{ expected_departure: '2026-11-29T11:52:30+01:00' }, {}, 'Departed 7 min ago', {}],
    [
      TIMETABLE_ONLY,
      { state: 'arrived' as const, real_time: false },
      'Departed 10 min ago according to the timetable',
      TIMETABLE_ONLY,
    ],
    [{}, { state: 'cancelled' as const, cancelled: true }, 'Cancelled', {}],
  ])('says where the ride is from its status: %o %o', async (boarding, overrides, text, found) => {
    status = rideStatus(boarding, overrides);
    mockApi('get', '/departures', [departure(found)]);
    const wrapper = await render();
    await search(wrapper, 'LPV 2418');

    expect(panel(wrapper).get('.missed-panel__state').text()).toBe(text);
  });

  it('names the last stop of a ride that has arrived', async () => {
    status = rideStatus({ delay_minutes: null, expected_departure: null }, { state: 'arrived', real_time: false });
    mockApi('get', '/departures', [departure()]);
    const wrapper = await render();
    await search(wrapper, 'LPV 2418');

    expect(panel(wrapper).text()).toContain('The ride has reached its last stop, Jesenice.');
  });

  it('counts the minutes of a ride that has arrived from its last known expected departure', async () => {
    const late = { delay_minutes: 20, expected_departure: '2026-11-29T11:50:00+01:00' };
    const timetable = {
      delay_minutes: null,
      expected_departure: null,
      scheduled_departure: '2026-11-29T11:30:00+01:00',
    };
    status = rideStatus({ ...late, scheduled_departure: '2026-11-29T11:30:00+01:00' });
    mockApi('get', '/departures', [departure({ ...late, scheduled_departure: '2026-11-29T11:30:00+01:00' })]);
    const wrapper = await render();
    await search(wrapper, 'LPV 2418');
    expect(panel(wrapper).get('.missed-panel__state').text()).toBe('Departed 10 min ago');
    const announced = liveText(wrapper);

    status = rideStatus(timetable, { state: 'arrived', real_time: false });
    await advance(30_000);
    expect(panel(wrapper).get('.missed-panel__state').text()).toBe('Departed 10 min ago');
    expect(liveText(wrapper)).toBe(announced);
  });

  it('counts the minutes of a ride that has arrived from the expected departure of the search', async () => {
    status = rideStatus(
      { delay_minutes: null, expected_departure: null, scheduled_departure: '2026-11-29T11:30:00+01:00' },
      { state: 'arrived', real_time: false },
    );
    mockApi('get', '/departures', [
      departure({
        delay_minutes: 20,
        expected_departure: '2026-11-29T11:50:00+01:00',
        scheduled_departure: '2026-11-29T11:30:00+01:00',
      }),
    ]);
    const wrapper = await render();
    await search(wrapper, 'LPV 2418');

    expect(panel(wrapper).get('.missed-panel__state').text()).toBe('Departed 10 min ago');
  });

  it('clears the live region for a new search, so that the same answer is announced again', async () => {
    let release: () => void = () => {};
    mockApi('get', '/departures', []);
    const wrapper = await render();
    await search(wrapper, 'ZZZ 99999');
    const announced = liveText(wrapper);
    expect(announced).toContain('No departure of ZZZ 99999');

    mockApi('get', '/departures', async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return HttpResponse.json([]);
    });
    await search(wrapper, 'ZZZ 99999');
    expect(panel(wrapper).text()).toContain('Searching the departures');
    expect(liveText(wrapper)).toBe('');

    release();
    await settle();
    expect(liveText(wrapper)).toBe(announced);
  });

  it('describes the button with the stops it searches', async () => {
    mockApi('get', '/departures', []);
    const wrapper = await render({ stops: [LJUBLJANA, KRANJ] });

    const opener = button(wrapper, 'Did I miss it?');
    const described = wrapper.find(`[id="${opener.attributes('aria-describedby')}"]`);
    expect(described.text()).toBe('Departures from Ljubljana, Kranj');
  });

  it('names the line, the stops and the search window when nothing matches', async () => {
    mockApi('get', '/departures', []);
    const wrapper = await render({ stops: [LJUBLJANA, { id: 'si:3', name: 'Ljubljana AP', time_zone: ZONE }] });
    await search(wrapper, 'ZZZ 99999');

    expect(panel(wrapper).text()).toContain(
      'No departure of ZZZ 99999 from Ljubljana, Ljubljana AP between 10:00 and 14:00',
    );
    expect(liveText(wrapper)).toBe(
      'Did I miss it? No departure of ZZZ 99999 from Ljubljana, Ljubljana AP between 10:00 and 14:00',
    );
  });

  it('answers a time for the departure at that minute, without a line filter', async () => {
    const searches = mockApi('get', '/departures', [
      departure({ trip_id: 'early', line: 'RG 210', scheduled_departure: '2026-11-29T11:40:00+01:00' }),
      departure(),
    ]);
    const wrapper = await render();
    await search(wrapper, '12.10');

    expect(searches[0].url.searchParams.has('line')).toBe(false);
    expect(panel(wrapper).text()).toContain('Train LPV 2418 to Jesenice');
  });

  it('offers several departures at that minute as buttons and answers for the one chosen', async () => {
    mockApi('get', '/departures', [
      departure(),
      departure({ trip_id: 'bus', mode: 'bus', line: '6', headsign: 'Črnuče', stop_id: 'si:1' }),
    ]);
    const wrapper = await render();
    await search(wrapper, '12:10');

    const choices = panel(wrapper).findAll('li button');
    expect(choices.map((choice) => choice.text())).toEqual([
      'Train LPV 2418 to Jesenice, 12:10',
      'Bus 6 to Črnuče, 12:10',
    ]);
    expect(panel(wrapper).text()).toContain('Several departures match. Choose one:');
    await choices[1].trigger('click');
    await settle();

    expect(panel(wrapper).findAll('li button')).toHaveLength(0);
    expect(panel(wrapper).text()).toContain('Bus 6 to Črnuče');
    expect(statuses.at(-1)?.url.pathname).toBe('/api/v1/trips/bus/status');
    expect(document.activeElement).toBe(panel(wrapper).get('h3').element);
  });

  it('offers the departures within 15 minutes of a time without one, or answers at once for one', async () => {
    mockApi('get', '/departures', [
      departure({ trip_id: 'a', scheduled_departure: '2026-11-29T12:10:00+01:00' }),
      departure({ trip_id: 'b', line: 'RG 210', scheduled_departure: '2026-11-29T12:30:00+01:00' }),
      departure({ trip_id: 'c', line: 'IC 502', scheduled_departure: '2026-11-29T13:30:00+01:00' }),
    ]);
    const wrapper = await render();
    await search(wrapper, '12:20');
    expect(panel(wrapper).text()).toContain('No departure at 12:20. The closest departures:');
    expect(panel(wrapper).findAll('li button')).toHaveLength(2);

    await search(wrapper, '13:40');
    expect(panel(wrapper).findAll('li button')).toHaveLength(0);
    expect(panel(wrapper).text()).toContain('Train IC 502 to Jesenice');
  });

  it('has no departure at a time far from every departure or outside the window', async () => {
    mockApi('get', '/departures', [departure()]);
    const wrapper = await render();
    await search(wrapper, '9:05');
    expect(panel(wrapper).text()).toContain('No departure at 09:05 from Ljubljana between 10:00 and 14:00');

    await search(wrapper, '13:30');
    expect(panel(wrapper).text()).toContain('No departure at 13:30 from Ljubljana between 10:00 and 14:00');
  });

  it('says so when the departures are not available', async () => {
    mockApi('get', '/departures', { detail: 'down' }, { status: 502 });
    const wrapper = await render();
    await search(wrapper, 'LPV 2418');

    expect(panel(wrapper).text()).toContain('Departures are not available right now.');
  });

  it('sets the live region once and replaces it only when the delay changes', async () => {
    status = rideStatus({ delay_minutes: 0, expected_departure: '2026-11-29T12:10:00+01:00' });
    mockApi('get', '/departures', [departure({ scheduled_departure: '2026-11-29T12:10:00+01:00' })]);
    const wrapper = await render();
    await search(wrapper, 'LPV 2418');

    const announced = liveText(wrapper);
    expect(announced).toBe('Did I miss it? Train LPV 2418 to Jesenice, from Ljubljana: Departs in 10 min.');
    const shown = panel(wrapper).get('.missed-panel__state').text();

    await advance(60_000);
    expect(panel(wrapper).get('.missed-panel__state').text()).not.toBe(shown);
    expect(liveText(wrapper)).toBe(announced);

    status = rideStatus({ delay_minutes: 5, expected_departure: '2026-11-29T12:15:00+01:00' });
    await advance(30_000);
    expect(liveText(wrapper)).toBe(
      'Did I miss it? Train LPV 2418 to Jesenice, from Ljubljana: Departs in 13 min (5 min late).',
    );
  });

  it('refreshes the ride every 30 seconds while the page is visible', async () => {
    mockApi('get', '/departures', [departure()]);
    const wrapper = await render();
    await search(wrapper, 'LPV 2418');
    expect(statuses).toHaveLength(1);

    await advance(29_000);
    expect(statuses).toHaveLength(1);
    await advance(1_500);
    expect(statuses).toHaveLength(2);

    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await advance(61_000);
    expect(statuses).toHaveLength(2);
    hidden.mockReturnValue(false);
    await advance(600);
    expect(statuses).toHaveLength(3);
    expect(wrapper.exists()).toBe(true);
  });

  it('opens the ride details from "Details"', async () => {
    mockApi('get', '/departures', [departure()]);
    const { wrapper, router } = await mountApp(MissedIt, {
      props: { stops: [LJUBLJANA] },
      routes: [
        { path: '/departures', name: 'departures', component: { render: () => null } },
        { path: '/departures/ride/:tripId', name: 'ride', component: { render: () => null } },
      ],
      route: '/departures',
    });
    await search(wrapper, 'LPV 2418');
    await button(wrapper, 'Details').trigger('click');
    await settle();

    expect(router.currentRoute.value.name).toBe('ride');
    expect(router.currentRoute.value.params.tripId).toBe('trip-1');
    expect(router.currentRoute.value.query).toEqual({ from: 'si:1', at: '2026-11-29T12:10:00+01:00' });
  });

  it('"Close" removes the panel and returns focus to the button', async () => {
    mockApi('get', '/departures', []);
    const wrapper = await render();
    await search(wrapper, 'ZZZ 99999');
    await button(wrapper, 'Close').trigger('click');
    await settle();

    expect(panel(wrapper).exists()).toBe(false);
    expect(document.activeElement).toBe(button(wrapper, 'Did I miss it?').element);
  });

  it.each(['Cancel', 'Escape'])('%s closes the dialog without an answer and returns focus', async (how) => {
    const searches = mockApi('get', '/departures', []);
    const wrapper = await render();
    await openDialog(wrapper);
    if (how === 'Cancel') dialogButton('Cancel').click();
    else
      dialog()
        ?.querySelector(TEXT_INPUT)
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    expect(dialog()).toBeNull();
    expect(panel(wrapper).exists()).toBe(false);
    expect(searches).toHaveLength(0);
    expect(document.activeElement).toBe(button(wrapper, 'Did I miss it?').element);
  });

  it('keeps one panel on the page: a search elsewhere closes the previous one', async () => {
    mockApi('get', '/departures', []);
    const Two = defineComponent({
      setup: () => () =>
        h('div', [
          h('div', { class: 'first' }, h(MissedIt, { stops: [LJUBLJANA] })),
          h('div', { class: 'second' }, h(MissedIt, { stops: [KRANJ], headingLevel: 4 })),
        ]),
    });
    const { wrapper } = await mountApp(Two);
    await settle();
    const first = wrapper.get('.first');
    const second = wrapper.get('.second');

    await first.get('button').trigger('click');
    await settle();
    const input = dialog()?.querySelector(TEXT_INPUT) as HTMLInputElement;
    input.value = 'ZZZ 99999';
    input.dispatchEvent(new Event('input'));
    await settle();
    dialogButton('Search').click();
    await settle();
    expect(first.find('section.missed-panel').exists()).toBe(true);

    await second.get('button').trigger('click');
    await settle();
    const other = dialog()?.querySelector(TEXT_INPUT) as HTMLInputElement;
    other.value = 'ZZZ 99999';
    other.dispatchEvent(new Event('input'));
    await settle();
    dialogButton('Search').click();
    await settle();

    expect(first.find('section.missed-panel').exists()).toBe(false);
    expect(second.find('section.missed-panel').text()).toContain('from Kranj');
  });
});

describe('MissedIt in journey mode', () => {
  let status: RideStatus;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(NOW);
    status = rideStatus();
    mockApi('get', '/trips/:id/status', () => HttpResponse.json(status as never));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const JOURNEY_RIDE = departure();

  async function renderRide(props: Record<string, unknown> = {}, slots: Record<string, unknown> = {}) {
    const { wrapper } = await mountApp(MissedIt, {
      props: { stops: [LJUBLJANA, KRANJ], ride: JOURNEY_RIDE, headingLevel: 4, ...props },
      slots,
    });
    await settle();
    return wrapper;
  }

  it('answers the current ride at once, without a dialog or a search', async () => {
    const searches = mockApi('get', '/departures', []);
    const wrapper = await renderRide();
    await button(wrapper, 'Did I miss it?').trigger('click');
    await settle();

    expect(dialog()).toBeNull();
    expect(searches).toHaveLength(0);
    const heading = panel(wrapper).get('h4');
    expect(heading.text()).toBe('Did I miss it?');
    expect(document.activeElement).toBe(heading.element);
    expect(panel(wrapper).text()).toContain('Train LPV 2418 to Jesenice');
    expect(panel(wrapper).text()).toContain('From Ljubljana');
    expect(panel(wrapper).text()).toContain('Departs in 10 min');
  });

  it('describes the button with the ride it answers', async () => {
    const wrapper = await renderRide();
    const describedBy = button(wrapper, 'Did I miss it?').attributes('aria-describedby') ?? '';
    expect(document.getElementById(describedBy)?.textContent?.trim()).toBe(
      'Train LPV 2418 to Jesenice, from Ljubljana',
    );
  });

  it('"Search another train" searches the stops ahead and Cancel returns focus to it', async () => {
    const wrapper = await renderRide();
    await button(wrapper, 'Did I miss it?').trigger('click');
    await settle();
    await button(wrapper, 'Search another train').trigger('click');
    await settle();

    expect(dialog()?.textContent).toContain('Ljubljana, Kranj');
    dialogButton('Cancel').click();
    await settle();
    expect(document.activeElement?.textContent?.trim()).toBe('Search another train');
  });

  it('offers "I missed it" under a "Departed" answer and "Undo" once marked', async () => {
    status = rideStatus({
      scheduled_departure: '2026-11-29T11:50:00+01:00',
      expected_departure: '2026-11-29T11:53:00+01:00',
      passed: true,
    });
    const marks: [Departure, boolean][] = [];
    let mark: 'available' | 'marked' = 'available';
    const wrapper = await renderRide({
      ride: departure({ scheduled_departure: '2026-11-29T11:50:00+01:00' }),
      missedMarkFor: () => mark,
      onMarkMissed: (answered: Departure, missed: boolean) => {
        marks.push([answered, missed]);
        mark = missed ? 'marked' : 'available';
      },
    });
    await button(wrapper, 'Did I miss it?').trigger('click');
    await settle();

    expect(panel(wrapper).text()).toContain('Departed 7 min ago');
    await button(wrapper, 'I missed it').trigger('click');
    await wrapper.setProps({ missedMarkFor: () => mark });
    await settle();

    expect(marks).toHaveLength(1);
    expect(marks[0][1]).toBe(true);
    expect(panel(wrapper).text()).toContain('Marked as missed.');
    expect(button(wrapper, 'Undo').exists()).toBe(true);
  });

  it('shows the slot "reachable" only under a "Departed" or "Cancelled" answer', async () => {
    const slots = { reachable: '<p class="reachable">Still reachable</p>' };
    const upcoming = await renderRide({}, slots);
    await button(upcoming, 'Did I miss it?').trigger('click');
    await settle();
    expect(upcoming.find('.reachable').exists()).toBe(false);

    status = rideStatus({}, { state: 'cancelled', cancelled: true });
    const cancelled = await renderRide({}, slots);
    await button(cancelled, 'Did I miss it?').trigger('click');
    await settle();
    expect(panel(cancelled).text()).toContain('Cancelled');
    expect(cancelled.find('.reachable').exists()).toBe(true);
  });

  it('keeps the panel while the stops ahead change', async () => {
    const wrapper = await renderRide();
    await button(wrapper, 'Did I miss it?').trigger('click');
    await settle();
    await wrapper.setProps({ stops: [KRANJ] });
    await settle();
    expect(panel(wrapper).exists()).toBe(true);
  });
});
