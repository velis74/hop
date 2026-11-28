import type { DOMWrapper } from '@vue/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Stop } from '../api/hopwatch-api';
import { flushPromises, mountApp } from '../test-utils';

import JourneyForm, { type TimeMode } from './journey-form.vue';

const LJUBLJANA: Stop = { id: 'si:1', name: 'Ljubljana', lat: 46.0569, lon: 14.5058, modes: [] };
const KOPER: Stop = { id: 'si:2', name: 'Koper', lat: 45.548, lon: 13.7302, modes: [], time_zone: 'Europe/Ljubljana' };
const BELGRADE: Stop = { id: 'rs:1', name: 'Beograd', lat: 44.81, lon: 20.46, modes: [], time_zone: 'Europe/Belgrade' };
const LONDON: Stop = { id: 'gb:1', name: 'London', lat: 51.53, lon: -0.12, modes: [], time_zone: 'Europe/London' };
const HELSINKI: Stop = {
  id: 'fi:1',
  name: 'Helsinki',
  lat: 60.17,
  lon: 24.94,
  modes: [],
  time_zone: 'Europe/Helsinki',
};
const KOLKATA: Stop = { id: 'in:1', name: 'Kolkata', lat: 22.58, lon: 88.34, modes: [], time_zone: 'Asia/Kolkata' };

type Model = { from: Stop | null; to: Stop | null; timeMode: TimeMode; time: string };

async function render(initial: Partial<Model> = {}) {
  const model: Model = { from: LJUBLJANA, to: null, timeMode: 'now', time: '', ...initial };
  const { wrapper } = await mountApp(JourneyForm, {
    models: model,
  });
  return wrapper;
}

function labelled(wrapper: Pick<DOMWrapper<Element>, 'findAll' | 'get'>, text: string) {
  // Vuetify renders the field's label twice; only the one shown for the field's current state names the input.
  const label = wrapper.findAll('label[for]').find((candidate) => candidate.text() === text);
  if (!label) throw new Error(`No label ${text}`);
  return wrapper.get(`#${label.attributes('for')}`);
}

/** The time part of the time field. */
function timeInput(wrapper: Awaited<ReturnType<typeof render>>) {
  return wrapper.get('.journey-form-time .df-datetime-time input');
}

function radio(value: string): HTMLInputElement {
  return document.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!;
}

/** The message row under the time field. */
function timeHint(wrapper: Awaited<ReturnType<typeof render>>): string {
  return wrapper.get('.journey-form-time .v-messages').text();
}

async function selectMode(mode: TimeMode): Promise<void> {
  radio(mode).click();
  await flushPromises();
}

describe('JourneyForm', () => {
  // The browser's zone in these tests.
  const browserZone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'Europe/Ljubljana';
  });
  afterAll(() => {
    process.env.TZ = browserZone;
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 27, 9, 41));
  });
  afterEach(() => vi.useRealTimers());

  it('has a From and a To stop field, a swap button and the time choice, leaving now by default', async () => {
    const wrapper = await render();

    expect(wrapper.get('form').attributes('aria-label')).toBe('Journey');
    expect(labelled(wrapper, 'From').element.tagName).toBe('INPUT');
    expect(labelled(wrapper, 'To').element.tagName).toBe('INPUT');
    expect(wrapper.get('.v-autocomplete').text()).toContain('Ljubljana');
    expect(wrapper.findAll('button').some((button) => button.text() === 'Swap from and to')).toBe(true);

    const group = wrapper.get('[role="radiogroup"]');
    const groupLabel = document.getElementById(group.attributes('aria-labelledby')!);
    expect(groupLabel?.textContent).toBe('When');
    const labels = [...group.element.querySelectorAll('input[type="radio"]')].map(
      (input) => document.querySelector(`label[for="${input.id}"]`)?.textContent,
    );
    expect(labels).toEqual(['Leave now', 'Depart at', 'Arrive by']);
    expect(radio('now').checked).toBe(true);
    expect(wrapper.find('.journey-form-time').exists()).toBe(false);
  });

  it('only the To field can be cleared', async () => {
    const wrapper = await render({ to: KOPER });

    expect(wrapper.find('button[aria-label="Clear To"]').exists()).toBe(true);
    expect(wrapper.find('button[aria-label="Clear From"]').exists()).toBe(false);
  });

  it('swaps from and to', async () => {
    const wrapper = await render({ to: KOPER });

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Swap from and to')!
      .trigger('click');

    expect(wrapper.props('from')).toEqual(KOPER);
    expect(wrapper.props('to')).toEqual(LJUBLJANA);
  });

  it('cannot swap without stops', async () => {
    const wrapper = await render({ from: null });

    const swap = wrapper.findAll('button').find((button) => button.text() === 'Swap from and to')!;
    expect(swap.attributes('disabled')).toBeDefined();
  });

  it.each([
    ['depart', 'Depart at'],
    ['arrive', 'Arrive by'],
  ] as const)('asks for a time starting at now for %s, named by the mode', async (mode, name) => {
    const wrapper = await render();

    radio(mode).click();
    await flushPromises();

    expect(wrapper.props('timeMode')).toBe(mode);
    expect(wrapper.props('time')).toBe('2026-11-27T09:41:00+01:00');
    // The radio of the mode carries the same label.
    const date = labelled(wrapper.get('.journey-form-time'), name);
    expect(date.attributes('aria-label')).toBe(`${name} Date`);
    expect((date.element as HTMLInputElement).value).toBe('27/11/2026');
    expect(timeInput(wrapper).attributes('aria-label')).toBe(`${name} Time`);
    expect((timeInput(wrapper).element as HTMLInputElement).value).toBe('09:41');
  });

  it('keeps a time already chosen', async () => {
    const wrapper = await render({ time: '2026-11-28T07:00:00+01:00' });

    radio('arrive').click();
    await flushPromises();

    expect(wrapper.props('time')).toBe('2026-11-28T07:00:00+01:00');
  });

  it('takes the typed time', async () => {
    const wrapper = await render({ timeMode: 'depart', time: '2026-11-27T09:41:00+01:00' });

    await timeInput(wrapper).setValue('1830');
    await timeInput(wrapper).trigger('blur');
    await flushPromises();

    expect(wrapper.props('time')).toBe('2026-11-27T18:30:00+01:00');
  });

  it('reports unreadable time in the interface language', async () => {
    const { wrapper } = await mountApp(JourneyForm, {
      locale: 'sl',
      models: { from: LJUBLJANA, to: null, timeMode: 'depart', time: '2026-11-27T09:41:00+01:00' },
    });

    await timeInput(wrapper).trigger('focus');
    await timeInput(wrapper).setValue('99:99');
    await timeInput(wrapper).trigger('blur');
    await flushPromises();

    expect(wrapper.props('time')).toBe('2026-11-27T09:41:00+01:00');
    expect(wrapper.get('.journey-form-time').text()).toContain('Čas ni veljaven.');
  });

  it('edits the departure time in the zone of From', async () => {
    const wrapper = await render({ from: LONDON, to: HELSINKI, timeMode: 'depart', time: '2026-11-27T09:41:00+01:00' });

    expect((timeInput(wrapper).element as HTMLInputElement).value).toBe('08:41');
    await timeInput(wrapper).setValue('1830');
    await timeInput(wrapper).trigger('blur');
    await flushPromises();

    expect(wrapper.props('time')).toBe('2026-11-27T18:30:00Z');
    expect(timeHint(wrapper)).toBe('Time at London: 1 h behind yours. 18:30 there is 19:30 for you.');
  });

  it('edits the arrival time in the zone of To', async () => {
    const wrapper = await render({ from: LONDON, to: HELSINKI, timeMode: 'arrive', time: '2026-11-27T09:41:00+01:00' });

    expect((timeInput(wrapper).element as HTMLInputElement).value).toBe('10:41');
    expect(timeHint(wrapper)).toBe('Time at Helsinki: 1 h ahead of yours. 10:41 there is 09:41 for you.');
  });

  it('edits the arrival time in the zone of From when To has none', async () => {
    const wrapper = await render({
      from: LONDON,
      to: LJUBLJANA,
      timeMode: 'arrive',
      time: '2026-11-27T09:41:00+01:00',
    });

    expect((timeInput(wrapper).element as HTMLInputElement).value).toBe('08:41');
    expect(timeHint(wrapper)).toContain('Time at London');
  });

  it('edits the time in the browser zone, without a hint, when the stops have no zone', async () => {
    const wrapper = await render({ from: LJUBLJANA, to: null, timeMode: 'depart', time: '2026-11-27T09:41:00Z' });

    expect((timeInput(wrapper).element as HTMLInputElement).value).toBe('10:41');
    expect(wrapper.find('.journey-form-time .v-messages').exists() ? timeHint(wrapper) : '').toBe('');
  });

  it('starts a chosen time at the current instant, in the zone of the stop', async () => {
    const wrapper = await render({ from: LONDON });

    await selectMode('depart');

    expect(wrapper.props('time')).toBe('2026-11-27T08:41:00Z');
    expect((timeInput(wrapper).element as HTMLInputElement).value).toBe('08:41');
  });

  it('keeps the instant when the mode changes and shows it in the zone of the new stop', async () => {
    const wrapper = await render({ from: LONDON, to: HELSINKI, timeMode: 'depart', time: '2026-11-27T09:41:00+01:00' });

    await selectMode('arrive');

    expect(wrapper.props('time')).toBe('2026-11-27T09:41:00+01:00');
    expect((timeInput(wrapper).element as HTMLInputElement).value).toBe('10:41');
  });

  it('gives no hint where the stop keeps the browser offset under another zone name', async () => {
    const wrapper = await render({ from: BELGRADE, to: KOPER, timeMode: 'depart', time: '2026-11-27T09:41:00+01:00' });

    expect((timeInput(wrapper).element as HTMLInputElement).value).toBe('09:41');
    expect(wrapper.find('.journey-form-time .v-messages').exists() ? timeHint(wrapper) : '').toBe('');
  });

  it('gives the difference in hours and minutes and the day of your time when it is another day', async () => {
    const wrapper = await render({ from: KOLKATA, timeMode: 'depart', time: '2026-11-27T22:00:00+01:00' });

    expect(timeHint(wrapper)).toBe('Time at Kolkata: 4 h 30 min ahead of yours. 02:30 there is Fri 22:00 for you.');
  });

  it('gives the hint in the interface language', async () => {
    const { wrapper } = await mountApp(JourneyForm, {
      locale: 'sl',
      models: { from: HELSINKI, to: null, timeMode: 'depart', time: '2026-11-27T09:41:00+01:00' },
    });

    expect(wrapper.get('.journey-form-time .v-messages').text()).toBe(
      'Čas na postaji Helsinki: 1 h pred vašim. 10:41 tam je 09:41 pri vas.',
    );
  });

  it('submits with the button it is given, only with From', async () => {
    const { wrapper } = await mountApp(JourneyForm, {
      props: { submitLabel: 'Show departures' },
      models: { from: LJUBLJANA, to: null, timeMode: 'now', time: '' },
    });

    const submit = wrapper.get('button[type="submit"]');
    expect(submit.text()).toBe('Show departures');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toHaveLength(1);

    await wrapper.setProps({ from: null });
    expect(submit.attributes('disabled')).toBeDefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toHaveLength(1);
  });

  it('has no submit button without a label', async () => {
    const wrapper = await render();

    expect(wrapper.find('button[type="submit"]').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
  });
});
