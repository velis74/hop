<template>
  <df-modal
    v-model="open"
    :actions="actions"
    size="small"
    :aria-labelledby="titleId"
    :aria-describedby="describedBy"
    @keydown="onKeydown"
  >
    <template #title>
      <h2 :id="titleId" class="text-title-large text-wrap">{{ t('reminders.dialog.title') }}</h2>
    </template>
    <template #body>
      <p :id="rideId" class="mb-2">{{ rideLine }}</p>
      <p v-for="(line, index) in statusLines" :id="`${statusId}-${index}`" :key="index" class="mb-2 text-body-medium">
        {{ line }}
      </p>
      <df-checkbox
        :control="remindMe"
        :label="t('reminders.dialog.remindMe')"
        :passthrough-attrs="{ 'data-reminder-remind': '' }"
      />
      <reminder-settings-fields :fields="fields" />
      <div v-if="clockVisible" class="reminder-clock">
        <v-btn variant="text" prepend-icon="mdi-alarm" data-reminder-clock @click="setInClockApp">
          {{ t('reminders.clockApp.button') }}
        </v-btn>
        <p class="text-body-medium text-medium-emphasis">{{ t('reminders.clockApp.hint') }}</p>
      </div>
      <div class="reminder-dialog-notices text-body-medium">
        <p v-if="error" role="alert" class="text-error font-weight-medium">{{ error }}</p>
        <p v-if="clockFailed" role="alert" class="text-error font-weight-medium" data-reminder-clock-failed>
          {{ t('reminders.clockApp.failed') }}
        </p>
        <template v-if="native">
          <p>{{ t('reminders.notices.native') }}</p>
          <p v-if="nativeBlocked">{{ t('reminders.notices.nativeBlocked') }}</p>
          <template v-else-if="inexact">
            <p data-reminder-inexact>{{ t('reminders.notices.inexact') }}</p>
            <v-btn variant="outlined" class="mb-2" data-reminder-allow-exact @click="allowExact">
              {{ t('reminders.notices.allowExact') }}
            </v-btn>
          </template>
          <p v-if="scheduleFailed" data-reminder-schedule-failed>{{ t('reminders.notices.scheduleFailed') }}</p>
        </template>
        <template v-else>
          <p>{{ t('reminders.notices.openOnly') }}</p>
          <p v-if="notificationChannel === 'blocked'">{{ t('reminders.notices.blocked') }}</p>
          <p v-else-if="notificationChannel === 'pageOnly'">{{ t('reminders.notices.pageOnly') }}</p>
        </template>
        <p v-if="soundLocked" role="status">{{ t('reminders.notices.soundLocked') }}</p>
        <p v-if="reminders.readOnly">{{ t('reminders.notices.readOnly') }}</p>
      </div>
      <reminder-location-notice @stopped="locationStopped" />
    </template>
    <template #actions>
      <df-actions :actions="actions" class="d-flex justify-end ga-2" />
    </template>
  </df-modal>
</template>

<script setup lang="ts">
import { ExecuteAction, Field, Group } from '@dynamicforms/vue-forms';
import { Action } from '@dynamicforms/vuetify-inputs';
import { computed, nextTick, onBeforeUnmount, ref, useId, watch, watchEffect } from 'vue';
import { useI18n } from 'vue-i18n';

import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { type ReminderRide, useReminderText } from '../composables/use-reminder-text';
import { formatTime } from '../composables/use-time-format';
import { LOCALE_TAGS, type SupportedLocale } from '../i18n';
import { clockAlarmAvailable, setClockAlarm } from '../native/hopwatch-alarm';
import {
  allowExactAlarms,
  nativeExactAlarms,
  nativeNotificationPermission,
  nativeScheduleFailed,
  refreshNativeStatus,
} from '../native/notifications';
import { isNative, nativePlatform } from '../native/platform';
import { audioState, unlockAudio } from '../reminders/alarm-sound';
import { notificationChannel, reminderRide, requestNotificationPermission } from '../reminders/notify';
import type { Reminder } from '../reminders/types';
import { useReminderBannersStore } from '../stores/reminder-banners';
import { useRemindersStore } from '../stores/reminders';

import ReminderLocationNotice from './reminder-location-notice.vue';
import ReminderSettingsFields, {
  createReminderSettingsFields,
  reminderSettingsOf,
  setReminderSettingsFields,
} from './reminder-settings-fields.vue';

/**
 * The dialog "Get moving reminder" of `ride` (named `rideName`), editing `reminder` or, without one, a new reminder
 * from the defaults. `closed` follows every close (save, "Cancel", Escape, scrim), for the opener to take focus.
 */
const props = defineProps<{ modelValue: boolean; ride: ReminderRide; rideName: string; reminder: Reminder | null }>();
const emit = defineEmits<{ 'update:modelValue': [open: boolean]; closed: [] }>();

/** Delay of the save announcement, so that the screen reader first reads the focused bell. */
const ANNOUNCE_DELAY_MS = 500;
/** The clock app's alarm has an hour and a minute only: offered for an S less than this far ahead. */
const CLOCK_ALARM_MAX_MS = 24 * 60 * 60 * 1000;
const NOW_REFRESH_MS = 30 * 1000;

const { t, locale } = useI18n();
const text = useReminderText();
const reminders = useRemindersStore();
const banners = useReminderBannersStore();
const titleId = `${useId()}-title`;
const rideId = `${useId()}-ride`;
const statusId = `${useId()}-status`;

const remindMe = new Field<boolean>({ value: true });
const fields = createReminderSettingsFields(reminders.defaults);
const form = new Group({ remindMe, ...fields });
const error = ref<string | null>(null);

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const state = computed(() => (props.reminder ? reminders.states[props.reminder.id] : undefined));
const rideLine = computed(() =>
  text.rideLine(props.rideName, props.ride.boarding, props.ride.scheduledDeparture, state.value),
);
const statusLines = computed(() => (props.reminder ? text.statusLines(props.reminder, state.value) : []));
const describedBy = computed(() => [rideId, ...statusLines.value.map((_, index) => `${statusId}-${index}`)].join(' '));
const soundLocked = computed(
  () => audioState.value === 'suspended' && (fields.loudAlarm.value || props.reminder !== null),
);

/* ---- Native app ---- */
const native = isNative();
const nativeBlocked = computed(() => nativeNotificationPermission.value === 'denied');
const inexact = computed(() => nativePlatform() === 'android' && nativeExactAlarms.value === false);
const scheduleFailed = computed(() => !!props.reminder && nativeScheduleFailed.value.includes(props.reminder.id));

function allowExact(): void {
  void allowExactAlarms();
}

/* ---- "Set the alarm in the clock app instead" (Android) ---- */
const now = ref(Date.now());
let nowTimer: ReturnType<typeof setInterval> | null = null;
const clockFailed = ref(false);
const setOff = computed(() => {
  const value = state.value?.setOff;
  return value ? Date.parse(value) : null;
});
const clockVisible = computed(
  () =>
    clockAlarmAvailable() &&
    props.reminder !== null &&
    !!remindMe.value &&
    setOff.value !== null &&
    setOff.value > now.value &&
    setOff.value - now.value < CLOCK_ALARM_MAX_MS,
);

async function setInClockApp(): Promise<void> {
  const reminder = props.reminder;
  const at = setOff.value;
  clockFailed.value = false;
  if (!reminder || at === null || at <= Date.now()) return;
  const message = t('reminders.banner.label', { ride: reminderRide(reminder), stop: reminder.boarding.name });
  const result = await setClockAlarm({ at: new Date(at), message });
  if (result !== 'set') {
    clockFailed.value = true;
    return;
  }
  // The clock alarm has the device-local hour and minute of S.
  const time = formatTime(LOCALE_TAGS[locale.value as SupportedLocale], new Date(at));
  banners.announce(t('reminders.clockApp.set', { time }));
}

function stopNowTimer(): void {
  if (nowTimer !== null) clearInterval(nowTimer);
  nowTimer = null;
}

onBeforeUnmount(stopNowTimer);

// The settings are disabled, not hidden, while "Remind me" is unchecked.
watchEffect(() => {
  const access = remindMe.value ? 'editable' : 'disabled';
  for (const field of Object.values(fields)) field.access = access;
});

const cancelAction = new Action({
  value: { name: 'cancel', label: () => t('reminders.dialog.cancel'), renderAs: 'text', showLabel: true },
});
cancelAction.registerAction(
  new ExecuteAction((action, supr, ...params) => {
    close();
    return supr(action, ...params);
  }),
);
const saveAction = new Action({
  value: { name: 'save', label: () => t('reminders.dialog.save'), showLabel: true, defaultConfirm: true },
});
saveAction.registerAction(
  new ExecuteAction((action, supr, ...params) => {
    save();
    return supr(action, ...params);
  }),
);
const actions = [cancelAction, saveAction];

watchEffect(() => {
  saveAction.access = reminders.readOnly ? 'disabled' : 'editable';
});

watch(
  () => props.modelValue,
  (isOpen, wasOpen) => {
    if (isOpen) void prepare();
    else if (wasOpen) {
      stopNowTimer();
      void nextTick(() => emit('closed'));
    }
  },
);

/** Fills the dialog from the reminder, else from the defaults, and focuses "Remind me". */
async function prepare(): Promise<void> {
  remindMe.value = true;
  setReminderSettingsFields(fields, props.reminder ?? reminders.defaults);
  form.touched = false;
  error.value = null;
  clockFailed.value = false;
  now.value = Date.now();
  stopNowTimer();
  if (clockAlarmAvailable()) nowTimer = setInterval(() => (now.value = Date.now()), NOW_REFRESH_MS);
  if (native) void refreshNativeStatus();
  await focusInDialog(titleId, '[data-reminder-remind]');
}

function close(): void {
  open.value = false;
}

function onKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, open.value, close);
}

function announceLater(key: 'reminders.announce.on' | 'reminders.announce.off'): void {
  const message = t(key, { ride: props.rideName, stop: props.ride.boarding.name });
  setTimeout(() => banners.announce(message), ANNOUNCE_DELAY_MS);
}

function focusFirstInvalid(): void {
  const name = fields.minutesBefore.valid ? 'reservePercent' : 'minutesBefore';
  void focusInDialog(titleId, `[data-reminder-field="${name}"]`);
}

/** "Save": the audio and the notification permission first, inside the click, then validation and the change. */
function save(): void {
  unlockAudio();
  if (remindMe.value) requestNotificationPermission();
  error.value = null;
  form.touched = true;
  if (!remindMe.value) {
    if (props.reminder) {
      if (!reminders.remove(props.reminder.id)) {
        error.value = t('reminders.errors.noRoom');
        return;
      }
      announceLater('reminders.announce.off');
    }
    close();
    return;
  }
  const settings = reminderSettingsOf(fields);
  if (!settings) {
    focusFirstInvalid();
    return;
  }
  const result = reminders.save({ ...props.ride, ...settings, id: props.reminder?.id });
  if (result === 'full') error.value = t('reminders.errors.full');
  else if (result === 'noRoom') error.value = t('reminders.errors.noRoom');
  else if (result === 'readOnly') error.value = t('reminders.notices.readOnly');
  if (result !== 'saved') return;
  announceLater('reminders.announce.on');
  close();
}

function locationStopped(): void {
  fields.useLocation.value = false;
  void focusInDialog(titleId, '[data-reminder-field="useLocation"]');
}
</script>

<style scoped>
.reminder-dialog-notices {
  margin-top: 8px;
}

.reminder-dialog-notices p {
  margin-bottom: 8px;
}

.reminder-clock {
  margin-bottom: 8px;
}
</style>
