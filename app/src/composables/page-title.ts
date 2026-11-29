import { onBeforeUnmount, ref, watchEffect } from 'vue';

/** The title of the page shown, for a route whose title depends on its data (`meta.dynamicTitle`). */
export const pageTitle = ref<string | null>(null);

/** Sets the page title to `title()` while the calling component is mounted; the document title follows it. */
export function usePageTitle(title: () => string): void {
  const stop = watchEffect(() => {
    pageTitle.value = title();
  });
  onBeforeUnmount(() => {
    stop();
    pageTitle.value = null;
  });
}
