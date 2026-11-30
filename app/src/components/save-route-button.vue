<template>
  <span v-if="available" class="save-route">
    <v-btn
      :size="size"
      variant="outlined"
      prepend-icon="mdi-bookmark-plus-outline"
      :disabled="routes.readOnly"
      :aria-describedby="describedBy"
      class="save-route-button"
      @click.stop="save"
    >
      {{ t('routes.save') }}
    </v-btn>
    <span role="status" class="save-route-status text-body-medium">{{ message }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { canSaveRoute, MAX_ROUTES, routeName, type RouteStopInput, useRoutesStore } from '../stores/routes';

/** `from` and `to` are the stops of the route; the button is not shown unless they are two stops with ids. */
const props = defineProps<{
  from: RouteStopInput | null;
  to: RouteStopInput | null;
  size?: string;
  describedBy?: string;
}>();

const { t } = useI18n();
const routes = useRoutesStore();
const message = ref('');

const available = computed(() => canSaveRoute(props.from, props.to));

watch([() => props.from?.id, () => props.to?.id], () => {
  message.value = '';
});

/** The text is emptied first, so that a repeated message is announced again. */
function show(text: string): void {
  message.value = '';
  void nextTick(() => {
    message.value = text;
  });
}

function save(): void {
  if (!props.from || !props.to || !available.value) return;
  const result = routes.save(props.from, props.to);
  if (result === 'saved') show(t('routes.saved', { name: routeName(props.from, props.to) }));
  else if (result === 'duplicate') show(t('routes.duplicate'));
  else if (result === 'full') show(t('routes.full', { max: MAX_ROUTES }));
  else show(t('routes.newerVersion'));
}
</script>

<style scoped>
.save-route {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}
</style>
