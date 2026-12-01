<template>
  <df-modal v-model="dialog.open.value" :actions="actions" size="small" :aria-labelledby="titleId" @keydown="onKeydown">
    <template #title>
      <h2 :id="titleId" class="text-title-large text-wrap">{{ title }}</h2>
    </template>
    <template #body>
      <df-input
        :control="nameField"
        :label="t('myJourneys.dialog.name')"
        :passthrough-attrs="{ autocomplete: 'off', 'data-journey-name-field': '' }"
      />
      <df-input
        :control="currencyField"
        :label="t('myJourneys.dialog.currency')"
        :passthrough-attrs="{ autocomplete: 'off', maxlength: 3, 'data-journey-currency-field': '' }"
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
import { ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { useDialogPromise } from '../composables/use-dialog-promise';
import { DEFAULT_CURRENCY, MAX_JOURNEY_NAME_LENGTH } from '../journeys/types';
import type { JourneyInput } from '../stores/journeys';

import { dialogAction, journeyError, trimmedMaxLength, trimmedRequired } from './journey-dialog-actions';

const CURRENCY = /^[A-Z]{3}$/u;

const { t } = useI18n();
const titleId = `${useId()}-journey-title`;
const title = ref('');
const saveLabel = ref('');
const dialog = useDialogPromise<JourneyInput>();

const nameField = new Field<string>({
  value: '',
  validators: [trimmedRequired(), trimmedMaxLength(MAX_JOURNEY_NAME_LENGTH)],
});
const currencyField = new Field<string>({
  value: DEFAULT_CURRENCY,
  validators: [
    new Validators.Validator<string>((value) =>
      CURRENCY.test((value ?? '').trim())
        ? null
        : [journeyError('invalid_currency', t('myJourneys.dialog.currencyError'))],
    ),
  ],
});
const form = new Group({ name: nameField, currency: currencyField });

// The code is upper-cased as it is typed.
watch(
  () => currencyField.value,
  (value) => {
    if (typeof value === 'string' && value !== value.toUpperCase()) currencyField.value = value.toUpperCase();
  },
);

const actions = [
  dialogAction(
    'cancel',
    () => t('myJourneys.dialog.cancel'),
    () => dialog.finish(null),
  ),
  dialogAction(
    'save',
    () => saveLabel.value,
    async () => {
      form.touched = true;
      await form.settled();
      if (!form.valid) return;
      dialog.finish({ name: nameField.value.trim(), currency: currencyField.value.trim().toUpperCase() });
    },
    true,
  ),
];

/**
 * Opens the dialog "New journey" (`kind` new, action "Create") or "Edit journey" (action "Save") with `initial`;
 * resolves with the trimmed name and the currency, or null.
 */
function open(
  kind: 'new' | 'edit',
  initial: JourneyInput = { name: '', currency: DEFAULT_CURRENCY },
  returnTo?: HTMLElement | null,
) {
  title.value = t(kind === 'new' ? 'myJourneys.dialog.newTitle' : 'myJourneys.dialog.editTitle');
  saveLabel.value = t(kind === 'new' ? 'myJourneys.dialog.create' : 'myJourneys.dialog.save');
  nameField.value = initial.name;
  currencyField.value = initial.currency;
  form.touched = false;
  const answer = dialog.start(returnTo);
  void focusInDialog(titleId, '[data-journey-name-field]');
  return answer;
}

function onKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, dialog.open.value, () => dialog.finish(null));
}

defineExpose({ open });
</script>
