<template>
  <df-modal
    v-model="dialog.open.value"
    :actions="actions"
    size="medium"
    :aria-labelledby="titleId"
    @keydown="onKeydown"
  >
    <template #title>
      <h2 :id="titleId" class="text-h6 text-wrap">{{ t('journeyEditor.stayDialog.title') }}</h2>
    </template>
    <template #body>
      <df-input
        :control="nameField"
        :label="t('journeyEditor.stayDialog.name')"
        :passthrough-attrs="{ autocomplete: 'off', 'data-stay-name-field': '' }"
      />
      <df-date-time
        v-if="showArrival"
        :control="arrivalField"
        :label="t('journeyEditor.stayDialog.arrival')"
        :locale="dateLocale"
        :time-zone="zone"
        class="mt-2"
      />
      <df-date-time
        v-if="showDeparture"
        :control="departureField"
        :label="t('journeyEditor.stayDialog.departure')"
        :locale="dateLocale"
        :time-zone="zone"
        class="mt-2"
      />
      <df-input
        :control="nightsField"
        input-type="number"
        :min="0"
        :max="MAX_NIGHTS"
        :step="1"
        :label="t('journeyEditor.stayDialog.nights')"
        class="mt-2"
      />
      <df-text-area
        :control="sightsField"
        :label="t('journeyEditor.stayDialog.sights')"
        :rows="3"
        :max-rows="8"
        class="mt-2"
      />
    </template>
    <template #actions>
      <df-actions :actions="actions" class="d-flex justify-end ga-2" />
    </template>
  </df-modal>
</template>

<script setup lang="ts">
import { Field, Group, Validators } from '@dynamicforms/vue-forms';
import { DfDateTime, DfTextArea } from '@dynamicforms/vuetify-inputs';
import { ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { useDateLocale } from '../composables/use-date-locale';
import { useDialogPromise } from '../composables/use-dialog-promise';
import { nightsBetween, stayZone } from '../journeys/model';
import { MAX_NIGHTS, MAX_SIGHTS_LENGTH, MAX_STAY_NAME_LENGTH, type Stay } from '../journeys/types';
import type { StayInput } from '../stores/journeys';

import { dialogAction, journeyError, trimmedMaxLength, trimmedRequired } from './journey-dialog-actions';

const { t } = useI18n();
const dateLocale = useDateLocale();
const titleId = `${useId()}-stay-title`;
const dialog = useDialogPromise<StayInput>();
const showArrival = ref(true);
const showDeparture = ref(true);
const zone = ref<string | undefined>(undefined);
let stored: Stay | null = null;

function time(value: string | null | undefined): number | null {
  if (!value) return null;
  const instant = new Date(value).getTime();
  return Number.isNaN(instant) ? null : instant;
}

const nameField = new Field<string>({
  value: '',
  validators: [trimmedRequired(), trimmedMaxLength(MAX_STAY_NAME_LENGTH)],
});
const arrivalField = new Field<string | null>({ value: null });
const departureField = new Field<string | null>({
  value: null,
  validators: [
    new Validators.Validator<string | null>((value) => {
      const departure = time(value);
      const arrival = showArrival.value ? time(arrivalField.value) : null;
      return departure !== null && arrival !== null && departure < arrival
        ? [journeyError('departure_before_arrival', t('journeyEditor.stayDialog.departureBeforeArrival'))]
        : null;
    }),
  ],
});
const nightsField = new Field<number | null>({
  value: 0,
  validators: [
    new Validators.Validator<number | null>((value) =>
      typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_NIGHTS
        ? null
        : [journeyError('invalid_nights', t('journeyEditor.stayDialog.nightsError'))],
    ),
  ],
});
const sightsField = new Field<string>({ value: '', validators: [trimmedMaxLength(MAX_SIGHTS_LENGTH)] });
const form = new Group({
  name: nameField,
  arrival: arrivalField,
  departure: departureField,
  nights: nightsField,
  sights: sightsField,
});

/** "Nights" follows the dates until the user changes it. */
let nightsEdited = false;
let settingNights = false;

watch(
  () => nightsField.value,
  () => {
    if (!settingNights && dialog.open.value) nightsEdited = true;
  },
);

watch([() => arrivalField.value, () => departureField.value], ([arrival, departure]) => {
  departureField.validate(true);
  if (settingNights || !dialog.open.value || nightsEdited || !showArrival.value || !showDeparture.value) return;
  if (time(arrival) === null || time(departure) === null || time(departure)! < time(arrival)!) return;
  settingNights = true;
  nightsField.value = nightsBetween(arrival!, departure!, zone.value);
  void Promise.resolve().then(() => (settingNights = false));
});

const actions = [
  dialogAction(
    'cancel',
    () => t('journeyEditor.dialog.cancel'),
    () => dialog.finish(null),
  ),
  dialogAction(
    'save',
    () => t('journeyEditor.dialog.save'),
    async () => {
      form.touched = true;
      form.validate(true);
      await form.settled();
      if (!form.valid || !stored) return;
      dialog.finish({
        name: nameField.value.trim(),
        // A first stay keeps its stored arrival and a last stay its departure; neither is shown or changed.
        arrival: showArrival.value ? arrivalField.value || null : stored.arrival,
        departure: showDeparture.value ? departureField.value || null : stored.departure,
        nights: nightsField.value ?? 0,
        sights: sightsField.value.trim(),
      });
    },
    true,
  ),
];

/**
 * Opens "Edit stay" for `stay`; `first` hides "Arrival", `last` hides "Departure". Resolves with the fields, or null.
 */
function open(stay: Stay, options: { first: boolean; last: boolean }, returnTo?: HTMLElement | null) {
  stored = stay;
  zone.value = stayZone(stay);
  showArrival.value = !options.first;
  showDeparture.value = !options.last;
  settingNights = true;
  nameField.value = stay.name;
  arrivalField.value = stay.arrival;
  departureField.value = stay.departure;
  nightsField.value = stay.nights;
  sightsField.value = stay.sights;
  form.touched = false;
  nightsEdited = false;
  const answer = dialog.start(returnTo);
  void Promise.resolve().then(() => (settingNights = false));
  void focusInDialog(titleId, '[data-stay-name-field]');
  return answer;
}

function onKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, dialog.open.value, () => dialog.finish(null));
}

defineExpose({ open });
</script>
