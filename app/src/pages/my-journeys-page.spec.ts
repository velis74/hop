import { ModalView } from '@dynamicforms/vuetify-modal-form-kit';
import { config } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';

import { connection, exampleValue, journey, ride, stay } from '../journeys/test-data';
import { type Journey, JOURNEYS_KEY, type StoredJourneys } from '../journeys/types';
import { flushPromises, mountApp, TEXT_INPUT } from '../test-utils';

import MyJourneysPage from './my-journeys-page.vue';

// Attributes reach the alert element through VAlert's transition; the test-utils transition stub keeps them on itself.
config.global.stubs = { ...config.global.stubs, transition: false };

const Page = defineComponent({ render: () => h('div', [h(MyJourneysPage), h(ModalView)]) });

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await wait(20);
    await flushPromises();
  }
}

function seed(value: Partial<StoredJourneys>): void {
  window.localStorage.setItem(
    JOURNEYS_KEY,
    JSON.stringify({ version: 1, activeJourneyId: null, journeys: [], ...value }),
  );
}

function stored(): StoredJourneys {
  return JSON.parse(window.localStorage.getItem(JOURNEYS_KEY) ?? 'null');
}

async function render() {
  const mounted = await mountApp(Page, { route: '/journeys' });
  await settle();
  return mounted;
}

function buttonNamed(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === name,
  );
}

function dialogTitle(): string | null | undefined {
  const dialog = document.querySelector<HTMLElement>(
    '.v-overlay--active[aria-labelledby], .v-overlay--active [aria-labelledby]',
  );
  return dialog && document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent;
}

function dialogButton(text: string): HTMLButtonElement | undefined {
  const overlay = document.querySelector('.v-overlay--active');
  return [...(overlay?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (button) => button.textContent?.trim() === text,
  );
}

function dialogInputs(): HTMLInputElement[] {
  return [...document.querySelectorAll<HTMLInputElement>(`.v-overlay--active ${TEXT_INPUT}`)];
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function status(): string {
  return document.querySelector('[role="status"]')?.textContent?.trim() ?? '';
}

function named(id: string, name: string, overrides: Partial<Journey> = {}): Journey {
  return journey([stay('ljubljana'), stay('kranj')], [], { id, name, ...overrides });
}

describe('MyJourneysPage', () => {
  it('says how to create a journey when there is none', async () => {
    const { wrapper } = await render();

    expect(wrapper.get('h1').text()).toBe('My journeys');
    expect(wrapper.text()).toContain(
      'No journeys yet. Create one with New journey, or plan a connection and press Save as my journey.',
    );
    expect(buttonNamed('New journey')).toBeDefined();
    expect(wrapper.find('ul').exists()).toBe(false);
  });

  it('lists the journeys with their dates, stays and state', async () => {
    const value = exampleValue();
    value.journeys.push(
      named('j2', 'Day trip', { stays: [stay('kranj')], sections: [], endedAt: '2026-11-20T18:00:00+01:00' }),
    );
    value.activeJourneyId = 'j1';
    seed(value);
    const { wrapper } = await render();

    const items = wrapper.get('ul[aria-label="My journeys"]').findAll('li');
    expect(items).toHaveLength(2);
    const link = items[0].get('a');
    expect(link.text()).toBe('Ljubljana – Bled');
    expect(link.attributes('href')).toBe('/journeys/j1');
    expect(items[0].text()).toMatch(/1\s*–\s*2 Dec 2026/);
    expect(items[0].text()).toContain('4 stays');
    expect(items[0].text()).toContain('Active');
    expect(items[1].text()).toContain('No dates yet');
    expect(items[1].text()).toContain('1 stay');
    expect(items[1].text()).toContain('Ended');
    expect(buttonNamed('Rename Day trip')?.textContent?.trim()).toBe('Rename');
    expect(buttonNamed('Delete Day trip')?.textContent?.trim()).toBe('Delete');
  });

  it('shows the line and times of a journey that is one connection, not a number of stays', async () => {
    const train = ride('2100', 'ljubljana', 'kranj', '08:05', '08:35');
    seed({
      journeys: [
        named('j1', 'No transport yet'),
        journey([stay('ljubljana'), stay('kranj')], [connection(train)], { id: 'j2', name: 'Train' }),
      ],
    });
    const { wrapper } = await render();

    const items = wrapper.get('ul[aria-label="My journeys"]').findAll('li');
    expect(items[0].text()).toContain('2 stays');
    expect(items[1].text()).toContain('08:05 – 08:35');
    expect(items[1].text()).not.toContain('stays');
    expect(items[1].get('.journey-line-badge').text()).toBe('Train LPV 2100');
  });

  it('creates a journey first in the list and opens its page', async () => {
    seed({ journeys: [named('j1', 'Older')] });
    const { router } = await render();

    buttonNamed('New journey')!.click();
    await settle();
    expect(dialogTitle()).toBe('New journey');
    const [name, currency] = dialogInputs();
    expect(currency.value).toBe('EUR');
    type(name, '  Alps  ');
    type(currency, 'chf');
    await settle();
    dialogButton('Create')!.click();
    await settle();

    const journeys = stored().journeys;
    expect(journeys.map((entry) => entry.name)).toEqual(['Alps', 'Older']);
    expect(journeys[0].currency).toBe('CHF');
    expect(router.currentRoute.value.path).toBe(`/journeys/${journeys[0].id}`);
  });

  it('refuses an empty name, a long name and a currency that is not three letters', async () => {
    await render();
    buttonNamed('New journey')!.click();
    await settle();
    const [name, currency] = dialogInputs();

    dialogButton('Create')!.click();
    await settle();
    expect(document.querySelector('.v-overlay--active')?.textContent).toContain('This field is required.');

    type(name, 'a'.repeat(61));
    type(currency, 'EU');
    await settle();
    dialogButton('Create')!.click();
    await settle();
    const text = document.querySelector('.v-overlay--active')?.textContent;
    expect(text).toContain('Enter at most 60 characters.');
    expect(text).toContain('Enter a three-letter currency code, such as EUR.');
    expect(stored()).toBeNull();

    dialogButton('Cancel')!.click();
    await settle();
    expect(document.activeElement).toBe(buttonNamed('New journey'));
  });

  it('says My journeys is full at 20 journeys and opens no dialog', async () => {
    seed({ journeys: Array.from({ length: 20 }, (_, index) => named(`j${index}`, `Journey ${index}`)) });
    await render();

    buttonNamed('New journey')!.click();
    await settle();

    expect(dialogTitle()).toBeFalsy();
    expect(status()).toBe('My journeys is full (20 journeys). Delete a journey first.');
  });

  it('renames a journey in "Edit journey" and returns focus to its Rename button', async () => {
    seed({ journeys: [named('j1', 'Alps')] });
    await render();

    buttonNamed('Rename Alps')!.click();
    await settle();
    expect(dialogTitle()).toBe('Edit journey');
    type(dialogInputs()[0], 'Dolomites');
    await settle();
    dialogButton('Save')!.click();
    await settle();

    expect(stored().journeys[0].name).toBe('Dolomites');
    expect(document.activeElement).toBe(buttonNamed('Rename Dolomites'));
  });

  it('deletes a journey after asking, then focuses the next, the previous, then the heading', async () => {
    seed({ journeys: [named('j1', 'One'), named('j2', 'Two'), named('j3', 'Three')] });
    const { wrapper } = await render();

    buttonNamed('Delete Two')!.click();
    await settle();
    expect(dialogTitle()).toBe('Delete journey?');
    expect(document.querySelector('.v-overlay--active')?.textContent).toContain(
      'Delete Two? Its stays, sections and rides are removed from this device.',
    );
    dialogButton('No')!.click();
    await settle();
    expect(stored().journeys).toHaveLength(3);
    expect(document.activeElement).toBe(buttonNamed('Delete Two'));

    buttonNamed('Delete Two')!.click();
    await settle();
    dialogButton('Yes')!.click();
    await settle();
    expect(stored().journeys.map((entry) => entry.id)).toEqual(['j1', 'j3']);
    expect(document.activeElement).toBe(buttonNamed('Rename Three'));

    buttonNamed('Delete Three')!.click();
    await settle();
    dialogButton('Yes')!.click();
    await settle();
    expect(document.activeElement).toBe(buttonNamed('Rename One'));

    buttonNamed('Delete One')!.click();
    await settle();
    dialogButton('Yes')!.click();
    await settle();
    expect(document.activeElement).toBe(wrapper.get('h1').element);
  });

  it('shows journeys of a newer version without letting them be changed', async () => {
    seed({ version: 2, journeys: [named('j1', 'Alps')] });
    const { wrapper } = await render();

    expect(wrapper.text()).toContain(
      'These journeys were saved by a newer version of hop! and cannot be changed here.',
    );
    expect(wrapper.get('.read-only-notice').attributes('aria-live')).toBe('polite');
    expect(wrapper.find('.read-only-notice [role="alert"]').exists()).toBe(false);
    expect(buttonNamed('New journey')?.disabled).toBe(true);
    expect(buttonNamed('Rename Alps')?.disabled).toBe(true);
    expect(buttonNamed('Delete Alps')?.disabled).toBe(true);
  });

  it('reads "Moja potovanja" and "Novo potovanje" in Slovenian', async () => {
    const { wrapper } = await mountApp(Page, { route: '/journeys', locale: 'sl' });
    await settle();

    expect(wrapper.get('h1').text()).toBe('Moja potovanja');
    expect(buttonNamed('Novo potovanje')).toBeDefined();
  });
});
