import { ModalView } from '@dynamicforms/vuetify-modal-form-kit';
import { config } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';

import { ROUTES_KEY } from '../stores/routes';
import { flushPromises, mountApp, TEXT_INPUT } from '../test-utils';

import RoutesPage from './routes-page.vue';

// Attributes reach the alert element through VAlert's transition; the test-utils transition stub keeps them on itself.
config.global.stubs = { ...config.global.stubs, transition: false };

const LJUBLJANA = { id: 'ijpp_1122804', name: 'Ljubljana', lat: 46.058509, lon: 14.512924, modes: ['rail', 'bus'] };
const KRANJ = { id: 'ijpp_1122811', name: 'Kranj', lat: 46.238955, lon: 14.348073, modes: ['rail'] };
const LESCE = { id: 'ijpp_1122816', name: 'Lesce-Bled', lat: 46.360324, lon: 14.157865, modes: ['rail'] };
const JESENICE = { id: 'ijpp_1122836', name: 'Jesenice', lat: 46.436127, lon: 14.053726, modes: ['rail', 'bus'] };

const R2 = { id: 'r2', name: 'Kranj – Lesce-Bled', from: KRANJ, to: LESCE };
const R3 = { id: 'r3', name: 'Lesce-Bled – Jesenice', from: LESCE, to: JESENICE };
const R6 = { id: 'r6', name: 'Commute', from: LJUBLJANA, to: KRANJ };

const Page = defineComponent({ render: () => h('div', [h(RoutesPage), h(ModalView)]) });

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await wait(20);
    await flushPromises();
  }
}

function seed(routes: object[], version = 1): void {
  window.localStorage.setItem(ROUTES_KEY, JSON.stringify({ version, routes }));
}

function stored() {
  return JSON.parse(window.localStorage.getItem(ROUTES_KEY) ?? 'null');
}

async function render() {
  const { wrapper } = await mountApp(Page, { route: '/routes' });
  await settle();
  return wrapper;
}

function buttonNamed(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === name,
  );
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.v-overlay--active .v-card, .v-overlay--active [role="dialog"]');
}

/** The open dialog element that carries its accessible name. */
const LABELLED_DIALOG = '.v-overlay--active[aria-labelledby], .v-overlay--active [aria-labelledby]';

function dialogButton(text: string): HTMLButtonElement | undefined {
  const overlay = document.querySelector('.v-overlay--active');
  return [...(overlay?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (button) => button.textContent?.trim() === text,
  );
}

describe('RoutesPage', () => {
  it('says how to save a route when there is none', async () => {
    const wrapper = await render();
    expect(wrapper.get('h1').text()).toBe('My routes');
    expect(wrapper.text()).toContain('No saved routes yet. Choose From and To in the planner and press Save route.');
    expect(wrapper.find('ul').exists()).toBe(false);
  });

  it('lists the routes with their names, the stops of a named route and the buttons', async () => {
    seed([R6, R2]);
    const wrapper = await render();
    const list = wrapper.get('ul[aria-label="My routes"]');
    const items = list.findAll('li');
    expect(items).toHaveLength(2);
    expect(items[0].get('.routes-item-name').text()).toBe('Commute');
    expect(items[0].get('.routes-item-stops').text()).toBe('Ljubljana – Kranj');
    expect(items[1].get('.routes-item-name').text()).toBe('Kranj – Lesce-Bled');
    expect(items[1].find('.routes-item-stops').exists()).toBe(false);
    expect(buttonNamed('Rename Commute')).toBeDefined();
    expect(buttonNamed('Remove Commute')).toBeDefined();
    expect(buttonNamed('Rename Kranj – Lesce-Bled')).toBeDefined();
  });

  it('renames a route in a dialog and returns focus to its button', async () => {
    seed([R6]);
    await render();
    buttonNamed('Rename Commute')!.click();
    await settle();
    expect(dialog()?.textContent).toContain('Rename route');
    const input = document.querySelector<HTMLInputElement>(`.v-overlay--active ${TEXT_INPUT}`)!;
    expect(input.value).toBe('Commute');
    input.value = '  Work  ';
    input.dispatchEvent(new Event('input'));
    await settle();
    dialogButton('Save')!.click();
    await settle();
    expect(stored().routes[0].name).toBe('Work');
    expect(document.activeElement).toBe(buttonNamed('Rename Work'));
  });

  it('keeps the dialog open for an empty name and changes nothing on Cancel', async () => {
    seed([R6]);
    await render();
    buttonNamed('Rename Commute')!.click();
    await settle();
    const input = document.querySelector<HTMLInputElement>(`.v-overlay--active ${TEXT_INPUT}`)!;
    input.value = '   ';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await settle();
    dialogButton('Save')?.click();
    await settle();
    expect(document.querySelector(`.v-overlay--active ${TEXT_INPUT}`)).not.toBeNull();
    dialogButton('Cancel')!.click();
    await settle();
    expect(stored().routes[0].name).toBe('Commute');
    expect(document.activeElement).toBe(buttonNamed('Rename Commute'));
  });

  it('removes a route after asking and moves focus to the next route', async () => {
    seed([R6, R2, R3]);
    const wrapper = await render();
    buttonNamed('Remove Kranj – Lesce-Bled')!.click();
    await settle();
    expect(dialog()?.textContent).toContain('Remove Kranj – Lesce-Bled from My routes?');
    dialogButton('No')!.click();
    await settle();
    expect(stored().routes).toHaveLength(3);

    buttonNamed('Remove Kranj – Lesce-Bled')!.click();
    await settle();
    dialogButton('Yes')!.click();
    await settle();
    expect(stored().routes.map((route: { id: string }) => route.id)).toEqual(['r6', 'r3']);
    expect(wrapper.findAll('li')).toHaveLength(2);
    expect(document.activeElement).toBe(buttonNamed('Rename Lesce-Bled – Jesenice'));
  });

  it('moves focus to the previous route, and to the heading after the last', async () => {
    seed([R6, R2]);
    const wrapper = await render();
    buttonNamed('Remove Kranj – Lesce-Bled')!.click();
    await settle();
    dialogButton('Yes')!.click();
    await settle();
    expect(document.activeElement).toBe(buttonNamed('Rename Commute'));

    buttonNamed('Remove Commute')!.click();
    await settle();
    dialogButton('Yes')!.click();
    await settle();
    expect(document.activeElement).toBe(wrapper.get('h1').element);
    expect(wrapper.text()).toContain('No saved routes yet.');
  });

  it('names each dialog by its title and focuses its first control', async () => {
    seed([R6]);
    await render();
    buttonNamed('Rename Commute')!.click();
    await settle();
    const renameDialog = document.querySelector<HTMLElement>(LABELLED_DIALOG)!;
    expect(document.getElementById(renameDialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Rename route');
    expect(document.activeElement).toBe(renameDialog.querySelector(TEXT_INPUT));
    dialogButton('Cancel')!.click();
    await settle();

    buttonNamed('Remove Commute')!.click();
    await settle();
    const removeDialog = document.querySelector<HTMLElement>(LABELLED_DIALOG)!;
    expect(document.getElementById(removeDialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Remove route?');
    expect(document.getElementById(removeDialog.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Remove Commute from My routes?',
    );
    expect(document.activeElement).toBe(dialogButton('No'));
  });

  it('measures the 60-character limit on the trimmed name', async () => {
    seed([R6]);
    await render();
    buttonNamed('Rename Commute')!.click();
    await settle();
    const input = document.querySelector<HTMLInputElement>(`.v-overlay--active ${TEXT_INPUT}`)!;
    input.value = `x${'y'.repeat(60)}`;
    input.dispatchEvent(new Event('input'));
    await settle();
    dialogButton('Save')!.click();
    await settle();
    expect(stored().routes[0].name).toBe('Commute');

    input.value = `  ${'y'.repeat(60)}  `;
    input.dispatchEvent(new Event('input'));
    await settle();
    dialogButton('Save')!.click();
    await settle();
    expect(stored().routes[0].name).toBe('y'.repeat(60));
  });

  it('shows routes of a newer version without letting them change', async () => {
    seed([R6], 2);
    const wrapper = await render();
    expect(wrapper.text()).toContain('These routes were saved by a newer version of hop! and cannot be changed here.');
    expect(wrapper.get('.read-only-notice').attributes('aria-live')).toBe('polite');
    expect(wrapper.find('.read-only-notice [role="alert"]').exists()).toBe(false);
    expect(buttonNamed('Rename Commute')!.disabled).toBe(true);
    expect(buttonNamed('Remove Commute')!.disabled).toBe(true);
  });

  it('follows a change made in another tab', async () => {
    const wrapper = await render();
    seed([R6]);
    window.dispatchEvent(new StorageEvent('storage', { key: ROUTES_KEY }));
    await settle();
    expect(wrapper.findAll('li')).toHaveLength(1);
  });
});
