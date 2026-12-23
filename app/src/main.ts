// Vuetify's styles come first: they declare the order of its cascade layers before any component's styles load.
import 'vuetify/styles';
import { translateStrings as translateFilteringStrings } from '@dynamicforms/filtering/translatable';
import { DynamicFormsVueGrid, translateStrings as translateGridStrings } from '@dynamicforms/vue-grid';
import { DynamicFormsInputs, translateStrings as translateInputsStrings } from '@dynamicforms/vuetify-inputs';
import {
  DynamicFormsModalFormKit,
  translateStrings as translateModalStrings,
} from '@dynamicforms/vuetify-modal-form-kit';
import { createPinia } from 'pinia';
import icons from 'virtual:cached-icons';
import { createApp } from 'vue';
import { provideIcons } from 'vue-cached-icon';
import { createVuetify } from 'vuetify';

import App from './app.vue';
import OperatorName from './components/operator-name.vue';
import SaveJourneyButtons from './components/save-journey-buttons.vue';
import SaveRouteButton from './components/save-route-button.vue';
import TakeRideButton from './components/take-ride-button.vue';
import TransitScene from './components/transit-scene.vue';
import i18n, { VUETIFY_MESSAGES } from './i18n';
import { ICONS } from './icons';
import router from './router';
import { storedTheme } from './stores/preferences';
import { DARK_THEME, LIGHT_THEME } from './theme';

import '@dynamicforms/vuetify-inputs/styles.css';
import '@dynamicforms/vue-grid/styles.css';
import './styles/app.css';

translateInputsStrings(i18n.global.t, 'inputs');
translateModalStrings(i18n.global.t, 'modal');
translateGridStrings(i18n.global.t, 'grid');
translateFilteringStrings(i18n.global.t, 'filtering');
provideIcons(icons);

const vuetify = createVuetify({
  // The stored choice applies before the first render; app.vue follows later changes.
  theme: { defaultTheme: storedTheme(), themes: { light: LIGHT_THEME, dark: DARK_THEME } },
  // Vuetify's own strings; app.vue keeps the locale in step with vue-i18n.
  locale: { locale: i18n.global.locale.value, fallback: 'en', messages: VUETIFY_MESSAGES },
  icons: ICONS,
});

createApp(App)
  .use(vuetify)
  .use(createPinia())
  .use(router)
  .use(i18n)
  .use(DynamicFormsInputs, {
    registerComponents: true,
    registerVuetifyComponents: true,
    // Validator and server error codes (`<namespace>.<code>`) are translated from `errors.<namespace>.<code>`.
    errorText: (error) => {
      const key = `errors.${error.code}`;
      return error.code && i18n.global.te(key) ? i18n.global.t(key, { ...error.params }) : undefined;
    },
  })
  .use(DynamicFormsModalFormKit, { registerComponents: true, registerVuetifyComponents: true })
  .use(DynamicFormsVueGrid, { registerComponents: true })
  // Grid cell content names these components.
  .component('TransitScene', TransitScene)
  .component('OperatorName', OperatorName)
  .component('SaveRouteButton', SaveRouteButton)
  .component('SaveJourneyButtons', SaveJourneyButtons)
  .component('TakeRideButton', TakeRideButton)
  .mount('#app');
