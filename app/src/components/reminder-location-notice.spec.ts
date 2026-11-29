import { describe, expect, it, vi } from 'vitest';

import type { Reminder } from '../reminders/types';
import { useRemindersStore } from '../stores/reminders';
import { flushPromises, mountApp } from '../test-utils';

import ReminderLocationNotice from './reminder-location-notice.vue';

const REMINDER: Reminder = {
  id: 'r1',
  source: { kind: 'route', routeId: 'R6' },
  tripId: 'e2e-lpv-2418',
  mode: 'rail',
  line: 'LPV 2418',
  boarding: { id: 'ijpp_1122804', name: 'Ljubljana', lat: 46.058509, lon: 14.512924, timeZone: 'Europe/Ljubljana' },
  scheduledDeparture: '2099-12-01T08:30:00+01:00',
  notifiedAt: null,
  minutesBefore: 3,
  reservePercent: 20,
  useLocation: true,
  loudAlarm: false,
  sound: 'chime',
};

function stopButton(): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === 'Stop using my location',
  );
}

describe('reminder-location-notice', () => {
  it('is not shown while the position is not watched', async () => {
    const { wrapper } = await mountApp(ReminderLocationNotice);
    expect(wrapper.text()).toBe('');
    expect(stopButton()).toBeUndefined();
  });

  it('says for how many reminders the position is used, in the plural where it applies', async () => {
    const { wrapper } = await mountApp(ReminderLocationNotice);
    const reminders = useRemindersStore();

    reminders.setLocationIds(['r1']);
    await flushPromises();
    expect(wrapper.text()).toContain('Hopwatch is using your location for 1 reminder.');

    reminders.setLocationIds(['r1', 'r2']);
    await flushPromises();
    expect(wrapper.text()).toContain('Hopwatch is using your location for 2 reminders.');
    expect(stopButton()?.disabled).toBe(false);
  });

  it('turns "Use my location" off on every reminder and tells the parent', async () => {
    window.localStorage.setItem(
      'hopwatch.reminders',
      JSON.stringify({ version: 1, reminders: [REMINDER, { ...REMINDER, id: 'r2', tripId: 'other' }] }),
    );
    const { wrapper } = await mountApp(ReminderLocationNotice);
    const reminders = useRemindersStore();
    reminders.setLocationIds(['r1', 'r2']);
    await flushPromises();
    const stop = vi.spyOn(reminders, 'stopUsingLocation');

    stopButton()!.click();
    await flushPromises();

    expect(stop).toHaveBeenCalledOnce();
    expect(reminders.reminders.map((reminder) => reminder.useLocation)).toEqual([false, false]);
    expect(wrapper.emitted('stopped')).toHaveLength(1);
  });

  it('is disabled for reminders saved by a newer version', async () => {
    window.localStorage.setItem('hopwatch.reminders', JSON.stringify({ version: 2, reminders: [REMINDER] }));
    await mountApp(ReminderLocationNotice);
    useRemindersStore().setLocationIds(['r1']);
    await flushPromises();
    expect(stopButton()?.disabled).toBe(true);
  });
});
