import { flushPromises, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Departure } from '../api/hop-api';
import i18n from '../i18n';
import { usePreferencesStore } from '../stores/preferences';
import { mountApp } from '../test-utils';

import DeparturesList from './departures-list.vue';

function departure(overrides: Partial<Departure> = {}): Departure {
  return {
    trip_id: 'trip-1',
    stop_id: 'si:1',
    stop_name: 'Ljubljana',
    mode: 'rail',
    line: 'IC 502',
    headsign: 'Koper',
    operator: null,
    scheduled_departure: '2026-11-27T10:05:00+01:00',
    expected_departure: null,
    time_zone: 'Europe/Ljubljana',
    delay_minutes: null,
    delay_source: null,
    platform: null,
    next_stops: [],
    cancelled: false,
    ...overrides,
  };
}

function time(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Ljubljana',
  }).format(new Date(iso));
}

async function render(departures: Departure[], showStop?: boolean) {
  const { wrapper } = await mountApp(DeparturesList, {
    props: { departures, label: 'Departures from Ljubljana', showStop },
  });
  return wrapper;
}

/** The record rows of the grid, without its header row. */
function items(wrapper: VueWrapper) {
  return wrapper.findAll('[role="row"].df-anchored');
}

describe('DeparturesList', () => {
  it('is a labelled table with one row per departure', async () => {
    const wrapper = await render([departure(), departure({ trip_id: 'trip-2', mode: 'bus', line: '6' })]);

    const table = wrapper.get('[role="table"]');
    expect(table.attributes('aria-label')).toBe('Departures from Ljubljana');
    expect(items(wrapper)).toHaveLength(2);
    expect(items(wrapper)[0].findAll('[role="cell"]').length).toBeGreaterThan(0);
  });

  it('shows mode, line, headsign and scheduled time', async () => {
    const wrapper = await render([departure()]);

    const text = items(wrapper)[0].text();
    expect(text).toContain('Train');
    expect(text).toContain('IC 502');
    expect(text).toContain('to Koper');
    expect(text).toContain(`Scheduled ${time('2026-11-27T10:05:00+01:00')}`);
    expect(text).not.toContain('Expected');
    expect(text).not.toContain('Platform');
    expect(text).not.toContain('Via');
  });

  it.each([
    ['bus', 'Bus'],
    ['tram', 'Tram'],
    ['other', 'Service'],
  ] as const)('names the %s mode', async (mode, name) => {
    const wrapper = await render([departure({ mode })]);

    expect(items(wrapper)[0].text()).toContain(name);
  });

  it('shows a delay with its source, the expected time and the platform', async () => {
    const wrapper = await render([
      departure({
        expected_departure: '2026-11-27T10:12:00+01:00',
        delay_minutes: 7,
        delay_source: 'official',
        platform: '3',
      }),
    ]);

    const text = items(wrapper)[0].text();
    expect(text).toContain(`Expected ${time('2026-11-27T10:12:00+01:00')}`);
    expect(text).toContain('+7 min (official)');
    expect(text).toContain('Platform 3');
    expect(wrapper.find('.text-error').text()).toContain('+7 min');
  });

  it('shows an early departure reported by riders', async () => {
    const wrapper = await render([
      departure({
        expected_departure: '2026-11-27T10:03:00+01:00',
        delay_minutes: -2,
        delay_source: 'riders',
      }),
    ]);

    const text = items(wrapper)[0].text();
    expect(text).toContain('2 min early (riders)');
    expect(wrapper.find('.text-error').exists()).toBe(false);
  });

  it('shows "on time" without an expected time when there is no delay', async () => {
    const wrapper = await render([
      departure({
        expected_departure: '2026-11-27T10:05:00+01:00',
        delay_minutes: 0,
        delay_source: 'estimate',
      }),
    ]);

    const text = items(wrapper)[0].text();
    expect(text).toContain('On time (estimate)');
    expect(text).not.toContain('Expected');
  });

  it('names an estimate as the source, and that the vehicle can make up minutes, for screen readers only', async () => {
    const wrapper = await render([departure({ delay_minutes: 3, delay_source: 'estimate' })]);

    const label = items(wrapper)[0].get('.d-sr-only');
    expect(label.text()).toBe('(estimate: the vehicle can make up a few minutes, and the delay can grow suddenly)');
    expect(label.element.previousSibling?.textContent).toBe('+3 min');
    expect(items(wrapper)[0].text()).toContain(
      '+3 min (estimate: the vehicle can make up a few minutes, and the delay can grow suddenly)',
    );
  });

  it("names a train's platform as a track and a bus's as a platform", async () => {
    const wrapper = await render([
      departure({ platform: '3' }),
      departure({ trip_id: 'trip-2', mode: 'bus', line: '6', platform: '12' }),
      departure({ trip_id: 'trip-3', mode: 'bus', line: '7' }),
    ]);
    i18n.global.locale.value = 'sl';
    await wrapper.vm.$nextTick();

    const texts = items(wrapper).map((item) => item.text());
    expect(texts[0]).toContain('Tir 3');
    expect(texts[1]).toContain('Peron 12');
    expect(texts[2]).not.toMatch(/Tir|Peron/u);
  });

  it('shows an official source', async () => {
    const wrapper = await render([departure({ delay_minutes: 3, delay_source: 'official' })]);

    expect(items(wrapper)[0].text()).toContain('+3 min (official)');
    expect(items(wrapper)[0].find('.d-sr-only').exists()).toBe(false);
  });

  it('shows a delay without a source', async () => {
    const wrapper = await render([departure({ delay_minutes: 4 })]);

    const text = items(wrapper)[0].text();
    expect(text).toContain('+4 min');
    expect(text).not.toContain('(');
  });

  it('lists at most four later stops', async () => {
    const wrapper = await render([
      departure({
        next_stops: ['Brezovica', 'Preserje', 'Borovnica', 'Logatec', 'Postojna'],
      }),
    ]);

    const text = items(wrapper)[0].text();
    expect(text).toContain('Via Brezovica, Preserje, Borovnica, Logatec');
    expect(text).not.toContain('Postojna');
  });

  it('names the stop of each departure when asked to', async () => {
    const wrapper = await render(
      [
        departure(),
        departure({
          stop_id: 'si:3',
          stop_name: 'Ljubljana AP',
          mode: 'bus',
          line: '6',
        }),
      ],
      true,
    );

    expect(items(wrapper).map((item) => item.get('.departure-stop').text())).toEqual([
      'From Ljubljana',
      'From Ljubljana AP',
    ]);
  });

  it('does not name the stop by default', async () => {
    const wrapper = await render([departure()]);

    expect(wrapper.find('.departure-stop').exists()).toBe(false);
  });

  it('lists the same trip at two stops as two departures', async () => {
    const wrapper = await render([departure(), departure({ stop_id: 'si:3', stop_name: 'Ljubljana AP' })], true);

    expect(items(wrapper)).toHaveLength(2);
  });

  it('follows the interface language', async () => {
    const wrapper = await render([departure({ delay_minutes: 3 })]);

    i18n.global.locale.value = 'sl';
    await wrapper.vm.$nextTick();

    const text = items(wrapper)[0].text();
    expect(text).toContain('Vlak');
    expect(text).not.toContain('Train');
  });

  it('names no operator and tags a departure of a favourite operator', async () => {
    window.localStorage.setItem('hop.favouriteOperators', '["1161"]');
    const wrapper = await render([
      departure({ operator: { id: '1161', name: 'SŽ - Potniški promet, d.o.o.', url: null } }),
      departure({ trip_id: 'trip-2', mode: 'bus', operator: { id: '1123', name: 'Arriva d.o.o.', url: null } }),
      departure({ trip_id: 'trip-3' }),
    ]);

    const [train, bus, other] = items(wrapper);
    expect(wrapper.text()).not.toContain('SŽ - Potniški promet');
    expect(wrapper.text()).not.toContain('Arriva');
    expect(train.get('.favourite-tag').text()).toBe('Favourite operator');
    expect(train.get('.favourite-tag .v-icon').attributes('aria-hidden')).toBe('true');
    expect(bus.find('.favourite-tag').exists()).toBe(false);
    expect(other.find('.favourite-tag').exists()).toBe(false);
    expect(wrapper.find('.favourite-operator-button').exists()).toBe(false);
  });

  it('names the tag in the description of the details link', async () => {
    window.localStorage.setItem('hop.favouriteOperators', '["1123"]');
    const wrapper = await render([departure({ operator: { id: '1123', name: 'Arriva d.o.o.', url: null } })]);

    const link = items(wrapper)[0].get('a.departure-link');
    expect(wrapper.get(`#${link.attributes('aria-describedby')}`).text()).toContain('Favourite operator');
  });

  it('tags the departures of an operator once it becomes a favourite', async () => {
    const arriva = { id: '1123', name: 'Arriva d.o.o.', url: null };
    const wrapper = await render([departure({ operator: arriva }), departure({ trip_id: 'trip-2', operator: arriva })]);
    expect(wrapper.find('.favourite-tag').exists()).toBe(false);

    usePreferencesStore().setFavouriteOperator('1123', true, 'Arriva d.o.o.');
    await flushPromises();

    expect(items(wrapper).map((item) => item.find('.favourite-tag').exists())).toEqual([true, true]);
  });

  it('names the favourite tag in the interface language', async () => {
    window.localStorage.setItem('hop.favouriteOperators', '["1123"]');
    const wrapper = await render([departure({ operator: { id: '1123', name: 'Arriva d.o.o.', url: null } })]);

    i18n.global.locale.value = 'sl';
    await wrapper.vm.$nextTick();

    expect(items(wrapper)[0].get('.favourite-tag').text()).toBe('Priljubljen prevoznik');
  });

  it('links each departure to the details of its ride, boarding at its stop at the time of the departure', async () => {
    const wrapper = await render([departure({ trip_id: '20261127_14:42_ijpp/1', stop_id: 'si:3' })]);

    const link = items(wrapper)[0].get('a.departure-link');
    expect(link.text()).toBe('Details');
    const main = wrapper.get(`#${link.attributes('aria-describedby')}`);
    expect(main.text()).toContain('IC 502');
    const href = new URL(link.attributes('href')!, 'http://localhost');
    expect(href.pathname).toBe('/departures/ride/20261127_14:42_ijpp%2F1');
    expect(Object.fromEntries(href.searchParams)).toEqual({
      from: 'si:3',
      at: departure().scheduled_departure,
    });
  });
  it('shows a trip that leaves the stop twice as two rows, each described by its own departure', async () => {
    const wrapper = await render([
      departure({ trip_id: 'loop', line: '6' }),
      departure({ trip_id: 'loop', line: '6', scheduled_departure: '2026-11-27T10:35:00+01:00' }),
    ]);

    const rows = items(wrapper);
    expect(rows).toHaveLength(2);
    const ids = rows.map((row) => row.get('a.departure-link').attributes('aria-describedby'));
    expect(new Set(ids).size).toBe(2);
    expect(rows.map((row, index) => row.find(`[id="${ids[index]}"]`).exists())).toEqual([true, true]);
    expect(rows.map((row) => row.text())).toEqual([
      expect.stringContaining(time('2026-11-27T10:05:00+01:00')),
      expect.stringContaining(time('2026-11-27T10:35:00+01:00')),
    ]);
  });

  it('names its columns in the interface language', async () => {
    const wrapper = await render([departure()], true);

    const headers = () => wrapper.findAll('.df-grid.card.header [role="columnheader"]').map((header) => header.text());
    expect(headers()).toEqual(['Time', 'Line', 'Delay', 'Platform', 'Stop', 'Details']);

    i18n.global.locale.value = 'sl';
    await wrapper.vm.$nextTick();

    expect(headers()).toContain('Zamuda');
  });

  it.each([
    ['trains', [departure({ platform: '3' }), departure({ trip_id: 'trip-2', mode: 'bus', line: '6' })], 'Tir'],
    ['buses', [departure({ mode: 'bus', line: '6', platform: '12' })], 'Peron'],
    [
      'trains and buses',
      [departure({ platform: '3' }), departure({ trip_id: 'trip-2', mode: 'bus', line: '6', platform: '12' })],
      'Peron/tir',
    ],
    ['trains without platforms', [departure()], 'Tir'],
  ] as const)('heads the platform column by the modes of the platforms listed: %s', async (_name, list, header) => {
    const wrapper = await render([...list]);
    i18n.global.locale.value = 'sl';
    await wrapper.vm.$nextTick();

    const headers = wrapper.findAll('.df-grid.card.header [role="columnheader"]').map((cell) => cell.text());
    expect(headers[3]).toBe(header);
  });

  it('renders no table without departures', async () => {
    const wrapper = await render([]);

    expect(wrapper.find('[role="table"]').exists()).toBe(false);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('marks new departures as added and changed ones as updated on refresh', async () => {
    const wrapper = await render([departure(), departure({ trip_id: 'trip-2', line: '6' })]);
    const card = (key: string) => wrapper.get(`.df-grid.card[data-pk="${key}:2026-11-27T10:05:00+01:00"]`);
    expect(card('si:1:trip-1').classes()).not.toContain('state-adding');
    vi.useFakeTimers();

    await wrapper.setProps({
      departures: [
        departure({ delay_minutes: 5 }),
        departure({ trip_id: 'trip-2', line: '6' }),
        departure({ trip_id: 'trip-3', line: '11' }),
      ],
    });
    // The grid renders an added record once its windowing throttle (100 ms) has passed.
    await vi.waitFor(() => card('si:1:trip-3'));

    expect(card('si:1:trip-3').classes()).toContain('state-adding');
    expect(card('si:1:trip-1').classes()).toContain('state-updated');
    expect(card('si:1:trip-2').classes()).not.toContain('state-updated');
    expect(card('si:1:trip-2').classes()).not.toContain('state-adding');

    vi.advanceTimersByTime(1500);
    await wrapper.vm.$nextTick();
    expect(card('si:1:trip-1').classes()).not.toContain('state-updated');

    await wrapper.setProps({
      departures: [
        departure({ delay_minutes: 5, platform: '2' }),
        departure({ trip_id: 'trip-2', line: '6' }),
        departure({ trip_id: 'trip-3', line: '11' }),
      ],
    });

    expect(card('si:1:trip-1').classes()).toContain('state-updated');
  });
});
