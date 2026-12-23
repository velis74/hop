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
      @update:model-value="setTicket(taken.id, $event === true)"
    />
    <span role="status" class="text-body-medium">{{ message }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { isListed, MAX_MY_RIDES, type MyRidePart, sameExit, useMyRidesStore } from '../stores/my-rides';

/**
 * "I'm taking this": a toggle that puts the ride of `parts` in My rides, and the ticket of a taken ride. Not shown
 * without `parts` and for a ride that has arrived, `expectedArrival` (of the last part) included. `wholeConnection`
 * names a connection instead of a ride.
 */
const props = defineProps<{
  parts: MyRidePart[] | null;
  expectedArrival?: string | null;
  wholeConnection?: boolean;
  size?: string;
  describedBy?: string;
}>();

const { t } = useI18n();
const store = useMyRidesStore();
const message = ref('');

/** The taken ride of `parts`; taking the same departure to another stop changes the exit of the taken ride. */
const taken = computed(() => {
  const ride = props.parts && store.find(props.parts);
  return ride && sameExit(ride.parts, props.parts!) ? ride : null;
});
/** The taken connection this single ride is a part of; it is taken and left as a whole. */
const connection = computed(() => {
  if (taken.value || props.parts?.length !== 1) return null;
  const ride = store.connectionWith(props.parts[0]);
  // A connection of one ride to another stop is a choice of its own.
  return ride && (!props.wholeConnection || ride.parts.some((part) => sameExit([part], props.parts!))) ? ride : null;
});
const available = computed(
  () =>
    taken.value ||
    (props.parts &&
      isListed(
        { id: '', hasTicket: false, parts: props.parts, expectedArrival: props.expectedArrival ?? null },
        Date.now(),
      )),
);

watch(
  () => props.parts?.map((part) => `${part.tripId}|${part.from.id}|${part.scheduledDeparture}`).join(),
  () => (message.value = ''),
);

/** Shows the message; emptied first, so that a repeated text is announced again. */
function announce(text: string): void {
  message.value = '';
  void nextTick(() => (message.value = text));
}

function setTicket(id: string, hasTicket: boolean): void {
  if (!store.setTicket(id, hasTicket)) announce(t('myRides.status.noRoom'));
}

function toggle(): void {
  if (taken.value) {
    if (store.remove(taken.value.id)) announce(t('myRides.status.removed'));
    return;
  }
  if (!props.parts) return;
  const result = store.take(props.parts, props.expectedArrival);
  if (result !== 'readOnly') announce(t(`myRides.status.${result}`, { max: MAX_MY_RIDES }));
}
</script>

<style scoped>
.take-ride {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}

/* A long label wraps at large text sizes. */
.take-ride-button {
  height: auto;
  min-height: var(--v-btn-height);
  max-width: 100%;
  padding-block: 4px;
}

.take-ride-button :deep(.v-btn__content) {
  white-space: normal;
}

/* Vuetify draws the box and label of a checkbox 8px below the middle of its row. */
.take-ride-ticket {
  position: relative;
  top: -8px;
  max-width: 100%;
}
</style>
