import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import type i18nInstance from '../i18n';

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

type Router = (typeof import('./index'))['default'];

let router: Router;
let i18n: typeof i18nInstance;
let main: HTMLElement;

/** Navigates as a link click does and waits for the title and focus to follow. */
async function go(location: string): Promise<void> {
  await router.push(location);
  await nextTick();
  await nextTick();
}

describe('router', () => {
  beforeEach(async () => {
    vi.resetModules();
    window.history.replaceState(null, '', '/');
    ({ default: router } = await import('./index'));
    ({ default: i18n } = await import('../i18n'));
    i18n.global.locale.value = 'en';
    main = document.createElement('main');
    main.id = 'main-content';
    main.tabIndex = -1;
    document.body.appendChild(main);
  });

  it.each([
    ['/', 'Overview – hop!'],
    ['/departures', 'Departures – hop!'],
    ['/login', 'Log in – hop!'],
    ['/signup', 'Create an account – hop!'],
    ['/settings', 'Settings – hop!'],
  ])('titles the document of %s', async (path, title) => {
    await go(path);

    expect(document.title).toBe(title);
    expect(window.location.pathname).toBe(path);
  });

  it('leaves focus alone when the app opens', async () => {
    await go('/settings');

    expect(document.activeElement).not.toBe(main);
  });

  it('moves focus to the main region on every later page change, so screen readers announce the new page', async () => {
    await go('/settings');

    await go('/login');
    expect(document.activeElement).toBe(main);

    main.blur();
    await go('/');
    expect(document.activeElement).toBe(main);
  });

  it('keeps focus where it is when only the query of the page changes', async () => {
    await go('/login');
    await go('/settings');
    main.blur();

    await go('/settings?tab=language');

    expect(document.activeElement).not.toBe(main);
  });

  it('retitles the document when the interface language changes', async () => {
    await go('/settings');

    i18n.global.locale.value = 'sl';
    await nextTick();

    expect(document.title).toBe('Nastavitve – hop!');
  });

  it('titles a page without its own title with the app name', async () => {
    router.addRoute({ path: '/untitled', component: { render: () => null } });

    await go('/untitled');

    expect(document.title).toBe('hop!');
  });

  it('keeps the title and focus when a navigation is cancelled', async () => {
    await go('/settings');
    const stop = router.beforeEach((to) => to.path !== '/login');

    await go('/login');
    stop();

    expect(router.currentRoute.value.path).toBe('/settings');
    expect(document.title).toBe('Settings – hop!');
    expect(document.activeElement).not.toBe(main);
  });

  it.each([
    ['/departures/ride/trip-1', 'Ride details – hop!'],
    ['/departures/journey', 'Journey details – hop!'],
  ])('titles the details at %s', async (path, title) => {
    await go(path);

    expect(document.title).toBe(title);
  });

  it.each([
    ['/ride/trip-1?from=s2#map', '/departures/ride/trip-1?from=s2#map', 'ride'],
    ['/journey?id=it-1', '/departures/journey?id=it-1', 'journey'],
    ['/plan/ride/trip-1?from=s2#map', '/departures/ride/trip-1?from=s2#map', 'ride'],
    ['/plan/journey?id=it-1&journey=j1&section=x1', '/departures/journey?id=it-1&journey=j1&section=x1', 'journey'],
    ['/plan?journey=j1&section=x1#top', '/departures?journey=j1&section=x1#top', 'departures'],
  ])('redirects the old address %s with its query and hash', async (path, target, name) => {
    await go(path);

    expect(router.currentRoute.value.fullPath).toBe(target);
    expect(router.currentRoute.value.name).toBe(name);
  });

  it.each([
    ['/departures', '/departures/ride/trip-1'],
    ['/departures', '/departures/journey'],
  ])('leaves focus to the page %s when it changes between its list and its details %s', async (list, details) => {
    await go('/settings');
    await go(list);
    main.blur();

    await go(details);
    expect(document.activeElement).not.toBe(main);

    await go(list);
    expect(document.activeElement).not.toBe(main);
  });

  it('moves focus to the main region between Overview and Departures', async () => {
    await go('/settings');
    await go('/');
    main.blur();

    await go('/departures');
    expect(document.activeElement).toBe(main);

    main.blur();
    await go('/');
    expect(document.activeElement).toBe(main);
  });

  it('titles My journeys', async () => {
    await go('/journeys');

    expect(document.title).toBe('My journeys – hop!');
  });

  it('titles a journey page with the title the page sets, and follows a change of it', async () => {
    const { pageTitle } = await import('../composables/page-title');
    pageTitle.value = 'Ljubljana – Bled';

    await go('/journeys/j1');
    expect(document.title).toBe('Ljubljana – Bled – hop!');

    pageTitle.value = 'Bled';
    await nextTick();
    expect(document.title).toBe('Bled – hop!');

    pageTitle.value = null;
    await nextTick();
    expect(document.title).toBe('hop!');
  });
});
