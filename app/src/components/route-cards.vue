<template>
  <section v-if="routes.routes.length" ref="root" :aria-labelledby="headingId" class="route-cards">
    <h2 :id="headingId" class="text-headline-small mb-2">{{ t('routes.cardsTitle') }}</h2>

    <p v-if="!located" class="route-cards-locating">{{ t('routes.cardsLocating') }}</p>
    <template v-else>
      <div v-if="selection.noneWithin && !showAll" class="route-cards-none">
        <p>{{ t('routes.noneWithin', { km: preferences.routeRadius }) }}</p>
        <v-btn variant="outlined" prepend-icon="mdi-format-list-bulleted" @click="showAllRoutes">
          {{ t('routes.showAll') }}
        </v-btn>
      </div>
      <div v-else class="route-cards-list">
        <route-card
          v-for="card in cards"
          :key="card.route.id"
          :route="card.route"
          :reversed="card.reversed"
          :stored-swap="storedSwap"
          @announce="announce"
        >
          <template #missed="slotProps">
            <slot name="missed" v-bind="slotProps" />
          </template>
        </route-card>
      </div>
    </template>

    <div aria-live="polite" aria-atomic="true" class="visually-hidden">{{ announcement }}</div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { chooseRouteCards, type RouteCardChoice } from '../composables/route-cards';
import type { Coordinates } from '../composables/use-geolocation';
import { usePreferencesStore } from '../stores/preferences';
import { type RouteStop, type SavedRoute, useRoutesStore } from '../stores/routes';

import RouteCard from './route-card.vue';

/**
 * `position` is the device position the start screen read, null without one; `located` is false while it is still
 * being read, and the section then says that the cards are being chosen.
 */
const props = defineProps<{ position: Coordinates | null; located: boolean }>();

defineSlots<{
  /** The "Did I miss it?" control of a card, searching `stop`, the card's "from" stop. */
  missed(props: { stop: RouteStop; route: SavedRoute }): unknown;
}>();

const { t } = useI18n();
const routes = useRoutesStore();
const preferences = usePreferencesStore();
const headingId = `${useId()}-heading`;

/**
 * "Show all my routes" was pressed: every route is shown in its saved direction, until the position, the radius or the
 * set of routes changes.
 */
const showAll = ref(false);
const announcement = ref('');
const root = ref<HTMLElement | null>(null);

const selection = computed(() =>
  chooseRouteCards(routes.routes, showAll.value ? null : props.position, preferences.routeRadius),
);
const cards = computed<RouteCardChoice[]>(() => selection.value.cards);
/** Without a position, and for "Show all my routes", a swap is stored as the saved direction. */
const storedSwap = computed(() => !props.position || showAll.value);

watch(
  [() => props.position, () => preferences.routeRadius, () => routes.routes.map((route) => route.id).join(',')],
  () => {
    showAll.value = false;
  },
);

async function showAllRoutes(): Promise<void> {
  showAll.value = true;
  await nextTick();
  root.value?.querySelector<HTMLElement>('.route-card h3')?.focus();
}

/** The text is emptied first, so that a repeated announcement is read again. */
function announce(text: string): void {
  announcement.value = '';
  void nextTick(() => {
    announcement.value = text;
  });
}
</script>

<style scoped>
.route-cards-list {
  display: grid;
  gap: 12px;
}

.route-cards-none {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}
</style>
