<template>
  <v-container class="my-journey-page">
    <template v-if="!journey">
      <h1 ref="heading" tabindex="-1" class="text-headline-large mb-4">{{ t('journeyEditor.notFound.title') }}</h1>
      <p class="mb-4">{{ t(JOURNEY_MESSAGES.notFound) }}</p>
      <router-link :to="{ name: 'journeys' }">{{ t('myJourneys.title') }}</router-link>
    </template>

    <template v-else>
      <h1 ref="heading" tabindex="-1" class="text-headline-large mb-2 my-journey-heading">{{ journey.name }}</h1>

      <div aria-live="polite" class="read-only-notice">
        <!-- role="none" replaces the alert role VAlert sets: the notice is not urgent -->
        <v-alert v-if="store.readOnly" type="info" variant="tonal" role="none" class="mb-4">
          {{ t(JOURNEY_MESSAGES.readOnly) }}
        </v-alert>
      </div>

      <div class="my-journey-actions">
        <v-btn
          variant="outlined"
          prepend-icon="mdi-pencil-outline"
          :disabled="store.readOnly"
          data-journey-edit
          @click="editJourney"
        >
          {{ t('journeyEditor.editJourney') }}
        </v-btn>
        <v-btn
          variant="outlined"
          color="error"
          prepend-icon="mdi-delete-outline"
          :disabled="store.readOnly"
          data-journey-delete
          @click="deleteJourney"
        >
          {{ t('journeyEditor.deleteJourney') }}
        </v-btn>
        <v-btn
          v-if="isActive"
          variant="outlined"
          prepend-icon="mdi-flag-checkered"
          :disabled="store.readOnly"
          data-journey-end
          @click="endJourney"
        >
          {{ t('journeyEditor.endJourney') }}
        </v-btn>
        <v-btn
          v-else
          color="primary"
          prepend-icon="mdi-play"
          :disabled="store.readOnly"
          data-journey-start
          @click="startJourney"
        >
          {{ t('journeyEditor.startJourney') }}
        </v-btn>
        <v-btn
          variant="text"
          prepend-icon="mdi-file-chart-outline"
          :to="{ name: 'journeyReport', params: { journeyId: journey.id } }"
        >
          {{ t('journeyEditor.report') }}
        </v-btn>
      </div>
      <p role="status" class="my-journey-status text-body-medium">{{ status.message.value }}</p>

      <section v-if="mainProblems.length" :aria-label="t('journeyEditor.lineUp.region')" class="my-journey-line-up">
        <v-icon icon="mdi-alert-outline" aria-hidden="true" />
        <p>{{ t('journeyEditor.lineUp.summary', mainProblems.length) }}</p>
        <a :href="`#${editorIds.sectionHeading(mainProblems[0].sectionId)}`" @click.prevent="showFirstProblem">
          {{ t('journeyEditor.lineUp.showFirst') }}
        </a>
      </section>

      <div class="my-journey-columns">
        <div class="my-journey-map-column">
          <journey-map ref="journeyMap" class="my-journey-map" />
        </div>

        <div class="my-journey-list-column">
          <h2 class="text-title-large mb-2">{{ t('journeyEditor.listTitle') }}</h2>
          <div class="my-journey-add">
            <place-search
              ref="placeSearch"
              :bias="bias"
              :enabled="!store.readOnly && !staysFull"
              :disabled-hint="staysFull ? t('journeyEditor.addStay.full', { max: MAX_STAYS }) : undefined"
              @choose="onPlaceChosen"
            />
            <v-radio-group
              v-model="addTarget"
              :label="t('journeyEditor.addStay.addTo')"
              :disabled="store.readOnly"
              hide-details
              class="mt-2"
            >
              <v-radio value="main" :label="t('journeyEditor.addStay.main')" />
              <v-radio value="newAlternative" :label="t('journeyEditor.addStay.newAlternative')" />
              <v-radio
                v-for="alternative in journey.alternatives"
                :key="alternative.id"
                :value="`alternative:${alternative.id}`"
                :label="alternativeName(alternative.id)"
              />
            </v-radio-group>
            <df-select
              v-model="addPosition"
              :label="t('journeyEditor.addStay.position')"
              :choices="positionChoices"
              :enabled="!store.readOnly"
              class="mt-2"
            />
          </div>

          <p v-if="!journey.stays.length" class="mt-4">{{ t('journeyEditor.noStays') }}</p>
          <ol v-else role="list" class="my-journey-route mt-4" :aria-label="t('journeyEditor.listTitle')">
            <template v-for="(stay, index) in journey.stays" :key="stay.id">
              <li>
                <journey-stay-item
                  :stay="stay"
                  :number="index + 1"
                  :first="index === 0"
                  :last="index === journey.stays.length - 1"
                  :heading-level="2"
                />
              </li>
              <li v-if="mainSection(index)">
                <journey-section-item
                  :section="mainSection(index)!"
                  :from="stay"
                  :to="journey.stays[index + 1]"
                  :number="index + 1"
                  :heading-level="3"
                />
              </li>
            </template>
          </ol>

          <journey-alternatives class="mt-6" />
          <journey-unclassified class="mt-6" />
        </div>
      </div>

      <journey-dialog ref="journeyDialog" />
      <journey-confirm-dialog ref="confirmDialog" />
      <stay-dialog ref="stayDialog" />
      <transport-dialog ref="transportDialog" />
      <ride-plan-dialog ref="ridePlanDialog" />
      <classify-connection-dialog
        v-if="classifying"
        v-model="classifyOpen"
        :journey-id="journey.id"
        :source="{ kind: 'unclassified', id: classifying.id }"
        :return-focus-to="classifying.opener"
        @done="onClassified"
      />
    </template>
  </v-container>
</template>

<script setup lang="ts">
import { DfSelect, type SelectChoice } from '@dynamicforms/vuetify-inputs';
import { computed, onMounted, provide, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import ClassifyConnectionDialog from '../components/classify-connection-dialog.vue';
import JourneyAlternatives from '../components/journey-alternatives.vue';
import JourneyConfirmDialog from '../components/journey-confirm-dialog.vue';
import JourneyDialog from '../components/journey-dialog.vue';
import { type AddPlaceAs, editorIds, JOURNEY_EDITOR, type JourneyEditor } from '../components/journey-editor-context';
import JourneyMap from '../components/journey-map.vue';
import JourneySectionItem from '../components/journey-section-item.vue';
import JourneyStayItem from '../components/journey-stay-item.vue';
import JourneyUnclassified from '../components/journey-unclassified.vue';
import PlaceSearch from '../components/place-search.vue';
import RidePlanDialog from '../components/ride-plan-dialog.vue';
import StayDialog from '../components/stay-dialog.vue';
import TransportDialog from '../components/transport-dialog.vue';
import { useActiveJourneyLive } from '../composables/active-journey';
import { findingTransportLocation } from '../composables/finding-transport';
import { usePageTitle } from '../composables/page-title';
import { afterRender, focusIfPresent, useStatusMessage } from '../composables/use-dialog-promise';
import { useJourneyText } from '../composables/use-journey-text';
import {
  findRide,
  type LineUpProblem,
  lineUpProblems,
  routeSections,
  routeStays,
  type StayDraft,
} from '../journeys/model';
import { takeJourneyPageHandoff } from '../journeys/page-handoff';
import { type Journey, MAX_STAYS, type RouteRef, type Section, type Stay } from '../journeys/types';
import {
  type AddStayTarget,
  alternativeDisplayName,
  type JourneyChangeResult,
  JOURNEY_MESSAGES,
  messagesText,
  type StayPosition,
  useJourneysStore,
} from '../stores/journeys';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const store = useJourneysStore();
const text = useJourneyText();
const status = useStatusMessage();

const heading = ref<HTMLElement | null>(null);
const placeSearch = ref<InstanceType<typeof PlaceSearch> | null>(null);
const journeyMap = ref<InstanceType<typeof JourneyMap> | null>(null);
const journeyDialog = ref<InstanceType<typeof JourneyDialog> | null>(null);
const confirmDialog = ref<InstanceType<typeof JourneyConfirmDialog> | null>(null);
const stayDialog = ref<InstanceType<typeof StayDialog> | null>(null);
const transportDialog = ref<InstanceType<typeof TransportDialog> | null>(null);
const ridePlanDialog = ref<InstanceType<typeof RidePlanDialog> | null>(null);

const journeyId = computed(() => String(route.params.journeyId ?? ''));
const journey = computed(() => store.journeyById(journeyId.value));
/** The journey while the page shows one; the editor's parts exist only then. */
const shown = computed(() => journey.value as Journey);

usePageTitle(() => journey.value?.name ?? t('journeyEditor.notFound.title'));

const isActive = computed(() => !!journey.value && store.activeJourneyId === journey.value.id);
const allStays = computed(() =>
  journey.value ? [...journey.value.stays, ...journey.value.alternatives.flatMap((entry) => entry.stays)] : [],
);
const staysFull = computed(() => allStays.value.length >= MAX_STAYS);

/** The centre of the journey's stays, towards which the place search orders its answers. */
const bias = computed(() => {
  const stays = allStays.value;
  if (!stays.length) return null;
  return {
    lat: stays.reduce((sum, stay) => sum + stay.lat, 0) / stays.length,
    lon: stays.reduce((sum, stay) => sum + stay.lon, 0) / stays.length,
  };
});

const problems = computed<LineUpProblem[]>(() => (journey.value ? lineUpProblems(journey.value) : []));
const mainProblems = computed(() => problems.value.filter((problem) => problem.route.kind === 'main'));
const problemsBySection = computed(() => {
  const bySection = new Map<string, LineUpProblem[]>();
  for (const problem of problems.value)
    bySection.set(problem.sectionId, [...(bySection.get(problem.sectionId) ?? []), problem]);
  return bySection;
});

function alternativeName(alternativeId: string): string {
  const value = journey.value;
  const alternative = value?.alternatives.find((entry) => entry.id === alternativeId);
  return value && alternative ? alternativeDisplayName(value, alternative) : '';
}

/** The main section from the stay at `index` to the next one. */
function mainSection(index: number): Section | null {
  const value = journey.value;
  const from = value?.stays[index];
  const to = value?.stays[index + 1];
  if (!value || !from || !to) return null;
  return value.sections.find((section) => section.fromStayId === from.id && section.toStayId === to.id) ?? null;
}

/* ---------------------------------------------------------------------------------------------------------- */
/* Add a stay                                                                                                  */
/* ---------------------------------------------------------------------------------------------------------- */

/** "Add to": `main`, `newAlternative` or `alternative:<id>`. */
const addTarget = ref('main');
/** "Position": `bestFit`, `start` or `after:<stay id>`. */
const addPosition = ref('bestFit');

function targetOf(value: string): AddStayTarget {
  if (value === 'newAlternative') return { kind: 'newAlternative' };
  if (value.startsWith('alternative:'))
    return { kind: 'alternative', alternativeId: value.slice('alternative:'.length) };
  return { kind: 'main' };
}

function routeOfTarget(target: AddStayTarget): RouteRef {
  return target.kind === 'alternative'
    ? { kind: 'alternative', alternativeId: target.alternativeId }
    : { kind: 'main' };
}

/** The stays "After <stay>" offers: the main stays, or an alternative's `from` stay and its own stays. */
function positionStays(target: AddStayTarget): Stay[] {
  const value = journey.value;
  if (!value) return [];
  const stays = routeStays(value, routeOfTarget(target));
  return target.kind === 'alternative' ? stays.slice(0, -1) : stays;
}

const positionChoices = computed<SelectChoice[]>(() => [
  { id: 'bestFit', text: t('journeyEditor.addStay.bestFit') },
  { id: 'start', text: t('journeyEditor.addStay.start') },
  ...positionStays(targetOf(addTarget.value)).map((stay) => ({
    id: `after:${stay.id}`,
    text: t('journeyEditor.addStay.after', { name: stay.name }),
  })),
]);

function positionOf(value: string): StayPosition {
  if (value.startsWith('after:')) return { kind: 'after', stayId: value.slice('after:'.length) };
  return value === 'start' ? { kind: 'start' } : { kind: 'bestFit' };
}

// An alternative that is gone, or a position whose stay is not in the chosen route, falls back to the default.
watch(
  () => [journey.value, addTarget.value],
  () => {
    const value = journey.value;
    if (!value) return;
    const target = targetOf(addTarget.value);
    if (target.kind === 'alternative' && !value.alternatives.some((entry) => entry.id === target.alternativeId)) {
      addTarget.value = 'main';
      return;
    }
    if (!positionChoices.value.some((choice) => choice.id === addPosition.value)) addPosition.value = 'bestFit';
  },
);

function report(result: JourneyChangeResult): void {
  status.show(messagesText(result.messages));
}

/** Moves focus once the change has rendered, then shows its status: the status follows the finished action. */
async function reportAfterFocus(result: JourneyChangeResult, moveFocus: () => void): Promise<void> {
  await afterRender();
  moveFocus();
  report(result);
}

async function addStay(draft: StayDraft, target: AddStayTarget, position: StayPosition): Promise<void> {
  if (!journey.value) return;
  report(await store.addStay(journey.value.id, draft, target, position));
}

async function onPlaceChosen(draft: StayDraft): Promise<void> {
  await addStay(draft, targetOf(addTarget.value), positionOf(addPosition.value));
}

/** "Add as stay" adds to the chosen route ("Main route" for a new alternative); "Add as alternative" to a new one. */
async function addPlace(draft: StayDraft, as: AddPlaceAs): Promise<void> {
  const chosen = targetOf(addTarget.value);
  const position = positionOf(addPosition.value);
  if (as === 'alternative') {
    const mainPosition =
      position.kind === 'after' && !journey.value?.stays.some((stay) => stay.id === position.stayId)
        ? { kind: 'bestFit' as const }
        : position;
    await addStay(
      draft,
      { kind: 'newAlternative' },
      chosen.kind === 'alternative' ? { kind: 'bestFit' } : mainPosition,
    );
    return;
  }
  await addStay(draft, chosen.kind === 'newAlternative' ? { kind: 'main' } : chosen, position);
}

/* ---------------------------------------------------------------------------------------------------------- */
/* Focus                                                                                                       */
/* ---------------------------------------------------------------------------------------------------------- */

function byData(attribute: string, id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(id)}"]`);
}

function focusById(id: string): boolean {
  return focusIfPresent(document.getElementById(id));
}

/** The focused element, else `fallback` (a click does not focus a button in every browser). */
function opener(fallback: HTMLElement | null): HTMLElement | null {
  const focused = document.activeElement;
  return focused instanceof HTMLElement && focused !== document.body ? focused : fallback;
}

/** The focused element (else `fallback`) and the stay of a map marker when it is one; the map redraws its markers. */
function focusOrigin(fallback: HTMLElement | null = null): {
  element: HTMLElement | null;
  markerStayId: string | null;
} {
  const element = opener(fallback);
  return { element, markerStayId: element?.dataset.stayMarker ?? null };
}

/** Back to `origin` after a change: the element if it is still there, else the marker of the same stay. */
function restoreOrigin(origin: ReturnType<typeof focusOrigin>): boolean {
  if (focusIfPresent(origin.element)) return true;
  return origin.markerStayId ? !!journeyMap.value?.focusMarker(origin.markerStayId) : false;
}

function focusAddField(): void {
  if (!focusIfPresent(placeSearch.value?.$el?.querySelector?.('input:not([type="hidden"])'))) heading.value?.focus();
}

/* ---------------------------------------------------------------------------------------------------------- */
/* Editor actions                                                                                              */
/* ---------------------------------------------------------------------------------------------------------- */

interface StayPlace {
  stay: Stay;
  /** The stays of its route in order: the main stays, or the alternative's own stays. */
  siblings: Stay[];
  main: boolean;
}

function findStay(stayId: string): StayPlace | null {
  const value = journey.value;
  if (!value) return null;
  const main = value.stays.find((stay) => stay.id === stayId);
  if (main) return { stay: main, siblings: value.stays, main: true };
  for (const alternative of value.alternatives) {
    const stay = alternative.stays.find((entry) => entry.id === stayId);
    if (stay) return { stay, siblings: alternative.stays, main: false };
  }
  return null;
}

interface SectionPlace {
  section: Section;
  from: Stay;
  to: Stay;
}

function findSection(sectionId: string): SectionPlace | null {
  const value = journey.value;
  if (!value) return null;
  const routes: RouteRef[] = [
    { kind: 'main' },
    ...value.alternatives.map((entry): RouteRef => ({ kind: 'alternative', alternativeId: entry.id })),
  ];
  for (const ref of routes) {
    const section = routeSections(value, ref).find((entry) => entry.id === sectionId);
    if (!section) continue;
    const stays = routeStays(value, ref);
    const from = stays.find((stay) => stay.id === section.fromStayId);
    const to = stays.find((stay) => stay.id === section.toStayId);
    return from && to ? { section, from, to } : null;
  }
  return null;
}

async function editStay(stayId: string): Promise<void> {
  const found = findStay(stayId);
  if (!found || !journey.value) return;
  const index = found.siblings.indexOf(found.stay);
  const origin = focusOrigin(byData('data-stay-edit', stayId));
  const input = await stayDialog.value?.open(
    found.stay,
    { first: found.main && index === 0, last: found.main && index === found.siblings.length - 1 },
    origin.element,
  );
  if (!input) return;
  await reportAfterFocus(await store.updateStay(journey.value.id, stayId, input), () => restoreOrigin(origin));
}

async function moveStay(stayId: string, direction: 'up' | 'down'): Promise<void> {
  if (!journey.value) return;
  const origin = focusOrigin(byData(direction === 'up' ? 'data-stay-up' : 'data-stay-down', stayId));
  await reportAfterFocus(await store.moveStay(journey.value.id, stayId, direction), () => {
    if (origin.markerStayId) {
      restoreOrigin(origin);
      return;
    }
    const same = byData(direction === 'up' ? 'data-stay-up' : 'data-stay-down', stayId);
    const other = byData(direction === 'up' ? 'data-stay-down' : 'data-stay-up', stayId);
    const usable = (button: HTMLElement | null) => (button && !button.hasAttribute('disabled') ? button : null);
    if (!focusIfPresent(usable(same) ?? usable(other))) restoreOrigin(origin);
  });
}

async function removeStay(stayId: string): Promise<void> {
  const found = findStay(stayId);
  if (!found || !journey.value) return;
  const confirmed = await confirmDialog.value?.ask(
    t('journeyEditor.stay.removeTitle'),
    t('journeyEditor.stay.removeQuestion', { name: found.stay.name }),
    opener(byData('data-stay-remove', stayId)),
  );
  if (!confirmed) return;
  const index = found.siblings.indexOf(found.stay);
  const next = found.siblings[index + 1] ?? found.siblings[index - 1] ?? null;
  const result = await store.removeStay(journey.value.id, stayId);
  await reportAfterFocus(result, () => {
    if (result.ok && next && focusIfPresent(byData('data-stay-edit', next.id))) return;
    if (!result.ok && focusIfPresent(byData('data-stay-remove', stayId))) return;
    focusAddField();
  });
}

async function skipStay(stayId: string): Promise<void> {
  if (!journey.value) return;
  const origin = focusOrigin(byData('data-stay-skip', stayId));
  await reportAfterFocus(await store.skipStay(journey.value.id, stayId), () => restoreOrigin(origin));
}

function findConnection(sectionId: string): void {
  if (!journey.value) return;
  void router.push(findingTransportLocation(journey.value.id, sectionId));
}

async function markTransport(sectionId: string): Promise<void> {
  const found = findSection(sectionId);
  if (!found || !journey.value) return;
  const current = found.section.transport;
  const input = await transportDialog.value?.open(
    found.from,
    found.to,
    current && current.kind !== 'connection' ? current : null,
    opener(byData('data-section-mark', sectionId) ?? byData('data-section-change', sectionId)),
  );
  if (!input) return;
  await reportAfterFocus(await store.setTransport(journey.value.id, sectionId, input), () => {
    if (!document.activeElement || document.activeElement === document.body) {
      focusIfPresent(byData('data-section-change', sectionId));
    }
  });
}

async function removeTransport(sectionId: string): Promise<void> {
  const found = findSection(sectionId);
  if (!found || !journey.value) return;
  const confirmed = await confirmDialog.value?.ask(
    t('journeyEditor.section.removeTitle'),
    t('journeyEditor.section.removeQuestion', { from: found.from.name, to: found.to.name }),
    opener(byData('data-section-remove', sectionId)),
  );
  if (!confirmed) return;
  await reportAfterFocus(await store.setTransport(journey.value.id, sectionId, null), () => {
    const find = byData('data-section-find', sectionId);
    if (!focusIfPresent(find && !find.hasAttribute('disabled') ? find : byData('data-section-mark', sectionId))) {
      focusById(editorIds.sectionHeading(sectionId));
    }
  });
}

async function editRidePlan(rideId: string): Promise<void> {
  if (!journey.value) return;
  const found = findRide(journey.value, rideId);
  if (!found) return;
  const { ride } = found;
  const title = t('journeyEditor.rideDialog.title', {
    ride: text.rideName(ride),
    from: ride.from.name,
    to: ride.to.name,
  });
  const input = await ridePlanDialog.value?.open(
    ride,
    title,
    journey.value.currency,
    opener(byData('data-ride-plan', rideId)),
  );
  if (!input) return;
  report(await store.saveRidePlan(journey.value.id, rideId, input));
}

async function applyAlternative(alternativeId: string): Promise<void> {
  const value = journey.value;
  const alternative = value?.alternatives.find((entry) => entry.id === alternativeId);
  if (!value || !alternative) return;
  const fromStayId = alternative.fromStayId;
  const result = await store.applyAlternative(value.id, alternativeId);
  await reportAfterFocus(result, () => {
    const stays = journey.value?.stays ?? [];
    const after = stays[stays.findIndex((stay) => stay.id === fromStayId) + 1];
    if (result.ok && after && focusById(editorIds.stayHeading(after.id))) return;
    if (!focusIfPresent(byData('data-alternative-apply', alternativeId))) heading.value?.focus();
  });
}

async function removeAlternative(alternativeId: string): Promise<void> {
  const value = journey.value;
  if (!value) return;
  const name = alternativeName(alternativeId);
  const confirmed = await confirmDialog.value?.ask(
    t('journeyEditor.alternatives.removeTitle'),
    t('journeyEditor.alternatives.removeQuestion', { name }),
    opener(byData('data-alternative-remove', alternativeId)),
  );
  if (!confirmed) return;
  const index = value.alternatives.findIndex((entry) => entry.id === alternativeId);
  const result = await store.removeAlternative(value.id, alternativeId);
  await reportAfterFocus(result, () => {
    const remaining = journey.value?.alternatives ?? [];
    const next = remaining[index] ?? remaining[index - 1];
    if (next && focusIfPresent(byData('data-alternative-apply', next.id))) return;
    if (!focusIfPresent(document.querySelector<HTMLElement>('[data-alternatives-heading]'))) heading.value?.focus();
  });
}

/** The connection being classified and the button focus returns to. */
const classifying = ref<{ id: string; opener: HTMLElement | null } | null>(null);
const classifyOpen = ref(false);

async function classifyConnection(connectionId: string): Promise<void> {
  classifying.value = { id: connectionId, opener: byData('data-unclassified-classify', connectionId) };
  classifyOpen.value = true;
}

async function onClassified(result: JourneyChangeResult): Promise<void> {
  const id = classifying.value?.id;
  await reportAfterFocus(result, () => {
    if (id && focusIfPresent(byData('data-unclassified-classify', id))) return;
    if (!focusIfPresent(document.querySelector<HTMLElement>('[data-unclassified-heading]'))) heading.value?.focus();
  });
}

watch(classifyOpen, (open) => {
  if (!open) void afterRender().then(() => (classifyOpen.value ? undefined : (classifying.value = null)));
});

async function removeConnection(connectionId: string): Promise<void> {
  const value = journey.value;
  if (!value) return;
  const confirmed = await confirmDialog.value?.ask(
    t('journeyEditor.unclassified.removeTitle'),
    t('journeyEditor.unclassified.removeQuestion'),
    opener(byData('data-unclassified-remove', connectionId)),
  );
  if (!confirmed) return;
  const index = value.unclassified.findIndex((entry) => entry.id === connectionId);
  await reportAfterFocus(await store.removeUnclassified(value.id, connectionId), () => {
    const remaining = journey.value?.unclassified ?? [];
    const next = remaining[index] ?? remaining[index - 1];
    if (next && focusIfPresent(byData('data-unclassified-classify', next.id))) return;
    if (!focusIfPresent(document.querySelector<HTMLElement>('[data-alternatives-heading]'))) heading.value?.focus();
  });
}

function showStay(stayId: string): void {
  void afterRender().then(() => focusById(editorIds.stayHeading(stayId)));
}

function showAlternative(alternativeId: string): void {
  void afterRender().then(() => focusById(editorIds.alternativeHeading(alternativeId)));
}

function showFirstProblem(): void {
  const first = mainProblems.value[0];
  if (first) focusById(editorIds.sectionHeading(first.sectionId));
}

const editor: JourneyEditor = {
  journey: shown,
  readOnly: computed(() => store.readOnly),
  staysFull,
  problems: problemsBySection,
  alternativeName,
  addPlace,
  editStay,
  moveStay,
  removeStay,
  skipStay,
  findConnection,
  markTransport,
  removeTransport,
  editRidePlan,
  applyAlternative,
  removeAlternative,
  classifyConnection,
  removeConnection,
  showStay,
  showAlternative,
};
provide(JOURNEY_EDITOR, editor);

/* ---------------------------------------------------------------------------------------------------------- */
/* Journey actions                                                                                             */
/* ---------------------------------------------------------------------------------------------------------- */

async function editJourney(): Promise<void> {
  const value = journey.value;
  if (!value) return;
  const input = await journeyDialog.value?.open(
    'edit',
    { name: value.name, currency: value.currency },
    opener(document.querySelector<HTMLElement>('[data-journey-edit]')),
  );
  if (!input) return;
  report(await store.updateJourney(value.id, input));
}

async function deleteJourney(): Promise<void> {
  const value = journey.value;
  if (!value) return;
  const confirmed = await confirmDialog.value?.ask(
    t('myJourneys.deleteTitle'),
    t('myJourneys.deleteQuestion', { name: value.name }),
    opener(document.querySelector<HTMLElement>('[data-journey-delete]')),
  );
  if (!confirmed) return;
  const result = await store.deleteJourney(value.id);
  if (!result.ok) {
    report(result);
    return;
  }
  await router.push({ name: 'journeys' });
}

async function startJourney(): Promise<void> {
  const value = journey.value;
  if (!value) return;
  const other = store.activeJourney;
  if (other && other.id !== value.id) {
    const confirmed = await confirmDialog.value?.ask(
      t('journeyEditor.startTitle'),
      t('journeyEditor.startQuestion', { other: other.name, name: value.name }),
      opener(document.querySelector<HTMLElement>('[data-journey-start]')),
    );
    if (!confirmed) return;
  }
  const result = await store.startJourney(value.id);
  if (!result.ok) {
    report(result);
    return;
  }
  useActiveJourneyLive().announce(t('activeJourney.announce.started', { name: value.name }));
  await router.push({ name: 'home' });
}

async function endJourney(): Promise<void> {
  const value = journey.value;
  if (!value) return;
  const confirmed = await confirmDialog.value?.ask(
    t('journeyEditor.endTitle'),
    t('journeyEditor.endQuestion', { name: value.name }),
    opener(document.querySelector<HTMLElement>('[data-journey-end]')),
  );
  if (!confirmed) return;
  const result = await store.endJourney(value.id);
  if (!result.ok) {
    report(result);
    return;
  }
  useActiveJourneyLive().announce(t('activeJourney.announce.ended', { name: value.name }));
  await router.push({ name: 'journeyReport', params: { journeyId: value.id } });
}

onMounted(async () => {
  const handoff = takeJourneyPageHandoff(journeyId.value);
  if (!handoff) return;
  await afterRender();
  if (!handoff.focusSectionId || !focusById(editorIds.sectionHeading(handoff.focusSectionId))) heading.value?.focus();
  if (handoff.status) status.show(handoff.status);
});
</script>

<style scoped>
.my-journey-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.my-journey-status {
  min-height: 1.5em;
  margin: 8px 0;
}

.my-journey-line-up {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding: 12px 16px;
  margin-bottom: 16px;
  border-radius: 8px;
  border: 1px solid rgb(var(--v-theme-error));
  color: rgb(var(--v-theme-error));
}

.my-journey-columns {
  display: grid;
  gap: 24px;
}

/* Narrow: the map with its legend is at most half the viewport high. */
.my-journey-map :deep(.journey-map-canvas) {
  height: calc(50dvh - 96px);
  min-height: 160px;
}

.my-journey-route {
  list-style: none;
  display: grid;
  gap: 16px;
}

@media (min-width: 960px) {
  .my-journey-columns {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: start;
  }

  /* The map comes first in the focus order, as on narrow screens, and sits right of the list. */
  .my-journey-list-column {
    grid-column: 1;
    grid-row: 1;
  }

  .my-journey-map-column {
    grid-column: 2;
    grid-row: 1;
    position: sticky;
    top: var(--v-layout-top, 64px);
    height: calc(100dvh - var(--v-layout-top, 64px) - var(--v-layout-bottom, 0px));
  }

  .my-journey-map {
    height: 100%;
  }

  .my-journey-map :deep(.journey-map-canvas) {
    height: auto;
    min-height: 260px;
  }
}
</style>
