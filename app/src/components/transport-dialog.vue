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
      <v-radio-group
        v-model="kind"
        :label="t('journeyEditor.transportDialog.kind')"
        inline
        hide-details
        data-transport-kind
      >
        <v-radio value="walk" :label="t('journeyEditor.transportDialog.walk')" />
        <v-radio value="hike" :label="t('journeyEditor.transportDialog.hike')" />
        <v-radio value="other" :label="t('journeyEditor.transportDialog.other')" />
      </v-radio-group>
      <df-input
        :control="descriptionField"
        :label="t('journeyEditor.transportDialog.description')"
        :passthrough-attrs="{ autocomplete: 'off' }"
        class="mt-2"
      />
      <df-date-time
        :control="departureField"
        :label="t('journeyEditor.transportDialog.departure')"
        :locale="dateLocale"
        :time-zone="fromZone"
        class="mt-2"
      />
      <df-date-time
        :control="arrivalField"
        :label="t('journeyEditor.transportDialog.arrival')"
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
import { Field, Group, ValidationError, Validators } from '@dynamicforms/vue-forms';
import { DfDateTime } from '@dynamicforms/vuetify-inputs';
import { ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { useDateLocale } from '../composables/use-date-locale';
import { useDialogPromise } from '../composables/use-dialog-promise';
import { stayZone } from '../journeys/model';
import {
  MAX_TRANSPORT_DESCRIPTION_LENGTH,
  type OtherTransport,
  type Stay,
  type WalkTransport,
} from '../journeys/types';

import { dialogAction, journeyError, trimmedMaxLength, trimmedRequired } from './journey-dialog-actions';

type Kind = 'walk' | 'hike' | 'other';

const { t } = useI18n();
const dateLocale = useDateLocale();
const titleId = `${useId()}-transport-title`;
const dialog = useDialogPromise<WalkTransport | OtherTransport>();
const title = ref('');
const kind = ref<Kind>('walk');
const fromZone = ref<string | undefined>(undefined);
const toZone = ref<string | undefined>(undefined);

const isOther = () => kind.value === 'other';

function time(value: string | null | undefined): number | null {
  if (!value) return null;
  const instant = new Date(value).getTime();
  return Number.isNaN(instant) ? null : instant;
}

function requiredForOther(): Validators.Validator<string | null> {
  return new Validators.Validator<string | null>((value) =>
    isOther() && !value ? [new ValidationError('vue-forms.required', {}, 'This field is required.')] : null,
  );
}

const descriptionField = new Field<string>({
  value: '',
  validators: [trimmedRequired(isOther), trimmedMaxLength(MAX_TRANSPORT_DESCRIPTION_LENGTH)],
});
const departureField = new Field<string | null>({ value: null, validators: [requiredForOther()] });
const arrivalField = new Field<string | null>({
  value: null,
  validators: [
    requiredForOther(),
    new Validators.Validator<string | null>((value) => {
      const arrival = time(value);
      const departure = time(departureField.value);
      return arrival !== null && departure !== null && arrival < departure
        ? [journeyError('arrival_before_departure', t('journeyEditor.dialog.arrivalBeforeDeparture'))]
        : null;
    }),
  ],
});
const form = new Group({ description: descriptionField, departure: departureField, arrival: arrivalField });

watch([kind, () => departureField.value], () => form.validate(true));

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
      const description = descriptionField.value.trim();
      const departure = departureField.value || null;
      const arrival = arrivalField.value || null;
      if (kind.value === 'other') {
        dialog.finish({ kind: 'other', description, departure: departure!, arrival: arrival! });
      } else {
        dialog.finish({ kind: kind.value, description: description || null, departure, arrival });
      }
    },
    true,
  ),
];

/** Opens "Transport from <from> to <to>" with the section's walk, hike or other transport; resolves with it or null. */
function open(from: Stay, to: Stay, current: WalkTransport | OtherTransport | null, returnTo?: HTMLElement | null) {
  title.value = t('journeyEditor.transportDialog.title', { from: from.name, to: to.name });
  fromZone.value = stayZone(from);
  toZone.value = stayZone(to);
  kind.value = current?.kind ?? 'walk';
  descriptionField.value = current?.description ?? '';
  departureField.value = current?.departure ?? null;
  arrivalField.value = current?.arrival ?? null;
  form.touched = false;
  const answer = dialog.start(returnTo);
  void focusInDialog(titleId, 'input[type="radio"]:checked');
  return answer;
}

function onKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, dialog.open.value, () => dialog.finish(null));
}

defineExpose({ open });
</script>
