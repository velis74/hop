<template>
  <span v-if="connection" class="take-ride text-body-medium">
    {{ t('myRides.partOf', { from: connection.parts[0].from.name, to: connection.parts.at(-1)!.to.name }) }}
  </span>
  <span v-else-if="available" class="take-ride">
    <v-btn
      :size="size"
      :variant="taken ? 'flat' : 'tonal'"
      color="primary"
      :prepend-icon="taken ? 'mdi-check-circle' : 'mdi-seat-passenger'"
      :disabled="store.readOnly"
      :aria-pressed="taken ? 'true' : 'false'"
      :aria-describedby="describedBy"
      class="take-ride-button"
      @click.stop="toggle"
    >
      {{ t(wholeConnection ? 'myRides.takeConnection' : 'myRides.takeRide') }}
    </v-btn>
    <df-checkbox
      v-if="taken"
      :model-value="taken.hasTicket"
      :label="t('myRides.hasTicket')"
      :disabled="store.readOnly"
      class="take-ride-ticket"
      @update:model-value="store.setTicket(taken.id, $event === true)"
    />
    <span role="status" class="text-body-medium">{{ message }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { isListed, MAX_MY_RIDES, type MyRidePart, useMyRidesStore } from '../stores/my-rides';

/**
 * "I'm taking this": a toggle that puts the ride of `parts` in My rides, and the ticket of a taken ride. Not shown
 * without `parts` and for a ride that has arrived. `wholeConnection` names a connection instead of a ride.
 */
const props = defineProps<{
  parts: MyRidePart[] | null;
  wholeConnection?: boolean;
  size?: string;
  describedBy?: string;
}>();

const { t } = useI18n();
const store = useMyRidesStore();
const message = ref('');

const taken = computed(() => (props.parts ? store.find(props.parts) : null));
/** The taken connection this single ride is a part of; it is taken and left as a whole. */
const connection = computed(() =>
  !props.wholeConnection && !taken.value && props.parts?.length === 1 ? store.connectionWith(props.parts[0]) : null,
);
const available = computed(
  () =>
    taken.value ||
    (props.parts && isListed({ id: '', hasTicket: false, parts: props.parts, expectedArrival: null }, Date.now())),
);

watch(
  () => props.parts?.map((part) => `${part.tripId}|${part.from.id}|${part.scheduledDeparture}`).join(),
  () => (message.value = ''),
);

function toggle(): void {
  if (taken.value) {
    if (store.remove(taken.value.id)) message.value = t('myRides.status.removed');
    return;
  }
  if (!props.parts) return;
  const result = store.take(props.parts);
  if (result !== 'readOnly') message.value = t(`myRides.status.${result}`, { max: MAX_MY_RIDES });
}
</script>

<style scoped>
.take-ride {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}

/* Vuetify draws the box and label of a checkbox 8px below the middle of its row. */
.take-ride-ticket {
  position: relative;
  top: -8px;
  flex: none;
}
</style>
