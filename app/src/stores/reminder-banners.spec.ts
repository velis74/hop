import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import { useReminderBannersStore } from './reminder-banners';

function banner(id: string, reminderId = 'r1') {
  return { id, reminderId, kind: 'getMoving' as const, text: `Text ${id}`, label: `Label ${id}` };
}

describe('reminder banners', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('shows the newest banner first and writes its text into the alert element, emptied first', async () => {
    const store = useReminderBannersStore();
    store.push(banner('a'));
    await nextTick();
    expect(store.alertText).toBe('Text a');

    const pushed = store.push(banner('b'));
    expect(store.alertText).toBe('');
    await nextTick();
    expect(store.alertText).toBe('Text b');
    expect(store.banners.map((shown) => shown.id)).toEqual(['b', 'a']);
    expect(pushed).toBe(store.banners[0]);
    expect(pushed).toMatchObject({ soundBlocked: false, stop: null, alarming: false });
  });

  it('stops the sound of a banner and keeps it', () => {
    const store = useReminderBannersStore();
    const stop = vi.fn();
    store.push({ ...banner('a'), stop, alarming: true, soundBlocked: true });

    store.stopAlarm('a');
    store.stopAlarm('a');
    store.stopAlarm('missing');

    expect(stop).toHaveBeenCalledOnce();
    expect(store.banners[0]).toMatchObject({ id: 'a', stop: null, alarming: false, soundBlocked: false });
  });

  it('removes a dismissed banner and stops its sound', () => {
    const store = useReminderBannersStore();
    const stop = vi.fn();
    store.push({ ...banner('a'), stop, alarming: true });
    store.push(banner('b'));

    store.dismiss('a');

    expect(stop).toHaveBeenCalledOnce();
    expect(store.banners.map((shown) => shown.id)).toEqual(['b']);
  });

  it('stops the alarms of one reminder, or of all', () => {
    const store = useReminderBannersStore();
    const first = vi.fn();
    const second = vi.fn();
    const third = vi.fn();
    store.push({ ...banner('a', 'r1'), stop: first, alarming: true });
    store.push({ ...banner('b', 'r2'), stop: second, alarming: true });
    store.push({ ...banner('c', 'r3'), stop: third, alarming: true });

    store.stopAlarmsFor('r2');
    expect([first, second, third].map((stop) => stop.mock.calls.length)).toEqual([0, 1, 0]);

    store.stopAllAlarms();
    expect([first, second, third].map((stop) => stop.mock.calls.length)).toEqual([1, 1, 1]);
    expect(store.banners.every((shown) => !shown.alarming)).toBe(true);
  });

  it('empties the polite announcement before each text, so that a repeat is read again', async () => {
    const store = useReminderBannersStore();
    store.announce('Reminder on for Train LPV 2418 from Ljubljana.');
    await nextTick();
    expect(store.announcement).toBe('Reminder on for Train LPV 2418 from Ljubljana.');

    store.announce('Reminder on for Train LPV 2418 from Ljubljana.');
    expect(store.announcement).toBe('');
    await nextTick();
    expect(store.announcement).toBe('Reminder on for Train LPV 2418 from Ljubljana.');
  });
});
