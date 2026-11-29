import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReminderRide } from '../composables/use-reminder-text';
import type { Reminder, ReminderState } from '../reminders/types';
import { REMINDERS_KEY, useRemindersStore } from '../stores/reminders';
import { flushPromises, mountApp } from '../test-utils';

import ReminderBell from './reminder-bell.vue';

/** 07:50 in Ljubljana. */
const NOW = '2026-12-01T07:50:00+01:00';
const BOARDING = {
  id: 'ijpp_1122804',
  name: 'Ljubljana',
  lat: 46.058509,
  lon: 14.512924,
  timeZone: 'Europe/Ljubljana',
};
const RIDE: ReminderRide = {
  source: { kind: 'route', routeId: 'R6' },
  tripId: 'e2e-lpv-2418',
  mode: 'rail',
  line: 'LPV 2418',
  boarding: BOARDING,
  scheduledDeparture: '2026-12-01T08:30:00+01:00',
};

function reminder(overrides: Partial<Reminder> = {}): Reminder {
  return {
    id: 'reminder-1',
    ...RIDE,
    minutesBefore: 3,
    reservePercent: 20,
    useLocation: false,
    loudAlarm: false,
    sound: 'chime',
    notifiedAt: null,
    ...overrides,
  };
}

function state(overrides: Partial<ReminderState> = {}): ReminderState {
  return {
    expectedDeparture: '2026-12-01T08:30:00+01:00',
    delayMinutes: 0,
    platform: '2',
    walkMinutes: 6,
    walkReason: 'planned',
    setOff: '2026-12-01T07:19:00Z',
    cancelled: false,
    notified: false,
    ...overrides,
  };
}

function seed(reminders: Reminder[]): void {
  window.localStorage.setItem(REMINDERS_KEY, JSON.stringify({ version: 1, reminders }));
}

async function render(ride: ReminderRide = RIDE) {
  const mounted = await mountApp(ReminderBell, { props: { ride, rideName: 'Train LPV 2418' } });
  await flushPromises();
  const button = mounted.wrapper.get('button').element as HTMLButtonElement;
  return { ...mounted, button, store: useRemindersStore() };
}

function description(button: HTMLElement): string | null {
  const id = button.getAttribute('aria-describedby');
  return id ? (document.getElementById(id)?.textContent?.trim() ?? '') : null;
}

describe('ReminderBell', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => vi.useRealTimers());

  it('is named after the ride, its stop and its scheduled departure, without a description when off', async () => {
    const { button, wrapper } = await render();
    expect(button.getAttribute('aria-label')).toBe('Get moving reminder for Train LPV 2418 from Ljubljana at 08:30');
    expect(button.hasAttribute('aria-describedby')).toBe(false);
    expect(wrapper.find('.reminder-bell-status').exists()).toBe(false);
    const icon = wrapper.get('.v-icon');
    expect(icon.classes()).toContain('mdi-bell-outline');
    expect(icon.attributes('aria-hidden')).toBe('true');
  });

  it('names the date of a departure that is not today at the stop', async () => {
    const { button } = await render({ ...RIDE, scheduledDeparture: '2026-12-02T08:30:00+01:00' });
    expect(button.getAttribute('aria-label')).toBe(
      'Get moving reminder for Train LPV 2418 from Ljubljana at Wed 2 Dec 08:30',
    );
  });

  it('rings and says "Reminder on" while the time to the stop is worked out', async () => {
    seed([reminder()]);
    const { button, wrapper, store } = await render();
    expect(wrapper.get('.v-icon').classes()).toContain('mdi-bell-ring');
    expect(description(button)).toBe('Reminder on');
    store.setState('reminder-1', state({ walkReason: 'pending', walkMinutes: null }));
    await flushPromises();
    expect(description(button)).toBe('Reminder on');
  });

  it('describes the set-off time, also when the stop is too far to walk to', async () => {
    seed([reminder()]);
    const { button, store } = await render();
    store.setState('reminder-1', state());
    await flushPromises();
    expect(description(button)).toBe('Set off at 08:19');

    store.setState('reminder-1', state({ walkReason: 'waiting', walkMinutes: null, setOff: '2026-12-01T07:27:00Z' }));
    await flushPromises();
    expect(description(button)).toBe('Set off at 08:27');

    store.setState('reminder-1', state({ walkReason: 'tooFar', walkMinutes: null, setOff: '2026-12-01T07:27:00Z' }));
    await flushPromises();
    expect(description(button)).toBe('Set off at 08:27, too far to walk to the stop');
  });

  it('says "Time to get moving" once notified', async () => {
    seed([reminder({ notifiedAt: '2026-12-01T07:19:00Z' })]);
    const { button, store } = await render();
    expect(description(button)).toBe('Time to get moving');
    store.setState('reminder-1', state({ notified: true }));
    await flushPromises();
    expect(description(button)).toBe('Time to get moving');
  });

  it('has a status text that is not a live region', async () => {
    seed([reminder()]);
    const { wrapper } = await render();
    const status = wrapper.get('.reminder-bell-status');
    expect(status.attributes('aria-live')).toBeUndefined();
    expect(status.attributes('role')).toBeUndefined();
  });

  it('finds the reminder of a journey ride by journey and ride', async () => {
    const ride: ReminderRide = { ...RIDE, source: { kind: 'journey', journeyId: 'j1', rideId: 'ride-1' } };
    seed([reminder({ source: ride.source })]);
    const { button } = await render(ride);
    expect(description(button)).toBe('Reminder on');
  });

  it('opens the dialog without changing the reminder', async () => {
    const { button, store } = await render();
    button.click();
    await flushPromises();
    await vi.waitFor(() =>
      expect(document.querySelector('.v-overlay--active h2')?.textContent).toBe('Get moving reminder'),
    );
    expect(store.reminders).toHaveLength(0);
  });
});
