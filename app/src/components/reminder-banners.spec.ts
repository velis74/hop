import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import { notifyReminder } from '../reminders/notify';
import { type FakeAudio, FakeAudioContext, installFakeAudio } from '../reminders/test-audio';
import type { Reminder, ReminderState } from '../reminders/types';
import { useReminderBannersStore } from '../stores/reminder-banners';
import { useRemindersStore } from '../stores/reminders';
import { flushPromises, mountApp } from '../test-utils';

import ReminderBanners from './reminder-banners.vue';

const REMINDER: Reminder = {
  id: 'r1',
  source: { kind: 'journey', journeyId: 'j1', rideId: 'leg-1' },
  tripId: 'e2e-lpv-2418',
  mode: 'rail',
  line: 'LPV 2418',
  boarding: { id: 'ijpp_1122804', name: 'Ljubljana', lat: 46.058509, lon: 14.512924, timeZone: 'Europe/Ljubljana' },
  scheduledDeparture: '2026-12-01T08:30:00+01:00',
  notifiedAt: null,
  minutesBefore: 3,
  reservePercent: 20,
  useLocation: false,
  loudAlarm: false,
  sound: 'chime',
};

const STATE: ReminderState = {
  expectedDeparture: '2026-12-01T08:30:00+01:00',
  delayMinutes: 0,
  platform: null,
  walkMinutes: null,
  walkReason: 'locationOff',
  setOff: '2026-12-01T07:27:00Z',
  cancelled: false,
  notified: false,
};

function region(): HTMLElement | null {
  const label = [...document.querySelectorAll('span')].find((span) => span.textContent?.trim() === 'Get moving');
  return label ? document.querySelector<HTMLElement>(`section[aria-labelledby="${label.id}"]`) : null;
}

function buttons(root: ParentNode, name: string): HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].filter(
    (button) => button.textContent?.trim() === name,
  );
}

/** The page's main content, which a dismissed banner gives focus to. */
function addMainContent(): HTMLElement {
  const main = document.createElement('main');
  main.id = 'main-content';
  main.tabIndex = -1;
  document.body.appendChild(main);
  return main;
}

async function mountBanners() {
  const mounted = await mountApp(ReminderBanners);
  return { ...mounted, store: useReminderBannersStore() };
}

describe('reminder-banners', () => {
  let audio: FakeAudio;

  beforeEach(() => {
    audio = installFakeAudio();
    // The shared context stays suspended in this file, so that the gesture listener is in use.
    FakeAudioContext.resumeStarts = false;
  });

  it('keeps the alert element and the polite live region in the page without banners, and no region', async () => {
    await mountBanners();
    expect(region()).toBeNull();
    const alert = document.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.classList).toContain('visually-hidden');
    const polite = document.querySelector('[aria-live="polite"]');
    expect(polite?.getAttribute('aria-atomic')).toBe('true');
    expect(polite!.classList).toContain('visually-hidden');
  });

  it('lists the banners newest first as groups named by the ride, "Stop alarm" only while alarming', async () => {
    const { store } = await mountBanners();
    store.push({
      id: 'a',
      reminderId: 'r1',
      kind: 'getMoving',
      text: 'Time to get moving: A.',
      label: 'Get moving: A',
    });
    store.push({
      id: 'b',
      reminderId: 'r2',
      kind: 'getMoving',
      text: 'Time to get moving: B.',
      label: 'Get moving: B',
      alarming: true,
      stop: vi.fn(),
      soundBlocked: true,
    });
    await flushPromises();

    const section = region()!;
    expect(section).not.toBeNull();
    const items = [...section.querySelectorAll('ul > li')];
    expect(items).toHaveLength(2);
    const groups = items.map((item) => item.querySelector('[role="group"]')!);
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(['Get moving: B', 'Get moving: A']);
    expect(groups[0].textContent).toContain('Time to get moving: B.');
    expect(groups[0].textContent).toContain('The browser blocked the alarm sound.');
    expect(groups[1].textContent).not.toContain('The browser blocked the alarm sound.');
    expect(buttons(groups[0], 'Stop alarm')).toHaveLength(1);
    expect(buttons(groups[1], 'Stop alarm')).toHaveLength(0);
    expect(buttons(groups[1], 'Dismiss')).toHaveLength(1);
    expect(section.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Time to get moving: B.');
  });

  it('stops the alarm and leaves focus on "Dismiss"', async () => {
    const { store } = await mountBanners();
    const stop = vi.fn();
    store.push({ id: 'a', reminderId: 'r1', kind: 'getMoving', text: 'A', label: 'L', alarming: true, stop });
    await flushPromises();

    const button = buttons(region()!, 'Stop alarm')[0];
    button.focus();
    button.click();
    await flushPromises();

    expect(stop).toHaveBeenCalledOnce();
    expect(buttons(region()!, 'Stop alarm')).toHaveLength(0);
    expect(document.activeElement).toBe(buttons(region()!, 'Dismiss')[0]);
    expect(audio.resumes).toBe(1);
  });

  it('removes a dismissed banner, stops its sound and moves focus to the main content', async () => {
    const main = addMainContent();
    const { store } = await mountBanners();
    const stop = vi.fn();
    store.push({ id: 'a', reminderId: 'r1', kind: 'getMoving', text: 'A', label: 'L', alarming: true, stop });
    store.push({ id: 'b', reminderId: 'r2', kind: 'getMoving', text: 'B', label: 'M' });
    await flushPromises();

    const dismiss = buttons(region()!, 'Dismiss')[1];
    dismiss.focus();
    dismiss.click();
    await flushPromises();

    expect(stop).toHaveBeenCalledOnce();
    expect(store.banners.map((shown) => shown.id)).toEqual(['b']);
    expect(document.activeElement).toBe(main);

    buttons(region()!, 'Dismiss')[0].click();
    await flushPromises();
    expect(region()).toBeNull();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('leaves focus where it is when "Dismiss" is pressed without focus in the banner', async () => {
    addMainContent();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    const { store } = await mountBanners();
    store.push({ id: 'a', reminderId: 'r1', kind: 'getMoving', text: 'A', label: 'L' });
    await flushPromises();

    outside.focus();
    buttons(region()!, 'Dismiss')[0].click();
    await flushPromises();
    expect(document.activeElement).toBe(outside);
  });

  it('stops every sounding alarm on Escape while no dialog or menu is open, and keeps focus', async () => {
    const { store } = await mountBanners();
    const first = vi.fn();
    const second = vi.fn();
    store.push({ id: 'a', reminderId: 'r1', kind: 'getMoving', text: 'A', label: 'L', alarming: true, stop: first });
    store.push({ id: 'b', reminderId: 'r2', kind: 'getMoving', text: 'B', label: 'M', alarming: true, stop: second });
    await flushPromises();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();

    const overlay = document.createElement('div');
    overlay.className = 'v-overlay v-overlay--active';
    document.body.appendChild(overlay);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(first).not.toHaveBeenCalled();
    overlay.remove();

    const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    handled.preventDefault();
    document.dispatchEvent(handled);
    expect(first).not.toHaveBeenCalled();

    outside.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(outside);
    await nextTick();
    expect(buttons(region()!, 'Stop alarm')).toHaveLength(0);
  });

  it('allows the audio on the next press on the page while a reminder exists', async () => {
    await mountBanners();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(audio.resumes).toBe(0);

    window.localStorage.setItem('hopwatch.reminders', JSON.stringify({ version: 1, reminders: [REMINDER] }));
    useRemindersStore().reload();
    expect(useRemindersStore().reminders).toHaveLength(1);
    await flushPromises();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(audio.resumes).toBe(1);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(audio.resumes).toBe(2);

    window.localStorage.removeItem('hopwatch.reminders');
    useRemindersStore().reload();
    await flushPromises();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(audio.resumes).toBe(2);
  });

  it('allows the audio on the next press while a banner waits for its sound', async () => {
    const { store } = await mountBanners();
    store.push({ id: 'a', reminderId: 'r1', kind: 'cancelled', text: 'A', label: 'L', soundBlocked: true });
    await flushPromises();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(audio.resumes).toBe(1);
  });

  it('opens the page of a reminder whose system notification is clicked', async () => {
    class GrantedNotification {
      static permission = 'granted';
      static instances: GrantedNotification[] = [];
      onclick: (() => void) | null = null;
      constructor() {
        GrantedNotification.instances.push(this);
      }
      close(): void {}
    }
    vi.stubGlobal('Notification', GrantedNotification);
    vi.spyOn(window, 'focus').mockImplementation(() => undefined);
    const { router } = await mountBanners();

    notifyReminder(REMINDER, STATE, 'getMoving');
    GrantedNotification.instances[0].onclick!();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/journeys/j1');
  });
});
