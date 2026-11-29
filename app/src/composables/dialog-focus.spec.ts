import { afterEach, describe, expect, it } from 'vitest';

import { keepFocusInside, tabStops } from './dialog-focus';

function dialog(): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = `
    <input id="first">
    <button id="hidden" class="d-none">Hidden</button>
    <button id="disabled" disabled>Disabled</button>
    <span tabindex="-1">Heading</span>
    <button id="last">Last</button>`;
  document.body.appendChild(root);
  return root;
}

function tab(root: HTMLElement, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });
  keepFocusInside(event, root);
  return event;
}

describe('dialog focus', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('lists the tab stops that are shown and enabled', () => {
    expect(tabStops(dialog()).map((element) => element.id)).toEqual(['first', 'last']);
  });

  it('wraps Tab from the last stop to the first and Shift+Tab from the first to the last', () => {
    const root = dialog();
    root.querySelector<HTMLElement>('#last')?.focus();
    expect(tab(root).defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('first');

    expect(tab(root, true).defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('last');
  });

  it('leaves Tab between inner stops to the browser', () => {
    const root = dialog();
    root.querySelector<HTMLElement>('#first')?.focus();
    expect(tab(root).defaultPrevented).toBe(false);
    expect(document.activeElement?.id).toBe('first');
  });

  it('brings focus from outside the dialog to its first stop', () => {
    const root = dialog();
    expect(tab(root).defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('first');
  });

  it('counts a radio group once, at its checked radio', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <input type="radio" name="mode" id="simple">
      <input type="radio" name="mode" id="lively" checked>
      <button id="continue">Continue</button>`;
    document.body.appendChild(root);
    expect(tabStops(root).map((element) => element.id)).toEqual(['lively', 'continue']);
  });
});
