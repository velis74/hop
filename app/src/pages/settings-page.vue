<template>
  <v-container class="settings-page">
    <h1 class="text-headline-large transit-heading mb-6">
      <span>{{ t('pages.settings.title') }}</span>
      <transit-scene />
    </h1>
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
      <p v-if="!favouriteOperators.length" class="text-body-medium">
        {{ t('settings.favouritesNone') }}
      </p>
      <ul v-else ref="favouriteList" class="favourite-operators">
        <li v-for="operator in favouriteOperators" :key="operator.id" class="favourite-operators__item">
          <span class="text-body-large">{{ operator.name }}</span>
          <v-btn
            icon="mdi-close"
            size="small"
            variant="text"
            :aria-label="t('settings.favouriteRemove', { name: operator.name })"
            data-favourite-remove
            @click="removeFavourite(operator.id, operator.name)"
          />
        </li>
      </ul>
      <df-select
        ref="addOperator"
        :model-value="null"
        class="mt-3"
        :label="t('settings.favouriteAdd')"
        :fetch-choices="fetchOperatorChoices"
        :fetch-debounce="SEARCH_DEBOUNCE_MS"
        :min-query-length="MIN_QUERY_LENGTH"
        :min-query-text="t('settings.favouriteAddHint')"
        :no-data-text="noOperatorText"
        :passthrough-attrs="{ 'no-filter': true, 'prepend-inner-icon': 'mdi-plus' }"
        @update:model-value="addFavourite"
      />
      <p class="d-sr-only" role="status">{{ favouritesAnnouncement }}</p>
    </fieldset>
    <p class="text-body-medium text-medium-emphasis">{{ t('settings.saved') }}</p>
  </v-container>
</template>

<script setup lang="ts">
import { lookupChoices, type LookupChoicesParams } from '@dynamicforms/fastapi-viewsets';
import { DfCheckbox, DfSelect, type SelectChoice } from '@dynamicforms/vuetify-inputs';
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { type OperatorChoice, operatorChoices, TRANSPORT_MODES, type TransportMode } from '../api/hop-api';
import ExperienceChoice from '../components/experience-choice.vue';
import ReminderLocationNotice from '../components/reminder-location-notice.vue';
import ReminderSettingsFields, {
  createReminderSettingsFields,
  reminderSettingsOf,
  setReminderSettingsFields,
} from '../components/reminder-settings-fields.vue';
import ThemeChoice from '../components/theme-choice.vue';
import TransitScene from '../components/transit-scene.vue';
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

const SEARCH_DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;

/** The favourite operators, by name in the interface language. */
const favouriteOperators = computed(() => {
  const collator = new Intl.Collator(LOCALE_TAGS[locale.value], { numeric: true });
  return preferences.favouriteOperators
    .map((id) => ({ id, name: preferences.favouriteOperatorNames[id] ?? id }))
    .sort((first, second) => collator.compare(first.name, second.name));
});

const favouritesAnnouncement = ref('');

/** Why the last search offers no operator: the text is too short, nothing matches, all matches are favourites. */
const emptySearch = ref<'short' | 'none' | 'favourites' | 'failed'>('none');

const noOperatorText = computed(
  () =>
    ({
      short: t('settings.favouriteAddHint'),
      none: t('settings.favouriteNoMatch'),
      favourites: t('settings.favouriteAllChosen'),
      failed: t('settings.favouriteSearchFailed'),
    })[emptySearch.value],
);

/** Operators named like `q` that are not favourites yet. The select's value is always null: `ids` asks for none. */
async function findOperators({ q }: LookupChoicesParams): Promise<OperatorChoice[]> {
  const text = (q ?? '').trim();
  if (text.length < MIN_QUERY_LENGTH) {
    emptySearch.value = 'short';
    return [];
  }
  let found: OperatorChoice[];
  try {
    found = await operatorChoices({ q: text });
  } catch {
    emptySearch.value = 'failed';
    return [];
  }
  const offered = found.filter((choice) => !preferences.isFavouriteOperator(choice.pk));
  emptySearch.value = found.length ? 'favourites' : 'none';
  return offered;
}

/** The names of the operators offered so far, by id: the select's value is the id. */
const offeredNames = new Map<string, string>();

const fetchOperatorChoices = lookupChoices(findOperators, (choice: OperatorChoice) => {
  offeredNames.set(choice.pk, choice.title);
  return { id: choice.pk, text: choice.title };
});

function addFavourite(id: string | null): void {
  const name = id ? offeredNames.get(id) : undefined;
  if (!id || !name) return;
  preferences.setFavouriteOperator(id, true, name);
  favouritesAnnouncement.value = t('settings.favouriteAdded', { name });
}

const addOperator = ref<{ $el: HTMLElement } | null>(null);
const favouriteList = ref<HTMLElement | null>(null);

/**
 * Removes the favourite. Focus moves to the remove button of the next favourite (the previous one for the last), or to
 * the search field when no favourite is left, as the removed item's button leaves the page.
 */
async function removeFavourite(id: string, name: string): Promise<void> {
  const index = favouriteOperators.value.findIndex((operator) => operator.id === id);
  preferences.setFavouriteOperator(id, false);
  favouritesAnnouncement.value = t('settings.favouriteRemoved', { name });
  await nextTick();
  const buttons = favouriteList.value?.querySelectorAll<HTMLElement>('[data-favourite-remove]') ?? [];
  const next = buttons[Math.min(index, buttons.length - 1)];
  if (next) next.focus();
  else addOperator.value?.$el.querySelector<HTMLInputElement>('input')?.focus();
}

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

.favourite-operators {
  list-style: none;
  padding: 0;
  margin: 8px 0 0;
}

.favourite-operators__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
  border-bottom: 1px solid rgb(var(--v-theme-line));
}
</style>
