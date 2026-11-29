import { nextTick, ref, watch } from 'vue';

/** Waits until the browser has painted the change, so an element shown or hidden by it can be focused. */
export async function afterRender(): Promise<void> {
  await nextTick();
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

/** Focuses `element` if it is still on the page; false otherwise. */
export function focusIfPresent(element: HTMLElement | null | undefined): boolean {
  if (!element?.isConnected) return false;
  element.focus();
  return document.activeElement === element;
}

/**
 * A dialog that answers a promise: `start()` opens it and resolves with what `finish(value)` gave, or null when it was
 * closed otherwise (Cancel, Escape). The promise resolves once focus is back on `returnTo` (default: the element
 * focused at `start()`), so the caller can move focus elsewhere after a change.
 */
export function useDialogPromise<R>() {
  const open = ref(false);
  let resolver: ((value: R | null) => void) | null = null;
  let opener: HTMLElement | null = null;
  let result: R | null = null;

  function start(returnTo?: HTMLElement | null): Promise<R | null> {
    resolver?.(null);
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    opener = returnTo ?? (focused === document.body ? null : focused);
    result = null;
    open.value = true;
    return new Promise((resolve) => {
      resolver = resolve;
    });
  }

  function finish(value: R | null): void {
    result = value;
    open.value = false;
  }

  watch(open, async (isOpen) => {
    if (isOpen || !resolver) return;
    const resolve = resolver;
    resolver = null;
    await afterRender();
    focusIfPresent(opener);
    resolve(result);
  });

  return { open, start, finish };
}

/** The text of a status message (`role="status"`): emptied first, so a repeated message is announced again. */
export function useStatusMessage() {
  const message = ref('');
  function show(text: string): void {
    message.value = '';
    void nextTick(() => {
      message.value = text;
    });
  }
  return { message, show };
}
