<template>
  <div class="missed-it">
    <v-btn
      ref="opener"
      variant="outlined"
      prepend-icon="mdi-timer-sand"
      :aria-describedby="contextId"
      @click="openDialog"
    >
      {{ t('missed.button') }}
    </v-btn>
    <span :id="contextId" class="visually-hidden">
      {{ t('missed.buttonContext', { stops: stopNames }, stops.length) }}
    </span>

    <df-modal
      v-model="dialogOpen"
      :actions="actions"
      size="small"
      :aria-labelledby="titleId"
      :aria-describedby="introId"
      @keydown="onKeydown"
    >
      <template #title>
        <h2 :id="titleId" class="text-h6 text-wrap">{{ t('missed.title') }}</h2>
      </template>
      <template #body>
        <p :id="introId" class="mb-4">{{ t('missed.intro', { stops: stopNames }, stops.length) }}</p>
        <df-input
          :control="query"
          :label="t('missed.field')"
          :hint="t('missed.fieldHint')"
          :passthrough-attrs="{ autocomplete: 'off', 'data-missed-field': '' }"
        />
      </template>
      <template #actions>
        <df-actions :actions="actions" class="d-flex justify-end ga-2" />
      </template>
    </df-modal>

    <missed-panel
      v-if="outcome && shownMissedPanel === owner"
      ref="panel"
      :outcome="outcome"
      :heading-level="headingLevel"
      :show-stop="stops.length > 1"
      @choose="choose"
      @close="closePanel"
    />
  </div>
</template>

<script setup lang="ts">
import { ExecuteAction, Field, Group, Validators } from '@dynamicforms/vue-forms';
import { Action } from '@dynamicforms/vuetify-inputs';
import { type ComponentPublicInstance, computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { type Departure, departures as fetchDepartures, type Stop } from '../api/hopwatch-api';
import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import {
  clockText,
  matchTime,
  type MissedOutcome,
  type MissedQuery,
  parseQuery,
  SEARCH_BEFORE_MS,
  SEARCH_WINDOW_MINUTES,
  shownMissedPanel,
  timeTargets,
} from '../composables/missed-search';
import { knownZone, toZonedIso } from '../composables/time-zone';
import { useTimeFormat } from '../composables/use-time-format';

import MissedPanel from './missed-panel.vue';

/**
 * "Did I miss it?": the button, its dialog and the answer panel for the departures of `stops`, the first of which
 * gives the time zone of an entered time. `headingLevel` is the level of the panel's heading.
 */
const props = withDefaults(defineProps<{ stops: Pick<Stop, 'id' | 'name' | 'time_zone'>[]; headingLevel?: 3 | 4 }>(), {
  headingLevel: 3,
});

const MINUTE_MS = 60 * 1000;

const { t } = useI18n();
const formatTime = useTimeFormat();
const titleId = `${useId()}-title`;
const introId = `${useId()}-intro`;
const contextId = `${useId()}-context`;
const owner = Symbol('missed-it');

const opener = ref<ComponentPublicInstance | null>(null);
const panel = ref<InstanceType<typeof MissedPanel> | null>(null);
const dialogOpen = ref(false);
const outcome = ref<MissedOutcome | null>(null);
let sequence = 0;

const query = new Field<string>({ value: '', validators: [new Validators.Required()] });
const form = new Group({ query });

const cancelAction = new Action({
  value: { name: 'cancel', label: () => t('missed.cancel'), renderAs: 'text', showLabel: true },
});
cancelAction.registerAction(
  new ExecuteAction((action, supr, ...params) => {
    cancel();
    return supr(action, ...params);
  }),
);
const searchAction = new Action({
  value: { name: 'search', label: () => t('missed.search'), showLabel: true, defaultConfirm: true },
});
searchAction.registerAction(
  new ExecuteAction(async (action, supr, ...params) => {
    await search();
    return supr(action, ...params);
  }),
);
const actions = [cancelAction, searchAction];

const stopIds = computed(() => props.stops.map((stop) => stop.id));
const stopNames = computed(() => props.stops.map((stop) => stop.name).join(', '));
const zone = computed(() => knownZone(props.stops[0]?.time_zone));

function focusOpener(): void {
  (opener.value?.$el as HTMLElement | undefined)?.focus();
}

async function openDialog(): Promise<void> {
  query.value = '';
  query.touched = false;
  dialogOpen.value = true;
  await focusInDialog(titleId, '[data-missed-field]');
}

function cancel(): void {
  dialogOpen.value = false;
  void nextTick(focusOpener);
}

function onKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, dialogOpen.value, cancel);
}

/** Moves focus to the panel's heading, also after the dialog's closing transition has ended. */
async function focusPanel(): Promise<void> {
  await nextTick();
  panel.value?.focusHeading();
  await new Promise((resolve) => setTimeout(resolve, 300));
  if (document.activeElement === document.body || !document.activeElement) panel.value?.focusHeading();
}

function windowTimes(start: number, end: number) {
  return { start: formatTime(new Date(start), zone.value), end: formatTime(new Date(end), zone.value) };
}

function answer(parsed: MissedQuery, found: Departure[], now: number, start: number, end: number): MissedOutcome {
  const params = { stops: stopNames.value, ...windowTimes(start, end) };
  if (parsed.kind === 'line') {
    if (!found.length)
      return { kind: 'none', text: t('missed.noLine', { ...params, line: parsed.line }, props.stops.length) };
    if (found.length === 1) return { kind: 'ride', departure: found[0] };
    return { kind: 'choices', intro: t('missed.choose'), departures: found };
  }
  const time = clockText(parsed.hour, parsed.minute);
  const match = matchTime(found, timeTargets(parsed.hour, parsed.minute, now, zone.value), start, end);
  if (!match.departures.length)
    return { kind: 'none', text: t('missed.noTime', { ...params, time }, props.stops.length) };
  if (match.departures.length === 1) return { kind: 'ride', departure: match.departures[0] };
  return {
    kind: 'choices',
    intro: match.closest ? t('missed.chooseClosest', { time }) : t('missed.choose'),
    departures: match.departures,
  };
}

async function search(): Promise<void> {
  query.touched = true;
  await form.settled();
  if (!form.valid) return;
  const parsed = parseQuery(query.value);
  dialogOpen.value = false;
  const current = ++sequence;
  shownMissedPanel.value = owner;
  outcome.value = { kind: 'searching' };
  void focusPanel();

  const now = Date.now();
  const start = Math.floor((now - SEARCH_BEFORE_MS) / MINUTE_MS) * MINUTE_MS;
  const end = start + SEARCH_WINDOW_MINUTES * MINUTE_MS;
  try {
    const found = await fetchDepartures(stopIds.value, SEARCH_WINDOW_MINUTES, {
      start: toZonedIso(new Date(start), zone.value),
      line: parsed.kind === 'line' ? parsed.line : undefined,
      includeCancelled: true,
    });
    if (current !== sequence) return;
    outcome.value = answer(parsed, found, now, start, end);
  } catch {
    if (current === sequence) outcome.value = { kind: 'failed' };
  }
}

function choose(departure: Departure): void {
  outcome.value = { kind: 'ride', departure };
  void nextTick(() => panel.value?.focusHeading());
}

function clear(): void {
  sequence += 1;
  outcome.value = null;
  if (shownMissedPanel.value === owner) shownMissedPanel.value = null;
}

function closePanel(): void {
  clear();
  void nextTick(focusOpener);
}

// Another panel shown on the page closes this one.
watch(shownMissedPanel, (shown) => {
  if (shown !== owner && outcome.value) {
    sequence += 1;
    outcome.value = null;
  }
});

watch(
  () => stopIds.value.join(','),
  () => clear(),
);

onBeforeUnmount(clear);
</script>

<style scoped>
.missed-it {
  margin-bottom: 8px;
}
</style>
