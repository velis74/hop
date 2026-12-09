import { beforeEach, describe, expect, it, vi } from 'vitest';

import i18n from '../i18n';
import { usePreferencesStore } from '../stores/preferences';
import { useRemindersStore } from '../stores/reminders';
import { flushPromises, mockApi, mountApp } from '../test-utils';

import SettingsPage from './settings-page.vue';

function radio(value: string): HTMLInputElement {
  return document.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!;
}

/** Opens the language list and returns its options. */
async function openLanguages(): Promise<HTMLElement[]> {
  const field = document.querySelector<HTMLElement>('.v-autocomplete .v-field')!;
  field.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  field.click();
  await flushPromises();
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')];
}

const OPERATORS = [
  { id: '1123', name: 'Arriva d.o.o.', url: 'https://arriva.si/' },
  { id: '1119', name: 'Nomago d.o.o.', url: null },
  { id: '1161', name: 'SŽ - Potniški promet, d.o.o.', url: null },
];

/** The fieldset whose legend is `legend`. */
function fieldset(legend: string): HTMLFieldSetElement {
  return [...document.querySelectorAll('fieldset')].find(
    (candidate) => candidate.querySelector('legend')?.textContent?.trim() === legend,
  )!;
}

/** The input of the reminder default `name` in the "Get moving reminders" fieldset. */
function reminderInput(name: string): HTMLInputElement {
  return fieldset('Get moving reminders').querySelector<HTMLInputElement>(`[data-reminder-field="${name}"] input`)!;
}

/** Types `text` into the number input `input` and leaves it, as a user does. */
async function typeInto(input: HTMLInputElement, text: string): Promise<void> {
  input.focus();
  input.dispatchEvent(new FocusEvent('focus'));
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await flushPromises();
  input.dispatchEvent(new FocusEvent('blur'));
  input.blur();
  await flushPromises();
}

function storedDefaults(): Record<string, unknown> | null {
  const raw = window.localStorage.getItem('hop.reminderDefaults');
  return raw ? JSON.parse(raw) : null;
}

function labelOf(box: HTMLInputElement): string | undefined {
  return document.querySelector(`label[for="${box.id}"]`)?.textContent?.trim();
}

describe('settings-page', () => {
  beforeEach(() => {
    mockApi('get', '/operators', []);
  });

  it('shows the experience in effect, the language and that choices stay on the device', async () => {
    const { wrapper } = await mountApp(SettingsPage, { route: '/settings' });

    expect(wrapper.get('h1').text()).toBe('Settings');
    // Until the user chooses, the lively experience is in effect.
    expect(radio('lively').checked).toBe(true);
    const language = wrapper.get('.v-autocomplete');
    expect(language.text()).toContain('Language');
    const selection = language.get('.v-autocomplete__selection [lang]');
    expect(selection.text()).toBe('English');
    expect(selection.attributes('lang')).toBe('en-GB');
    expect(wrapper.text()).toContain('Saved on this device.');
  });

  it('applies and keeps a new experience', async () => {
    window.localStorage.setItem('hop.experience', 'lively');
    await mountApp(SettingsPage, { route: '/settings' });

    radio('simple').click();
    await flushPromises();

    expect(usePreferencesStore().effectiveExperience).toBe('simple');
    expect(window.localStorage.getItem('hop.experience')).toBe('simple');
    expect(radio('simple').checked).toBe(true);
  });

  it('offers the system, light and dark theme, as system by default, and applies and keeps the choice', async () => {
    await mountApp(SettingsPage, { route: '/settings' });
    expect(['system', 'light', 'dark'].map((value) => labelOf(radio(value)))).toEqual(['As system', 'Light', 'Dark']);
    expect(radio('system').checked).toBe(true);

    radio('dark').click();
    await flushPromises();

    expect(usePreferencesStore().theme).toBe('dark');
    expect(window.localStorage.getItem('hop.theme')).toBe('dark');
    expect(radio('dark').checked).toBe(true);
  });

  it('lists each language in its own name and language, and switches the interface to the chosen one', async () => {
    const { wrapper } = await mountApp(SettingsPage, { route: '/settings' });

    const options = await openLanguages();
    expect(options.map((option) => option.textContent?.trim())).toEqual([
      'English',
      'Slovenščina',
      'Deutsch',
      'Hrvatski',
      'Српски (ћирилица)',
      'Srpski (latinica)',
    ]);
    expect(options.map((option) => option.querySelector('[lang]')?.getAttribute('lang'))).toEqual([
      'en-GB',
      'sl-SI',
      'de',
      'hr',
      'sr-Cyrl',
      'sr-Latn',
    ]);

    options[1].click();
    await flushPromises();

    expect(i18n.global.locale.value).toBe('sl');
    expect(wrapper.get('h1').text()).toBe('Nastavitve');
    expect(wrapper.text()).toContain('Shranjeno na tej napravi.');
    expect(wrapper.get('.v-autocomplete__selection [lang]').text()).toBe('Slovenščina');
    expect(document.documentElement.lang).toBe('sl-SI');
    expect(window.localStorage.getItem('hop.locale')).toBe('sl');
  });

  it('switches to Serbian in Latin script and names the languages in themselves also there', async () => {
    const { wrapper } = await mountApp(SettingsPage, { route: '/settings' });

    const options = await openLanguages();
    options[5].click();
    await flushPromises();

    expect(i18n.global.locale.value).toBe('sr-Latn');
    expect(wrapper.get('h1').text()).toBe('Podešavanja');
    expect(document.documentElement.lang).toBe('sr-Latn');
    const reopened = await openLanguages();
    expect(reopened.map((option) => option.textContent?.trim())).toContain('Српски (ћирилица)');
  });

  it('includes no nearby stops by default and keeps the chosen modes on the device', async () => {
    const { wrapper } = await mountApp(SettingsPage, { route: '/settings' });

    const fieldset = wrapper.get('fieldset');
    expect(fieldset.get('legend').text()).toBe('Include nearby stops by default');
    const boxes = fieldset.findAll<HTMLInputElement>('input[type="checkbox"]');
    const labels = boxes.map((box) => document.querySelector(`label[for="${box.attributes('id')}"]`)?.textContent);
    expect(labels).toEqual(['Trains', 'Buses', 'Trams', 'Other']);
    expect(boxes.map((box) => box.element.checked)).toEqual([false, false, false, false]);

    await boxes[2].trigger('click');
    await boxes[0].trigger('click');
    await flushPromises();

    expect(usePreferencesStore().nearbyModes).toEqual(['rail', 'tram']);
    expect(window.localStorage.getItem('hop.nearbyModes')).toBe('["rail","tram"]');

    await boxes[2].trigger('click');
    await flushPromises();

    expect(usePreferencesStore().nearbyModes).toEqual(['rail']);
    expect(boxes.map((box) => box.element.checked)).toEqual([true, false, false, false]);
  });

  it('lists the operators and keeps the favourites on the device', async () => {
    window.localStorage.setItem('hop.favouriteOperators', '["1161"]');
    mockApi('get', '/operators', OPERATORS);
    await mountApp(SettingsPage, { route: '/settings' });

    const favourites = fieldset('Favourite operators');
    expect(favourites.getAttribute('aria-describedby')).toBe('favourite-operators-hint');
    const boxes = [...favourites.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map(labelOf)).toEqual(['Arriva d.o.o.', 'Nomago d.o.o.', 'SŽ - Potniški promet, d.o.o.']);
    expect(boxes.map((box) => box.checked)).toEqual([false, false, true]);

    boxes[0].click();
    boxes[2].click();
    await flushPromises();

    expect(usePreferencesStore().favouriteOperators).toEqual(['1123']);
    expect(window.localStorage.getItem('hop.favouriteOperators')).toBe('["1123"]');
  });

  it('says so while the operators load, when there are none and when they are not available', async () => {
    const { wrapper } = await mountApp(SettingsPage, { route: '/settings' });
    expect(fieldset('Favourite operators').textContent).toContain('No operators are known yet.');
    wrapper.unmount();

    mockApi('get', '/operators', { detail: 'unavailable' }, { status: 502 });
    await mountApp(SettingsPage, { route: '/settings' });
    expect(fieldset('Favourite operators').textContent).toContain('Operators are not available right now.');
  });

  it('lists a stored favourite the operators do not include, so it can be removed', async () => {
    window.localStorage.setItem('hop.favouriteOperators', '["1161", "9"]');
    window.localStorage.setItem('hop.favouriteOperatorNames', '{"9": "Avtobusni prevozi Čuk"}');
    mockApi('get', '/operators', OPERATORS);
    await mountApp(SettingsPage, { route: '/settings', locale: 'sl' });

    const boxes = () => [
      ...fieldset('Priljubljeni prevozniki').querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ];
    expect(boxes().map(labelOf)).toEqual([
      'Arriva d.o.o.',
      'Avtobusni prevozi Čuk',
      'Nomago d.o.o.',
      'SŽ - Potniški promet, d.o.o.',
    ]);
    expect(boxes()[1].checked).toBe(true);

    boxes()[1].click();
    await flushPromises();

    expect(usePreferencesStore().favouriteOperators).toEqual(['1161']);
    expect(boxes().map(labelOf)).toContain('Avtobusni prevozi Čuk');
    expect(boxes()[1].checked).toBe(false);
  });

  it('chooses which routes get a card on the start screen', async () => {
    window.localStorage.setItem('hop.routeRadius', 'everywhere');
    await mountApp(SettingsPage);
    await flushPromises();
    const group = fieldset('Route cards on the start screen');
    const radios = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map(labelOf)).toEqual(['Within 10 km', 'Within 30 km', 'Within 100 km', 'Nearest route only']);
    expect(radios.map((input) => input.checked)).toEqual([false, true, false, false]);

    radios[3].click();
    await flushPromises();
    expect(usePreferencesStore().routeRadius).toBe('nearest');
    expect(window.localStorage.getItem('hop.routeRadius')).toBe('nearest');
  });

  it('has the defaults of "Get moving" reminders between the route cards and the favourite operators', async () => {
    const { wrapper } = await mountApp(SettingsPage, { route: '/settings' });

    const legends = [...document.querySelectorAll('fieldset > legend')].map((legend) => legend.textContent?.trim());
    const index = legends.indexOf('Get moving reminders');
    expect(legends[index - 1]).toBe('Route cards on the start screen');
    expect(legends[index + 1]).toBe('Favourite operators');

    const group = fieldset('Get moving reminders');
    const hint = document.getElementById(group.getAttribute('aria-describedby')!.split(' ')[0])!;
    expect(hint.textContent?.trim()).toBe(
      'New reminders start with these settings. Reminders work only while hop! is open.',
    );
    expect(reminderInput('minutesBefore').value).toBe('3');
    expect(reminderInput('reservePercent').value).toBe('20');
    expect(reminderInput('useLocation').checked).toBe(false);
    expect(reminderInput('loudAlarm').checked).toBe(false);
    expect(group.querySelector('[data-reminder-field="sound"]')!.textContent).toContain('Chime');
    expect(group.textContent).toContain('Play sound');
    expect(wrapper.text()).not.toContain('Remind me');
    expect(wrapper.text()).not.toContain('clock app');
  });

  it('stores a valid change of the reminder defaults at once and shows the stored values again', async () => {
    const { wrapper } = await mountApp(SettingsPage, { route: '/settings' });

    reminderInput('loudAlarm').click();
    await flushPromises();
    expect(storedDefaults()).toEqual({
      version: 1,
      minutesBefore: 3,
      reservePercent: 20,
      useLocation: false,
      loudAlarm: true,
      sound: 'chime',
    });

    await typeInto(reminderInput('minutesBefore'), '10');
    expect(storedDefaults()).toMatchObject({
      minutesBefore: 10,
      loudAlarm: true,
    });
    expect(useRemindersStore().defaults.minutesBefore).toBe(10);
    wrapper.unmount();

    await mountApp(SettingsPage, { route: '/settings' });
    expect(reminderInput('minutesBefore').value).toBe('10');
    expect(reminderInput('loudAlarm').checked).toBe(true);
  });

  it('does not store an invalid default and shows its error', async () => {
    const { wrapper } = await mountApp(SettingsPage, { route: '/settings' });

    await typeInto(reminderInput('reservePercent'), '150');

    expect(wrapper.text()).toContain('Enter a whole number from 0 to 100.');
    expect(storedDefaults()).toBeNull();
    expect(useRemindersStore().defaults.reservePercent).toBe(20);
  });

  it('says so when the device has no room for a changed default', async () => {
    const { wrapper } = await mountApp(SettingsPage, { route: '/settings' });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    try {
      await typeInto(reminderInput('minutesBefore'), '10');
      expect(wrapper.find('p[role="alert"]').text()).toBe('This device has no room left for the reminder.');
      expect(useRemindersStore().defaults.minutesBefore).toBe(3);

      await typeInto(reminderInput('minutesBefore'), '3');
      expect(wrapper.find('p[role="alert"]').exists()).toBe(false);
    } finally {
      setItem.mockRestore();
    }
  });

  it('follows defaults changed in another tab', async () => {
    await mountApp(SettingsPage, { route: '/settings' });
    window.localStorage.setItem(
      'hop.reminderDefaults',
      JSON.stringify({
        version: 1,
        minutesBefore: 7,
        reservePercent: 30,
        useLocation: true,
        loudAlarm: false,
        sound: 'bell',
      }),
    );
    useRemindersStore().reload();
    await flushPromises();

    expect(reminderInput('minutesBefore').value).toBe('7');
    expect(reminderInput('useLocation').checked).toBe(true);
    expect(fieldset('Get moving reminders').querySelector('[data-reminder-field="sound"]')!.textContent).toContain(
      'Bell',
    );
  });

  it('shows defaults saved by a newer version without letting them change', async () => {
    window.localStorage.setItem(
      'hop.reminderDefaults',
      JSON.stringify({
        version: 2,
        minutesBefore: 5,
        reservePercent: 20,
        useLocation: false,
        loudAlarm: false,
        sound: 'chime',
      }),
    );
    await mountApp(SettingsPage, { route: '/settings' });

    const group = fieldset('Get moving reminders');
    expect(group.textContent).toContain(
      'These reminders were saved by a newer version of hop! and cannot be changed here.',
    );
    expect(group.getAttribute('aria-describedby')).toContain('reminder-defaults-read-only');
    expect(reminderInput('minutesBefore').value).toBe('5');
    expect(reminderInput('minutesBefore').disabled).toBe(true);
    expect(reminderInput('loudAlarm').disabled).toBe(true);
  });

  it('offers "Stop using my location" while the position is used for reminders', async () => {
    await mountApp(SettingsPage, { route: '/settings' });
    const group = fieldset('Get moving reminders');
    expect(group.textContent).not.toContain('Stop using my location');

    useRemindersStore().setLocationIds(['r1', 'r2']);
    await flushPromises();
    expect(group.textContent).toContain('hop! is using your location for 2 reminders.');
    const stop = [...group.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Stop using my location',
    )!;
    stop.click();
    await flushPromises();
    expect(document.activeElement).toBe(group);
  });
});
