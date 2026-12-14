import { ModalView } from '@dynamicforms/vuetify-modal-form-kit';
import { config } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';

import PlaceSearch from '../components/place-search.vue';
import { pageTitle } from '../composables/page-title';
import { connection, exampleValue, journey, PLACES, ride, stay } from '../journeys/test-data';
import { type Journey, JOURNEYS_KEY, type StoredJourneys } from '../journeys/types';
import { flushPromises, mountApp, TEXT_INPUT } from '../test-utils';

import MyJourneyPage from './my-journey-page.vue';

// Attributes reach the alert element through VAlert's transition; the test-utils transition stub keeps them on itself.
config.global.stubs = { ...config.global.stubs, transition: false };

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

const Page = defineComponent({ render: () => h('div', [h(MyJourneyPage), h(ModalView)]) });

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await wait(20);
    await flushPromises();
  }
}

function seed(value: StoredJourneys): void {
  window.localStorage.setItem(JOURNEYS_KEY, JSON.stringify(value));
}

function seedJourney(value: Journey, version = 1): void {
  seed({ version, activeJourneyId: null, journeys: [value] });
}

function stored(): StoredJourneys {
  return JSON.parse(window.localStorage.getItem(JOURNEYS_KEY) ?? 'null');
}

async function render(id = 'j1') {
  const mounted = await mountApp(Page, { route: `/journeys/${id}` });
  await settle();
  return mounted;
}

function buttonNamed(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button, a')].find(
    (button) => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === name,
  ) as HTMLButtonElement | undefined;
}

function group(name: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role="group"]')].find(
    (element) => element.getAttribute('aria-label') === name,
  );
}

function dialogTitle(): string | null | undefined {
  const dialog = document.querySelector<HTMLElement>(
    '.v-overlay--active[aria-labelledby], .v-overlay--active [aria-labelledby]',
  );
  return dialog && document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent;
}

function dialogText(): string {
  return document.querySelector('.v-overlay--active')?.textContent ?? '';
}

function dialogButton(text: string): HTMLButtonElement | undefined {
  const overlay = document.querySelector('.v-overlay--active');
  return [...(overlay?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (button) => button.textContent?.trim() === text,
  );
}

function status(): string {
  return document.querySelector('.my-journey-status')?.textContent?.trim() ?? '';
}

/** The element focused when the status next shows a text. */
function focusAtNextStatus(): () => Element | null {
  const element = document.querySelector('.my-journey-status')!;
  let focused: Element | null = null;
  const observer = new MutationObserver(() => {
    if (!element.textContent?.trim()) return;
    focused = document.activeElement;
    observer.disconnect();
  });
  observer.observe(element, { childList: true, characterData: true, subtree: true });
  return () => focused;
}

describe('MyJourneyPage', () => {
  it('says when the journey is not on this device', async () => {
    seed(exampleValue());
    const { wrapper } = await render('nope');

    expect(wrapper.get('h1').text()).toBe('Journey not found');
    expect(wrapper.text()).toContain('This journey is not on this device.');
    expect(wrapper.get('a').text()).toBe('My journeys');
    expect(pageTitle.value).toBe('Journey not found');
  });

  it('shows the journey with its buttons, stays, sections, alternatives and unclassified connections', async () => {
    seed(exampleValue());
    const { wrapper } = await render();

    expect(wrapper.get('h1').text()).toBe('Ljubljana – Bled');
    expect(pageTitle.value).toBe('Ljubljana – Bled');
    for (const name of ['Edit journey', 'Delete journey', 'Start journey', 'Report']) {
      expect(buttonNamed(name), name).toBeDefined();
    }
    expect(buttonNamed('Report')?.getAttribute('href')).toBe('/journeys/j1/report');
    expect(wrapper.find('[role="status"]').exists()).toBe(true);

    const list = wrapper.get('ol[aria-label="Stays and sections"]');
    expect(list.findAll(':scope > li')).toHaveLength(7);
    const kranj = group('Stay 2: Kranj')!;
    expect(kranj.querySelector('h2')?.textContent?.trim()).toBe('2. Kranj');
    expect(kranj.textContent).toContain('08:40');
    expect(kranj.textContent).toContain('1 night');
    expect(kranj.textContent).toContain('Old town');
    expect(kranj.textContent).not.toContain('Nearest stop');
    expect(group('Stay 1: Ljubljana')?.textContent).not.toContain('Arrives');
    expect(group('Stay 4: Bled')?.textContent).toContain('Nearest stop: Bled');
    expect(group('Stay 4: Bled')?.textContent).not.toContain('Departs');
    expect(buttonNamed('Move up Ljubljana')?.disabled).toBe(true);
    expect(buttonNamed('Skip Ljubljana')?.disabled).toBe(true);
    expect(buttonNamed('Move down Bled')?.disabled).toBe(true);
    expect(buttonNamed('Skip Kranj')?.textContent?.trim()).toBe('Skip');

    const first = group('Section 1: Ljubljana to Kranj')!;
    expect(first.querySelector('h3')?.textContent?.trim()).toBe('Ljubljana to Kranj');
    const rides = first.querySelector('ul[aria-label="Rides of Ljubljana to Kranj"]')!;
    expect(rides.textContent).toContain('Walk 40 m, 1 min');
    expect(rides.textContent).toContain('Train LPV 2418 to Jesenice');
    expect(rides.textContent).toContain('Platform 2');
    expect(first.textContent).toContain('No transfers');
    expect(buttonNamed('Plan and realisation of Train LPV 2418')).toBeDefined();
    expect(buttonNamed('Change transport of Ljubljana to Kranj')).toBeDefined();
    expect(buttonNamed('Remove transport of Ljubljana to Kranj')).toBeDefined();

    const second = group('Section 2: Kranj to Lesce-Bled')!;
    expect(second.textContent).toContain('Missing transport from Kranj to Lesce-Bled');
    expect(buttonNamed('Find a connection from Kranj to Lesce-Bled')?.textContent?.trim()).toBe('Find a connection');
    expect(buttonNamed('Mark as walk / hike / other transport from Kranj to Lesce-Bled')).toBeDefined();

    const third = group('Section 3: Lesce-Bled to Bled')!;
    expect(third.textContent).toContain('Walk');
    expect(third.textContent).toContain('Along the Sava');

    const alternative = group('Skip Kranj')!;
    expect(alternative.querySelector('h3')?.textContent?.trim()).toBe('Skip Kranj');
    expect(alternative.textContent).toContain('Leaves Ljubljana, rejoins at Lesce-Bled.');
    expect(alternative.textContent).toContain('Other transport: Car share');
    expect(buttonNamed('Apply Skip Kranj')).toBeDefined();
    expect(buttonNamed('Remove Skip Kranj')).toBeDefined();

    expect(wrapper.text()).toContain('Unclassified connections');
    expect(
      [...document.querySelectorAll('button')].some((button) =>
        button.getAttribute('aria-label')?.startsWith('Classify Lesce-Bled – Bled, '),
      ),
    ).toBe(true);
    expect(wrapper.find('section[aria-label="Line-up problems"]').exists()).toBe(false);
  });

  it('offers "Add to" and "Position" for the chosen route', async () => {
    seed(exampleValue());
    const { wrapper } = await render();

    const radios = wrapper
      .findAll('input[type="radio"]')
      .map((radio) => radio.element.closest('.v-radio')?.textContent);
    expect(radios).toEqual(['Main route', 'New alternative route', 'Skip Kranj']);
  });

  it('adds a chosen place at the best fit along the main route', async () => {
    seedJourney(journey([stay('ljubljana'), stay('lesce')]));
    const { wrapper } = await render();

    const { id, name, lat, lon } = PLACES.kranj;
    wrapper.findComponent(PlaceSearch).vm.$emit('choose', {
      name,
      kind: 'stop',
      lat,
      lon,
      timeZone: 'Europe/Ljubljana',
      stop: { id, name, lat, lon, modes: ['rail'], time_zone: 'Europe/Ljubljana' },
    });
    await settle();

    expect(stored().journeys[0].stays.map((entry) => entry.name)).toEqual(['Ljubljana', 'Kranj', 'Lesce-Bled']);
    expect(status()).toBe('Kranj added as stay 2.');
  });

  it('moves a stay down and keeps focus on a move button of the moved stay', async () => {
    seed(exampleValue());
    await render();

    const focusAtStatus = focusAtNextStatus();
    buttonNamed('Move down Lesce-Bled')!.click();
    await settle();

    expect(stored().journeys[0].stays.map((entry) => entry.name)).toEqual(['Ljubljana', 'Kranj', 'Bled', 'Lesce-Bled']);
    expect(status()).toContain('Lesce-Bled is now stay 4.');
    // The stay is now last, so "Move down" is disabled and focus goes to "Move up".
    expect(document.activeElement).toBe(buttonNamed('Move up Lesce-Bled'));
    // The status shows once focus has moved.
    expect(focusAtStatus()).toBe(buttonNamed('Move up Lesce-Bled'));
  });

  it('edits a stay in "Edit stay" and says it was saved', async () => {
    seed(exampleValue());
    await render();

    buttonNamed('Edit Kranj')!.click();
    await settle();
    expect(dialogTitle()).toBe('Edit stay');
    expect(dialogText()).toContain('Arrival');
    expect(dialogText()).toContain('Departure');
    const name = document.querySelector<HTMLInputElement>(`.v-overlay--active ${TEXT_INPUT}`)!;
    expect(name.value).toBe('Kranj');
    name.value = 'Kranj centre';
    name.dispatchEvent(new Event('input'));
    await settle();
    const focusAtStatus = focusAtNextStatus();
    dialogButton('Save')!.click();
    await settle();

    expect(stored().journeys[0].stays[1].name).toBe('Kranj centre');
    expect(status()).toBe('Kranj centre saved.');
    expect(document.activeElement).toBe(buttonNamed('Edit Kranj centre'));
    expect(focusAtStatus()).toBe(buttonNamed('Edit Kranj centre'));
  });

  it('leaves "Arrival" out of the first stay\'s dialog', async () => {
    seed(exampleValue());
    await render();

    buttonNamed('Edit Ljubljana')!.click();
    await settle();

    expect(dialogText()).not.toContain('Arrival');
    expect(dialogText()).toContain('Departure');
    dialogButton('Cancel')!.click();
    await settle();
    expect(stored().journeys[0].stays[0].name).toBe('Ljubljana');
  });

  it('says "Nights" above 365 is wrong instead of changing it', async () => {
    seed(exampleValue());
    await render();

    buttonNamed('Edit Kranj')!.click();
    await settle();
    const inputs = [...document.querySelectorAll<HTMLInputElement>(`.v-overlay--active ${TEXT_INPUT}`)];
    const nights = inputs.find((input) => input.closest('.v-input')?.textContent?.includes('Nights'))!;
    nights.focus();
    nights.value = '366';
    nights.dispatchEvent(new Event('input'));
    nights.blur();
    await settle();
    dialogButton('Save')!.click();
    await settle();

    expect(nights.value).toBe('366');
    expect(dialogText()).toContain('Enter a whole number from 0 to 365.');
    expect(stored().journeys[0].stays[1].nights).toBe(1);
  });

  it("removes a stay after asking and moves focus to the next stay's Edit", async () => {
    seed(exampleValue());
    await render();

    buttonNamed('Remove Lesce-Bled')!.click();
    await settle();
    expect(dialogTitle()).toBe('Remove stay?');
    expect(dialogText()).toContain('Remove Lesce-Bled from the journey?');
    dialogButton('Yes')!.click();
    await settle();

    expect(stored().journeys[0].stays.map((entry) => entry.name)).toEqual(['Ljubljana', 'Kranj', 'Bled']);
    expect(document.activeElement).toBe(buttonNamed('Edit Bled'));
  });

  it('says an alternative that skips the same stay already exists', async () => {
    seed(exampleValue());
    await render();

    buttonNamed('Skip Kranj')!.click();
    await settle();

    expect(status()).toBe('This alternative already exists.');
    expect(stored().journeys[0].alternatives).toHaveLength(1);
  });

  it('marks a section as a walk and then offers to change or remove its transport', async () => {
    seed(exampleValue());
    await render();

    buttonNamed('Mark as walk / hike / other transport from Kranj to Lesce-Bled')!.click();
    await settle();
    expect(dialogTitle()).toBe('Transport from Kranj to Lesce-Bled');
    expect(dialogText()).toContain('Walk');
    expect(dialogText()).toContain('Hike');
    expect(dialogText()).toContain('Other transport');
    dialogButton('Save')!.click();
    await settle();

    expect(stored().journeys[0].sections[1].transport).toEqual({
      kind: 'walk',
      description: null,
      departure: null,
      arrival: null,
    });
    expect(status()).toBe('Transport of Kranj to Lesce-Bled saved.');
    expect(group('Section 2: Kranj to Lesce-Bled')?.textContent).not.toContain('Missing transport');
    expect(document.activeElement).toBe(buttonNamed('Change transport of Kranj to Lesce-Bled'));

    buttonNamed('Change transport of Kranj to Lesce-Bled')!.click();
    await settle();
    const menu = document.querySelector<HTMLElement>('.v-overlay--active [role="menu"]');
    expect([...(menu?.querySelectorAll('[role="menuitem"]') ?? [])].map((item) => item.textContent?.trim())).toEqual([
      'Find a connection',
      'Mark as walk / hike / other transport',
    ]);
  });

  it('asks for a description of other transport', async () => {
    seed(exampleValue());
    await render();

    buttonNamed('Mark as walk / hike / other transport from Kranj to Lesce-Bled')!.click();
    await settle();
    const other = [...document.querySelectorAll<HTMLInputElement>('.v-overlay--active input[type="radio"]')].find(
      (radio) => radio.value === 'other',
    )!;
    other.click();
    await settle();
    dialogButton('Save')!.click();
    await settle();

    expect(dialogText()).toContain('This field is required.');
    expect(stored().journeys[0].sections[1].transport).toBeNull();
  });

  it('removes an alternative after asking and moves focus to the "Alternative routes" heading', async () => {
    seed(exampleValue());
    const { wrapper } = await render();

    buttonNamed('Remove Skip Kranj')!.click();
    await settle();
    expect(dialogTitle()).toBe('Remove alternative?');
    expect(dialogText()).toContain('Remove Skip Kranj? Its stays and sections are removed.');
    dialogButton('Yes')!.click();
    await settle();

    expect(stored().journeys[0].alternatives).toEqual([]);
    expect(status()).toBe('Alternative Skip Kranj removed.');
    expect(wrapper.text()).toContain('No alternative routes. Skip a stay or add a stay to an alternative route.');
    expect(document.activeElement?.textContent?.trim()).toBe('Alternative routes');
  });

  it('removes the transport of a section after asking and moves focus to its "Mark as" button', async () => {
    seed(exampleValue());
    await render();
    buttonNamed('Mark as walk / hike / other transport from Kranj to Lesce-Bled')!.click();
    await settle();
    dialogButton('Save')!.click();
    await settle();

    const focusAtStatus = focusAtNextStatus();
    buttonNamed('Remove transport of Kranj to Lesce-Bled')!.click();
    await settle();
    expect(dialogTitle()).toBe('Remove transport?');
    dialogButton('Yes')!.click();
    await settle();

    expect(stored().journeys[0].sections[1].transport).toBeNull();
    expect(document.activeElement).toBe(
      buttonNamed('Find a connection from Kranj to Lesce-Bled') ??
        buttonNamed('Mark as walk / hike / other transport from Kranj to Lesce-Bled'),
    );
    expect(focusAtStatus()).toBe(document.activeElement);
  });

  it('applies an alternative and moves focus to the stay after the skipped one', async () => {
    seed(exampleValue());
    await render();

    const focusAtStatus = focusAtNextStatus();
    document.querySelector<HTMLElement>('[data-alternative-apply]')!.click();
    await settle();

    expect(status()).toMatch(/^Skip Kranj applied\./u);
    expect(stored().journeys[0].stays.map((entry) => entry.name)).not.toContain('Kranj');
    expect(document.activeElement?.textContent).toContain('Lesce-Bled');
    expect(focusAtStatus()).toBe(document.activeElement);
  });

  it('removes an unclassified connection after asking and focuses the "Alternative routes" heading', async () => {
    seed(exampleValue());
    await render();

    const focusAtStatus = focusAtNextStatus();
    document.querySelector<HTMLElement>('[data-unclassified-remove="u1"]')!.click();
    await settle();
    expect(dialogTitle()).toBe('Remove connection?');
    dialogButton('Yes')!.click();
    await settle();

    expect(stored().journeys[0].unclassified).toEqual([]);
    expect(document.activeElement?.textContent?.trim()).toBe('Alternative routes');
    expect(focusAtStatus()).toBe(document.activeElement);
  });

  it('counts line-up problems at the top and shows each in its section', async () => {
    seedJourney(
      journey([stay('ljubljana'), stay('kranj')], [connection(ride('r1', 'lesce', 'kranj', '08:05', '08:35'))]),
    );
    const { wrapper } = await render();

    const region = wrapper.get('section[aria-label="Line-up problems"]');
    expect(region.attributes('aria-live')).toBeUndefined();
    expect(region.text()).toContain('This journey does not line up: 1 problem.');
    const note = group('Section 1: Ljubljana to Kranj')!.querySelector('[role="note"]');
    expect(note?.textContent?.trim()).toBe('Gap: the transport starts at Lesce-Bled, not at Ljubljana.');

    region.get('a').element.click();
    await settle();
    expect(document.activeElement?.textContent?.trim()).toBe('Ljubljana to Kranj');
  });

  it('shows journeys of a newer version without letting them be changed', async () => {
    seed({ ...exampleValue(), version: 2 });
    const { wrapper } = await render();

    expect(wrapper.text()).toContain(
      'These journeys were saved by a newer version of hop! and cannot be changed here.',
    );
    expect(wrapper.get('.read-only-notice').attributes('aria-live')).toBe('polite');
    expect(wrapper.find('.read-only-notice [role="alert"]').exists()).toBe(false);
    for (const name of [
      'Edit journey',
      'Delete journey',
      'Start journey',
      'Edit Kranj',
      'Apply Skip Kranj',
      'Plan and realisation of Train LPV 2418',
    ]) {
      expect(buttonNamed(name)?.disabled, name).toBe(true);
    }
  });

  it('deletes the journey after asking and opens My journeys', async () => {
    seed(exampleValue());
    const { router } = await render();

    buttonNamed('Delete journey')!.click();
    await settle();
    expect(dialogTitle()).toBe('Delete journey?');
    dialogButton('Yes')!.click();
    await settle();

    expect(stored().journeys).toEqual([]);
    expect(router.currentRoute.value.path).toBe('/journeys');
  });
});
