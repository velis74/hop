import { nextTick } from 'vue';

const TABBABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Tab stops inside `root`, in document order, without those in an inert or hidden part. A radio group counts once
 * (its checked radio, else its first), as the browser counts it.
 */
export function tabStops(root: HTMLElement): HTMLElement[] {
  const seenGroups = new Set<string>();
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((element) => {
    if (element.closest('[inert], [hidden], .d-none')) return false;
    if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || !element.name) return true;
    if (seenGroups.has(element.name)) return false;
    const group = root.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(element.name)}"]`);
    const stop = [...group].find((radio) => radio.checked) ?? group[0];
    if (element !== stop) return false;
    seenGroups.add(element.name);
    return true;
  });
}

/** Wraps Tab and Shift+Tab at the first and last tab stop of `root`, so that focus stays inside a dialog. */
export function keepFocusInside(event: KeyboardEvent, root: HTMLElement): void {
  const stops = tabStops(root);
  if (stops.length === 0) return;
  const index = stops.findIndex((element) => element === document.activeElement);
  if (event.shiftKey && index <= 0) {
    event.preventDefault();
    stops[stops.length - 1].focus();
  } else if (!event.shiftKey && (index === -1 || index === stops.length - 1)) {
    event.preventDefault();
    stops[0].focus();
  }
}

/** Focuses the first element matching `selector` inside the dialog titled `titleId`, once Vuetify has rendered it. */
export async function focusInDialog(titleId: string, selector: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await nextTick();
    const marked = document.querySelector<HTMLElement>(`[aria-labelledby="${titleId}"] ${selector}`);
    const target =
      marked && !(marked instanceof HTMLInputElement)
        ? (marked.querySelector<HTMLElement>('input:not([type="hidden"])') ?? marked)
        : marked;
    if (target) {
      target.focus();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/**
 * Keyboard of an open dialog, bound to its `keydown`: Escape calls `close`, Enter on a button presses only that button
 * (not also the dialog's default action), and Tab stays inside the dialog.
 */
export function onDialogKeydown(event: KeyboardEvent, open: boolean, close: () => void): void {
  if (!open) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
  } else if (event.key === 'Enter' && (event.target as HTMLElement).closest('button')) {
    event.stopPropagation();
  } else if (event.key === 'Tab') {
    const root = event.currentTarget as HTMLElement;
    keepFocusInside(event, root.querySelector<HTMLElement>('.v-overlay__content') ?? root);
  }
}
