/// <reference types="vite/client" />
/// <reference types="vue-cached-icon/vite/client" />

/** `HOP_API_URL` at build time: the API server of the native app. */
declare const __HOP_API_URL__: string;

declare module '*.vue' {
  import type { DefineComponent } from 'vue';

  const component: DefineComponent<object, object, unknown>;
  export default component;
}

/** A message file in Serbian Latin script, transliterated at build time from the Cyrillic file. */
declare module '*.json?latin' {
  const messages: Record<string, unknown>;
  export default messages;
}
