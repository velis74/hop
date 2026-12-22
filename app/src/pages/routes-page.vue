<template>
  <v-container class="routes-page">
    <h1 ref="heading" tabindex="-1" class="text-headline-large transit-heading mb-4">
      <span>{{ t('pages.routes.title') }}</span>
      <transit-scene train />
    </h1>

    <div aria-live="polite" class="read-only-notice">
      <!-- role="none" replaces the alert role VAlert sets: the notice is not urgent -->
      <v-alert v-if="routes.readOnly" type="info" variant="tonal" role="none" class="mb-4">
        {{ t('routes.newerVersion') }}
      </v-alert>
    </div>

    <p v-if="!routes.routes.length" class="routes-empty">{{ t('routes.empty') }}</p>

    <ul v-else role="list" class="routes-list" :aria-label="t('pages.routes.title')">
      <li v-for="route in routes.routes" :key="route.id" class="routes-item">
        <div class="routes-item-text">
          <span class="routes-item-name">{{ route.name }}</span>
          <span v-if="!hasDefaultName(route)" class="routes-item-stops text-body-medium text-medium-emphasis">
            {{ routeName(route.from, route.to) }}
          </span>
        </div>
        <div class="routes-item-actions">
          <v-btn
            variant="outlined"
            prepend-icon="mdi-pencil-outline"
            :aria-label="t('routes.renameLabel', { name: route.name })"
            :disabled="routes.readOnly"
            :data-route-rename="route.id"
            @click="rename(route)"
          >
            {{ t('routes.rename') }}
          </v-btn>
          <v-btn
            variant="outlined"
            color="error"
            prepend-icon="mdi-delete-outline"
            :aria-label="t('routes.removeLabel', { name: route.name })"
            :disabled="routes.readOnly"
            :data-route-remove="route.id"
            @click="remove(route)"
          >
            {{ t('routes.remove') }}
          </v-btn>
        </div>
      </li>
    </ul>

    <df-modal
      v-model="renameOpen"
      :actions="renameActions"
      size="small"
      :aria-labelledby="renameTitleId"
      @keydown="onRenameKeydown"
    >
      <template #title>
        <h2 :id="renameTitleId" class="text-title-large text-wrap">{{ t('routes.renameTitle') }}</h2>
      </template>
      <template #body>
        <df-input
          :control="nameField"
          :label="t('routes.nameLabel')"
          :passthrough-attrs="{ autocomplete: 'off', 'data-route-name-field': '' }"
        />
      </template>
      <template #actions>
        <df-actions :actions="renameActions" class="d-flex justify-end ga-2" />
      </template>
    </df-modal>

    <df-modal
      v-model="removeOpen"
      :actions="removeActions"
      size="small"
      :aria-labelledby="removeTitleId"
      :aria-describedby="removeQuestionId"
      @keydown="onRemoveKeydown"
    >
      <template #title>
        <h2 :id="removeTitleId" class="text-title-large text-wrap">{{ t('routes.removeTitle') }}</h2>
      </template>
      <template #body>
        <p :id="removeQuestionId">{{ t('routes.removeQuestion', { name: removing?.name ?? '' }) }}</p>
      </template>
      <template #actions>
        <df-actions :actions="removeActions" class="d-flex justify-end ga-2" />
      </template>
    </df-modal>
  </v-container>
</template>

<script setup lang="ts">
import { ExecuteAction, Field, Group, ValidationError, Validators } from '@dynamicforms/vue-forms';
import { Action } from '@dynamicforms/vuetify-inputs';
import { nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import TransitScene from '../components/transit-scene.vue';
import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { hasDefaultName, MAX_ROUTE_NAME_LENGTH, routeName, type SavedRoute, useRoutesStore } from '../stores/routes';

const { t } = useI18n();
const routes = useRoutesStore();
const heading = ref<HTMLElement | null>(null);
const renameTitleId = `${useId()}-rename`;
const removeTitleId = `${useId()}-remove`;
const removeQuestionId = `${useId()}-question`;

/** Focuses the button marked with `attribute` for the route `id`, after the dialog has closed and the list updated. */
async function focusButton(attribute: string, id: string): Promise<boolean> {
  await nextTick();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  const button = [...document.querySelectorAll<HTMLElement>(`[${attribute}]`)].find(
    (element) => element.getAttribute(attribute) === id,
  );
  button?.focus();
  return !!button;
}

/** Rejects a name longer than the limit once its leading and trailing spaces are removed, as it is stored. */
const trimmedMaxLength = new Validators.Validator<string>((value) =>
  typeof value === 'string' && value.trim().length > MAX_ROUTE_NAME_LENGTH
    ? [
        new ValidationError(
          'vue-forms.max_length',
          { maxLength: MAX_ROUTE_NAME_LENGTH },
          'Length must be less than or equal to {maxLength}',
        ),
      ]
    : null,
);

const nameField = new Field<string>({
  value: '',
  validators: [new Validators.Required(), trimmedMaxLength],
});
const renameForm = new Group({ name: nameField });
const renameOpen = ref(false);
const renaming = ref<SavedRoute | null>(null);

function dialogAction(name: string, label: () => string, run: () => void | Promise<void>, confirm = false): Action {
  const action = new Action({
    value: { name, label, showLabel: true, renderAs: confirm ? undefined : 'text', defaultConfirm: confirm },
  });
  action.registerAction(
    new ExecuteAction(async (self, supr, ...params) => {
      await run();
      return supr(self, ...params);
    }),
  );
  return action;
}

const renameActions = [
  dialogAction(
    'cancel',
    () => t('routes.renameCancel'),
    () => {
      renameOpen.value = false;
    },
  ),
  dialogAction(
    'save',
    () => t('routes.renameSave'),
    async () => {
      nameField.touched = true;
      await renameForm.settled();
      if (!renameForm.valid || !renaming.value) return;
      routes.rename(renaming.value.id, nameField.value);
      renameOpen.value = false;
    },
    true,
  ),
];

function rename(route: SavedRoute): void {
  renaming.value = route;
  nameField.value = route.name;
  nameField.touched = false;
  renameOpen.value = true;
  void focusInDialog(renameTitleId, '[data-route-name-field]');
}

function onRenameKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, renameOpen.value, () => (renameOpen.value = false));
}

watch(renameOpen, (open) => {
  if (open || !renaming.value) return;
  const id = renaming.value.id;
  renaming.value = null;
  void focusButton('data-route-rename', id);
});

const removeOpen = ref(false);
const removing = ref<SavedRoute | null>(null);
let removeConfirmed = false;

const removeActions = [
  dialogAction(
    'no',
    () => t('modal.No'),
    () => {
      removeOpen.value = false;
    },
  ),
  dialogAction(
    'yes',
    () => t('modal.Yes'),
    () => {
      removeConfirmed = true;
      removeOpen.value = false;
    },
    true,
  ),
];

function remove(route: SavedRoute): void {
  removing.value = route;
  removeConfirmed = false;
  removeOpen.value = true;
  void focusInDialog(removeTitleId, 'button');
}

function onRemoveKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, removeOpen.value, () => (removeOpen.value = false));
}

watch(removeOpen, async (open) => {
  const route = removing.value;
  if (open || !route) return;
  if (!removeConfirmed) {
    await focusButton('data-route-remove', route.id);
    return;
  }
  removeConfirmed = false;
  const index = routes.routes.findIndex((other) => other.id === route.id);
  routes.remove(route.id);
  const next = routes.routes[index] ?? routes.routes[index - 1];
  if (!next || !(await focusButton('data-route-rename', next.id))) {
    await nextTick();
    heading.value?.focus();
  }
});
</script>

<style scoped>
.routes-page {
  max-width: 760px;
}

.routes-list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.routes-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 12px 0;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.routes-item-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.routes-item-name {
  font-size: 1.125rem;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.routes-item-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
