import { beforeEach, describe, expect, it, vi } from 'vitest';

import i18n from '../i18n';
import { audioState } from '../reminders/alarm-sound';
import { type FakeAudio, installFakeAudio } from '../reminders/test-audio';
import type { ReminderSettings } from '../reminders/types';
import { flushPromises, mountApp } from '../test-utils';

import ReminderSettingsFields, {
  createReminderSettingsFields,
  reminderSettingsOf,
  setReminderSettingsFields,
} from './reminder-settings-fields.vue';

const DEFAULTS: ReminderSettings = {
  minutesBefore: 3,
  reservePercent: 20,
  useLocation: false,
  loudAlarm: false,
  sound: 'chime',
};

function input(name: string): HTMLInputElement {
  return document.querySelector<HTMLInputElement>(`[data-reminder-field="${name}"] input`)!;
}

function labelOf(element: HTMLInputElement): string | undefined {
  return document.querySelector(`label[for="${element.id}"]`)?.textContent?.trim();
}

function playButton(): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === 'Play sound',
  )!;
}

describe('reminder-settings-fields', () => {
  let audio: FakeAudio;

  beforeEach(() => {
    audio = installFakeAudio();
  });

  it('shows the five settings and "Play sound", in order, with their hints', async () => {
    const fields = createReminderSettingsFields(DEFAULTS);
    const { wrapper } = await mountApp(ReminderSettingsFields, {
      props: { fields },
    });

    const minutes = input('minutesBefore');
    expect(minutes.getAttribute('role')).toBe('spinbutton');
    expect(labelOf(minutes)).toBe('Minutes before');
    expect(minutes.value).toBe('3');
    expect(minutes.getAttribute('aria-valuemin')).toBe('0');
    expect(minutes.getAttribute('aria-valuemax')).toBe('60');
    expect(minutes.getAttribute('aria-valuenow')).toBe('3');

    const reserve = input('reservePercent');
    expect(reserve.getAttribute('role')).toBe('spinbutton');
    expect(labelOf(reserve)).toBe('Reserve time (% of the time to the stop)');
    expect(reserve.value).toBe('20');
    expect(reserve.getAttribute('aria-valuemax')).toBe('100');

    const location = input('useLocation');
    expect(location.type).toBe('checkbox');
    expect(labelOf(location)).toBe('Use my location');
    expect(location.checked).toBe(false);
    const loud = input('loudAlarm');
    expect(labelOf(loud)).toBe('Loud alarm');
    expect(loud.checked).toBe(false);

    const sound = document.querySelector('[data-reminder-field="sound"]')!;
    expect(sound.textContent).toContain('Alarm sound');
    expect(sound.textContent).toContain('Chime');
    expect(playButton()).toBeDefined();

    const text = wrapper.text();
    expect(text).toContain('Minutes you want to be at the stop before the departure.');
    expect(text).toContain('Added to the time to the stop, for a slower walk.');
    expect(text).toContain('To work out the time to the stop, only shortly before the reminder.');
    expect(text).toContain('Plays the alarm sound until you stop it, while Hopwatch is open.');
    expect(text).not.toContain('Remind me');
    expect(text).not.toContain('clock app');

    const order = [...document.querySelectorAll('[data-reminder-field]')].map((element) =>
      element.getAttribute('data-reminder-field'),
    );
    expect(order).toEqual(['minutesBefore', 'reservePercent', 'useLocation', 'loudAlarm', 'sound']);
  });

  it('accepts whole numbers in range only, and shows the error once the field is touched', async () => {
    const fields = createReminderSettingsFields(DEFAULTS);
    const { wrapper } = await mountApp(ReminderSettingsFields, {
      props: { fields },
    });

    for (const value of [null, 61, -1, 2.5]) {
      fields.minutesBefore.value = value;
      expect(reminderSettingsOf(fields)).toBeNull();
    }
    expect(fields.minutesBefore.valid).toBe(false);
    await flushPromises();
    expect(wrapper.text()).not.toContain('Enter a whole number from 0 to 60.');

    fields.minutesBefore.touched = true;
    await flushPromises();
    expect(wrapper.text()).toContain('Enter a whole number from 0 to 60.');

    fields.minutesBefore.value = 0;
    fields.reservePercent.value = 101;
    fields.reservePercent.touched = true;
    await flushPromises();
    expect(fields.minutesBefore.valid).toBe(true);
    expect(wrapper.text()).not.toContain('Enter a whole number from 0 to 60.');
    expect(wrapper.text()).toContain('Enter a whole number from 0 to 100.');
    expect(reminderSettingsOf(fields)).toBeNull();

    fields.reservePercent.value = 100;
    expect(reminderSettingsOf(fields)).toEqual({
      ...DEFAULTS,
      minutesBefore: 0,
      reservePercent: 100,
    });
  });

  it('shows the error in the language chosen after the validation', async () => {
    const fields = createReminderSettingsFields(DEFAULTS);
    const { wrapper } = await mountApp(ReminderSettingsFields, {
      props: { fields },
    });
    fields.minutesBefore.value = 61;
    fields.minutesBefore.touched = true;
    await flushPromises();
    expect(wrapper.text()).toContain('Enter a whole number from 0 to 60.');

    try {
      i18n.global.locale.value = 'sl';
      await flushPromises();
      expect(wrapper.text()).toContain('Vnesite celo število od 0 do 60.');
    } finally {
      i18n.global.locale.value = 'en';
    }
  });

  it('reads and writes the settings the fields hold', () => {
    const fields = createReminderSettingsFields(DEFAULTS);
    expect(reminderSettingsOf(fields)).toEqual(DEFAULTS);

    const changed: ReminderSettings = {
      minutesBefore: 10,
      reservePercent: 50,
      useLocation: true,
      loudAlarm: true,
      sound: 'beeps',
    };
    setReminderSettingsFields(fields, changed);
    expect(reminderSettingsOf(fields)).toEqual(changed);
  });

  it('plays the chosen sound once', async () => {
    const fields = createReminderSettingsFields(DEFAULTS);
    await mountApp(ReminderSettingsFields, { props: { fields } });

    playButton().click();
    await flushPromises();
    expect(audioState.value).toBe('running');
    expect(audio.starts).toEqual([880, 659.25]);

    fields.sound.value = 'beeps';
    playButton().click();
    await flushPromises();
    expect(audio.starts.slice(2)).toEqual([1000, 1000, 1000]);
  });

  it('disables the controls whose fields are disabled, "Play sound" with the sound', async () => {
    const fields = createReminderSettingsFields(DEFAULTS);
    await mountApp(ReminderSettingsFields, { props: { fields } });
    for (const field of Object.values(fields)) field.access = 'disabled';
    await flushPromises();

    expect(input('minutesBefore').disabled).toBe(true);
    expect(input('useLocation').disabled).toBe(true);
    expect(playButton().disabled).toBe(true);
  });

  it.each([
    ['android', 'The notification sounds once at alarm volume, also when the ringer is silent.'],
    ['ios', 'The notification is time-sensitive and can come through a Focus.'],
  ] as const)('gives the "Loud alarm" hint of the %s app', async (platform, hint) => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform });
    const { wrapper } = await mountApp(ReminderSettingsFields, {
      props: { fields: createReminderSettingsFields(DEFAULTS) },
    });
    expect(wrapper.text()).toContain(hint);
    expect(wrapper.text()).not.toContain('Plays the alarm sound until you stop it');
  });
});
