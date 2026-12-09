<template>
  <v-container class="settings-page">
    <h1 class="text-headline-large mb-6">{{ t('pages.settings.title') }}</h1>
    <experience-choice v-model="experience" />
    <theme-choice v-model="theme" class="mt-6" />
    <df-select
      v-model="locale"
      class="mt-6"
      :label="t('settings.language')"
      :choices="languageChoices"
      :allow-null="false"
    />
    <fieldset class="settings-fieldset mb-4" aria-describedby="nearby-modes-hint">
      <legend class="text-body-large">{{ t('settings.nearbyLegend') }}</legend>
      <p id="nearby-modes-hint" class="text-body-medium text-medium-emphasis">
        {{ t('settings.nearbyHint') }}
      </p>
      <df-checkbox
        v-for="mode in TRANSPORT_MODES"
        :key="mode"
        :model-value="preferences.nearbyModes.includes(mode)"
        :label="t(`settings.nearbyModes.${mode}`)"
        @update:model-value="toggleNearbyMode(mode, $event)"
      />
    </fieldset>
    <fieldset class="settings-fieldset mb-4" aria-describedby="route-radius-hint">
      <legend id="route-radius-legend" class="text-body-large">
        {{ t('settings.routeRadiusLegend') }}
      </legend>
      <p id="route-radius-hint" class="text-body-medium text-medium-emphasis">
        {{ t('settings.routeRadiusHint') }}
      </p>
      <v-radio-group
        :model-value="preferences.routeRadius"
        aria-labelledby="route-radius-legend"
        hide-details
        @update:model-value="(value: RouteRadius | null) => value && preferences.setRouteRadius(value)"
      >
        <v-radio
          v-for="radius in ROUTE_RADII"
          :key="radius"
          :value="radius"
          :label="
            radius === 'nearest' ? t('settings.routeRadius.nearest') : t('settings.routeRadius.within', { km: radius })
          "
        />
      </v-radio-group>
    </fieldset>
    <fieldset
      ref="reminderFieldset"
      class="settings-fieldset mb-4"
      tabindex="-1"
      :aria-describedby="
        defaultsReadOnly ? 'reminder-defaults-hint reminder-defaults-read-only' : 'reminder-defaults-hint'
      "
    >
      <legend class="text-body-large">
        {{ t('settings.reminders.legend') }}
      </legend>
      <p id="reminder-defaults-hint" class="text-body-medium text-medium-emphasis">
        {{ t('settings.reminders.hint') }}
      </p>
      <p v-if="defaultsReadOnly" id="reminder-defaults-read-only" class="text-body-medium">
        {{ t('reminders.notices.readOnly') }}
      </p>
      <reminder-settings-fields :fields="reminderFields" />
      <p v-if="defaultsNoRoom" role="alert" class="text-error font-weight-medium">
        {{ t('reminders.errors.noRoom') }}
      </p>
      <reminder-location-notice @stopped="reminderFieldset?.focus()" />
    </fieldset>
    <fieldset class="settings-fieldset mb-4" aria-describedby="favourite-operators-hint">
      <legend class="text-body-large">
        {{ t('settings.favouritesLegend') }}
      </legend>
      <p id="favourite-operators-hint" class="text-body-medium text-medium-emphasis">
        {{ t('settings.favouritesHint') }}
      </p>
      <p v-if="operatorsState === 'loading'" class="text-body-medium">
        {{ t('settings.operatorsLoading') }}
      </p>
      <v-alert v-else-if="operatorsState === 'failed'" type="warning" variant="tonal" density="compact">
        {{ t('settings.operatorsUnavailable') }}
      </v-alert>
      <p v-else-if="!listedOperators.length" class="text-body-medium">
        {{ t('settings.operatorsEmpty') }}
      </p>
      <df-checkbox
        v-for="operator in listedOperators"
        :key="operator.id"
        :model-value="preferences.isFavouriteOperator(operator.id)"
        :label="operator.name"
        @update:model-value="preferences.setFavouriteOperator(operator.id, $event, operator.name)"
      />
    </fieldset>
    <p class="text-body-medium text-medium-emphasis">{{ t('settings.saved') }}</p>
  </v-container>
</template>

<script setup lang="ts">
import { DfCheckbox, DfSelect, type SelectChoice } from '@dynamicforms/vuetify-inputs';
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { type Operator, operators, TRANSPORT_MODES, type TransportMode } from '../api/hop-api';
import ExperienceChoice from '../components/experience-choice.vue';
import ReminderLocationNotice from '../components/reminder-location-notice.vue';
import ReminderSettingsFields, {
  createReminderSettingsFields,
  reminderSettingsOf,
  setReminderSettingsFields,
} from '../components/reminder-settings-fields.vue';
import ThemeChoice from '../components/theme-choice.vue';
import { LANGUAGE_NAMES, LOCALE_TAGS, setLocale, SUPPORTED_LOCALES, type SupportedLocale } from '../i18n';
import type { ReminderSettings } from '../reminders/types';
import { type Experience, ROUTE_RADII, type RouteRadius, usePreferencesStore } from '../stores/preferences';
import { useRemindersStore } from '../stores/reminders';
import type { ThemeChoice as Theme } from '../theme';

const { t, locale: currentLocale } = useI18n();
const preferences = usePreferencesStore();

const experience = computed<Experience | null>({
  get: () => preferences.effectiveExperience,
  set: (value) => {
    if (value) preferences.setExperience(value);
  },
});

const theme = computed<Theme>({
  get: () => preferences.theme,
  set: (value) => preferences.setTheme(value),
});

const locale = computed<SupportedLocale>({
  get: () => currentLocale.value as SupportedLocale,
  set: (value) => setLocale(value),
});

function toggleNearbyMode(mode: TransportMode, included: boolean): void {
  const others = preferences.nearbyModes.filter((other) => other !== mode);
  preferences.setNearbyModes(included ? [...others, mode] : others);
}

const operatorList = ref<Operator[]>([]);
const operatorsState = ref<'loading' | 'loaded' | 'failed'>('loading');

// Favourites stored when the page opens; an entry stays listed after it is unchecked.
const storedFavourites = preferences.favouriteOperators.map((id) => ({
  id,
  name: preferences.favouriteOperatorNames[id] ?? id,
}));

/** The operators of the API and the stored favourites it does not list, by name in the interface language. */
const listedOperators = computed(() => {
  const known = new Set(operatorList.value.map((operator) => operator.id));
  const collator = new Intl.Collator(LOCALE_TAGS[locale.value], {
    numeric: true,
  });
  return [...operatorList.value, ...storedFavourites.filter((operator) => !known.has(operator.id))].sort(
    (first, second) => collator.compare(first.name, second.name),
  );
});

onMounted(async () => {
  try {
    operatorList.value = await operators();
    operatorsState.value = 'loaded';
  } catch {
    operatorsState.value = 'failed';
  }
});

/* ---- Defaults of "Get moving" reminders: a valid change is stored at once ---- */
const reminders = useRemindersStore();
const reminderFieldset = ref<HTMLFieldSetElement | null>(null);
const reminderFields = createReminderSettingsFields(reminders.defaults);
const defaultsReadOnly = computed(() => reminders.defaultsReadOnly);
/** The last change of the defaults was not stored: the device has no room. */
const defaultsNoRoom = ref(false);

function sameSettings(first: ReminderSettings, second: ReminderSettings): boolean {
  return (Object.keys(first) as (keyof ReminderSettings)[]).every((key) => first[key] === second[key]);
}

watch(
  () => reminderSettingsOf(reminderFields),
  (settings) => {
    if (!settings || defaultsReadOnly.value) return;
    defaultsNoRoom.value = !sameSettings(settings, reminders.defaults) && reminders.setDefaults(settings) === 'noRoom';
  },
);

// Defaults changed in another tab; one source per setting, so that a re-read of equal values does not fire.
watch(
  (Object.keys(reminders.defaults) as (keyof ReminderSettings)[]).map((key) => () => reminders.defaults[key]),
  () => {
    const defaults = reminders.defaults;
    const shown = reminderSettingsOf(reminderFields);
    if (!shown || !sameSettings(shown, defaults)) setReminderSettingsFields(reminderFields, defaults);
  },
);

watch(
  defaultsReadOnly,
  (readOnly) => {
    for (const field of Object.values(reminderFields)) field.access = readOnly ? 'disabled' : 'editable';
  },
  { immediate: true },
);
/* ---- End of reminder defaults ---- */

// Each language is named in itself, marked with its language tag.
const languageChoices: SelectChoice[] = SUPPORTED_LOCALES.map((value) => ({
  id: value,
  text: {
    componentName: 'span',
    componentProps: { lang: LOCALE_TAGS[value] },
    children: LANGUAGE_NAMES[value],
  },
}));
</script>

<style scoped>
.settings-page {
  max-width: 640px;
}

.settings-fieldset {
  border: none;
  padding: 0;
}
</style>
