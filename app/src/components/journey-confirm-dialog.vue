<template>
  <df-modal
    v-model="dialog.open.value"
    :actions="actions"
    size="small"
    :aria-labelledby="titleId"
    :aria-describedby="textId"
    @keydown="onKeydown"
  >
    <template #title>
      <h2 :id="titleId" class="text-title-large text-wrap">{{ title }}</h2>
    </template>
    <template #body>
      <p :id="textId">{{ text }}</p>
    </template>
    <template #actions>
      <df-actions :actions="actions" class="d-flex justify-end ga-2" />
    </template>
  </df-modal>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { useDialogPromise } from '../composables/use-dialog-promise';

import { dialogAction } from './journey-dialog-actions';

const { t } = useI18n();
const titleId = `${useId()}-confirm-title`;
const textId = `${useId()}-confirm-text`;
const title = ref('');
const text = ref('');
const dialog = useDialogPromise<true>();

const actions = [
  dialogAction(
    'no',
    () => t('modal.No'),
    () => dialog.finish(null),
  ),
  dialogAction(
    'yes',
    () => t('modal.Yes'),
    () => dialog.finish(true),
    true,
  ),
];

/** Asks `question` in a dialog titled `heading` with "Yes" and "No"; true for "Yes". Closing focuses `returnTo`. */
async function ask(heading: string, question: string, returnTo?: HTMLElement | null): Promise<boolean> {
  title.value = heading;
  text.value = question;
  const answer = dialog.start(returnTo);
  void focusInDialog(titleId, 'button');
  return (await answer) === true;
}

function onKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, dialog.open.value, () => dialog.finish(null));
}

defineExpose({ ask });
</script>
