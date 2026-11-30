<template>
  <df-modal
    v-model="dialog.open.value"
    :actions="actions"
    size="medium"
    :aria-labelledby="titleId"
    @keydown="onKeydown"
  >
    <template #title>
      <h2 :id="titleId" class="text-title-large text-wrap">{{ title }}</h2>
    </template>
    <template #body>
      <df-date-time
        :control="plannedDepartureField"
        :label="t('journeyEditor.rideDialog.plannedDeparture')"
        :locale="dateLocale"
        :time-zone="fromZone"
        :passthrough-attrs="{ 'data-ride-first-field': '' }"
      />
      <df-date-time
        :control="plannedArrivalField"
        :label="t('journeyEditor.rideDialog.plannedArrival')"
        :locale="dateLocale"
        :time-zone="toZone"
        class="mt-2"
      />
      <df-input
        :control="plannedPriceField"
        :label="t('journeyEditor.rideDialog.plannedPrice')"
        :passthrough-attrs="{ autocomplete: 'off', inputmode: 'decimal', suffix: currency }"
        class="mt-2"
      />
      <df-checkbox :control="usedField" :label="t('journeyEditor.rideDialog.used')" class="mt-2" />
      <df-checkbox :control="paidField" :label="t('journeyEditor.rideDialog.paid')" />
      <df-input
        :control="pricePaidField"
        :label="t('journeyEditor.rideDialog.pricePaid')"
        :passthrough-attrs="{ autocomplete: 'off', inputmode: 'decimal', suffix: currency }"
        class="mt-2"
      />
      <df-checkbox :control="ticketField" :label="t('journeyEditor.rideDialog.hasTicket')" class="mt-2" />
      <df-date-time
        :control="actualDepartureField"
        :label="t('journeyEditor.rideDialog.actualDeparture')"
        :locale="dateLocale"
        :time-zone="fromZone"
        class="mt-2"
      />
      <df-date-time
        :control="actualArrivalField"
        :label="t('journeyEditor.rideDialog.actualArrival')"
        :locale="dateLocale"
        :time-zone="toZone"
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
import { DfCheckbox, DfDateTime } from '@dynamicforms/vuetify-inputs';
import { ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { useDateLocale } from '../composables/use-date-locale';
import { useDialogPromise } from '../composables/use-dialog-promise';
import { legStopZone } from '../composables/use-journey-text';
import type { RideLeg } from '../journeys/types';
import type { RidePlanInput } from '../stores/journeys';

import { dialogAction, isAmount, journeyError, normaliseAmount } from './journey-dialog-actions';

const { t } = useI18n();
const dateLocale = useDateLocale();
const titleId = `${useId()}-ride-title`;
const dialog = useDialogPromise<RidePlanInput>();
const title = ref('');
const currency = ref('');
const fromZone = ref<string | undefined>(undefined);
const toZone = ref<string | undefined>(undefined);

function time(value: string | null | undefined): number | null {
  if (!value) return null;
  const instant = new Date(value).getTime();
  return Number.isNaN(instant) ? null : instant;
}

function amountValidator(): Validators.Validator<string | null> {
  return new Validators.Validator<string | null>((value) =>
    !value?.trim() || isAmount(value)
      ? null
      : [journeyError('invalid_amount', t('journeyEditor.rideDialog.amountError'))],
  );
}

/** Arrival is not before `departure`. */
function afterValidator(departure: () => string | null): Validators.Validator<string | null> {
  return new Validators.Validator<string | null>((value) => {
    const arrival = time(value);
    const start = time(departure());
    return arrival !== null && start !== null && arrival < start
      ? [journeyError('arrival_before_departure', t('journeyEditor.dialog.arrivalBeforeDeparture'))]
      : null;
  });
}

const plannedDepartureField = new Field<string | null>({ value: null });
const plannedArrivalField = new Field<string | null>({
  value: null,
  validators: [afterValidator(() => plannedDepartureField.value)],
});
const plannedPriceField = new Field<string>({ value: '', validators: [amountValidator()] });
const usedField = new Field<boolean>({ value: false });
const paidField = new Field<boolean>({ value: false });
const pricePaidField = new Field<string>({ value: '', validators: [amountValidator()] });
const ticketField = new Field<boolean>({ value: false });
const actualDepartureField = new Field<string | null>({ value: null });
const actualArrivalField = new Field<string | null>({
  value: null,
  validators: [afterValidator(() => actualDepartureField.value)],
});
const form = new Group({
  plannedDeparture: plannedDepartureField,
  plannedArrival: plannedArrivalField,
  plannedPrice: plannedPriceField,
  used: usedField,
  paid: paidField,
  pricePaid: pricePaidField,
  hasTicket: ticketField,
  actualDeparture: actualDepartureField,
  actualArrival: actualArrivalField,
});

watch(
  () => plannedDepartureField.value,
  () => plannedArrivalField.validate(true),
);
watch(
  () => actualDepartureField.value,
  () => actualArrivalField.validate(true),
);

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
      if (!form.valid) return;
      dialog.finish({
        plan: {
          departure: plannedDepartureField.value || null,
          arrival: plannedArrivalField.value || null,
          price: normaliseAmount(plannedPriceField.value),
        },
        used: usedField.value,
        paid: paidField.value,
        pricePaid: normaliseAmount(pricePaidField.value),
        hasTicket: ticketField.value,
        actualDeparture: actualDepartureField.value || null,
        actualArrival: actualArrivalField.value || null,
      });
    },
    true,
  ),
];

/**
 * Opens "<ride name>, <boarding stop> – <exit stop>" for `ride`; prices carry the journey's `currencyCode` as suffix.
 * Resolves with the fields, or null.
 */
function open(ride: RideLeg, heading: string, currencyCode: string, returnTo?: HTMLElement | null) {
  title.value = heading;
  currency.value = currencyCode;
  fromZone.value = legStopZone(ride.from);
  toZone.value = legStopZone(ride.to);
  plannedDepartureField.value = ride.plan.departure ?? ride.scheduledDeparture;
  plannedArrivalField.value = ride.plan.arrival ?? ride.scheduledArrival;
  plannedPriceField.value = ride.plan.price ?? '';
  usedField.value = ride.realisation.used;
  paidField.value = ride.realisation.paid;
  pricePaidField.value = ride.realisation.pricePaid ?? '';
  ticketField.value = ride.realisation.hasTicket;
  actualDepartureField.value = ride.realisation.departure;
  actualArrivalField.value = ride.realisation.arrival;
  form.touched = false;
  const answer = dialog.start(returnTo);
  void focusInDialog(titleId, '[data-ride-first-field]');
  return answer;
}

function onKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, dialog.open.value, () => dialog.finish(null));
}

defineExpose({ open });
</script>
