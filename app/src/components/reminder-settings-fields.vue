<template>
  <div ref="root" class="reminder-settings-fields">
    <df-input
      :control="fields.minutesBefore"
      input-type="number"
      :label="t('reminders.fields.minutesBefore')"
      :hint="t('reminders.fields.minutesBeforeHint')"
      :passthrough-attrs="spinbutton('minutesBefore', 60)"
    />
    <df-input
      :control="fields.reservePercent"
      input-type="number"
      :label="t('reminders.fields.reservePercent')"
      :hint="t('reminders.fields.reservePercentHint')"
      :passthrough-attrs="spinbutton('reservePercent', 100)"
    />
    <df-checkbox
      :control="fields.useLocation"
      :label="t('reminders.fields.useLocation')"
      :hint="t('reminders.fields.useLocationHint')"
      :passthrough-attrs="{ 'data-reminder-field': 'useLocation' }"
    />
    <df-checkbox
      :control="fields.loudAlarm"
      :label="t('reminders.fields.loudAlarm')"
      :hint="t(loudAlarmHintKey)"
      :passthrough-attrs="{ 'data-reminder-field': 'loudAlarm' }"
    />
    <div class="reminder-sound">
      <df-select
        class="reminder-sound-select"
        :control="fields.sound"
        :label="t('reminders.fields.sound')"
        :choices="soundChoices"
        :allow-null="false"
        :passthrough-attrs="{ 'data-reminder-field': 'sound' }"
      />
      <v-btn
        variant="outlined"
        prepend-icon="mdi-play"
        class="reminder-play"
        :disabled="!fields.sound.enabled"
        @click="preview"
      >
        {{ t('reminders.fields.playSound') }}
      </v-btn>
    </div>
  </div>
</template>

<script lang="ts">
import { Field, ValidationError, Validators } from '@dynamicforms/vue-forms';
import { DfCheckbox, DfInput, DfSelect, type SelectChoice } from '@dynamicforms/vuetify-inputs';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import { nativePlatform } from '../native/platform';
import { playSound, unlockAudio } from '../reminders/alarm-sound';
import { ALARM_SOUNDS, type AlarmSound, type ReminderSettings } from '../reminders/types';

/** The fields of the reminder settings, one per member of {@link ReminderSettings}. */
export interface ReminderSettingsFields {
  minutesBefore: Field<number | null>;
  reservePercent: Field<number | null>;
  useLocation: Field<boolean>;
  loudAlarm: Field<boolean>;
  sound: Field<AlarmSound>;
}

/** A number input's value as a number; null for an empty or unreadable value. */
function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function wholeNumberIn(value: unknown, max: number): number | null {
  const number = numberOf(value);
  return number !== null && Number.isInteger(number) && number >= 0 && number <= max ? number : null;
}

/** Rejects a value that is empty, a fraction or outside 0–`max` with the error `code` (`errors.<code>` names it). */
function wholeNumberValidator(max: number, code: string): InstanceType<typeof Validators.Validator> {
  return new Validators.Validator((value: unknown) =>
    wholeNumberIn(value, max) === null
      ? [new ValidationError(code, { max }, 'Enter a whole number from 0 to {max}.')]
      : null,
  );
}

/** Fields over `settings`, with the validation of the two numbers. */
export function createReminderSettingsFields(settings: ReminderSettings): ReminderSettingsFields {
  return {
    minutesBefore: new Field<number | null>({
      value: settings.minutesBefore,
      validators: [wholeNumberValidator(60, 'hopwatch.reminder_minutes_before')],
    }),
    reservePercent: new Field<number | null>({
      value: settings.reservePercent,
      validators: [wholeNumberValidator(100, 'hopwatch.reminder_reserve_percent')],
    }),
    useLocation: new Field<boolean>({ value: settings.useLocation }),
    loudAlarm: new Field<boolean>({ value: settings.loudAlarm }),
    sound: new Field<AlarmSound>({ value: settings.sound }),
  };
}

/** The settings the fields hold; null while a number is not valid. */
export function reminderSettingsOf(fields: ReminderSettingsFields): ReminderSettings | null {
  const minutesBefore = wholeNumberIn(fields.minutesBefore.value, 60);
  const reservePercent = wholeNumberIn(fields.reservePercent.value, 100);
  if (minutesBefore === null || reservePercent === null) return null;
  const sound = (ALARM_SOUNDS as readonly string[]).includes(fields.sound.value) ? fields.sound.value : 'chime';
  return {
    minutesBefore,
    reservePercent,
    useLocation: !!fields.useLocation.value,
    loudAlarm: !!fields.loudAlarm.value,
    sound,
  };
}

/** Writes `settings` into the fields. */
export function setReminderSettingsFields(fields: ReminderSettingsFields, settings: ReminderSettings): void {
  fields.minutesBefore.value = settings.minutesBefore;
  fields.reservePercent.value = settings.reservePercent;
  fields.useLocation.value = settings.useLocation;
  fields.loudAlarm.value = settings.loudAlarm;
  fields.sound.value = settings.sound;
}
</script>

<script setup lang="ts">
/**
 * The controls of the reminder settings: "Minutes before", "Reserve time", "Use my location", "Loud alarm", "Alarm
 * sound" and "Play sound", which plays the chosen sound once. Bound to `fields` from
 * {@link createReminderSettingsFields}; a field's access disables its control, the sound field's also "Play sound".
 */
const props = defineProps<{ fields: ReminderSettingsFields }>();

const { t } = useI18n();

/** The "Loud alarm" hint of the platform: the native notification's behaviour, or the browser's alarm. */
const LOUD_ALARM_HINTS = {
  android: 'reminders.fields.loudAlarmHintAndroid',
  ios: 'reminders.fields.loudAlarmHintIos',
  web: 'reminders.fields.loudAlarmHint',
} as const;
const loudAlarmHintKey = LOUD_ALARM_HINTS[nativePlatform()];

const soundChoices = computed<SelectChoice[]>(() =>
  ALARM_SOUNDS.map((sound) => ({
    id: sound,
    text: t(`reminders.sounds.${sound}`),
  })),
);

/** The number input as a spin button from 0 to `max` (arrow keys step it). */
function spinbutton(name: 'minutesBefore' | 'reservePercent', max: number): Record<string, unknown> {
  const value = props.fields[name].value;
  return {
    'data-reminder-field': name,
    role: 'spinbutton',
    'aria-valuemin': 0,
    'aria-valuemax': max,
    'aria-valuenow': typeof value === 'number' && Number.isFinite(value) ? value : undefined,
  };
}

const root = ref<HTMLElement | null>(null);

// Vuetify puts the `role` of a text field on its `.v-field` wrapper too, which is then an unnamed spin button.
onMounted(() =>
  root.value?.querySelectorAll('.v-field[role="spinbutton"]').forEach((field) => field.removeAttribute('role')),
);

let stopPreview: (() => void) | null = null;

function preview(): void {
  unlockAudio();
  stopPreview?.();
  stopPreview = playSound(props.fields.sound.value, { repeat: false });
}

onBeforeUnmount(() => stopPreview?.());
</script>

<style scoped>
/* The hints stay legible (AA contrast) while "Remind me" disables their inputs. */
.reminder-settings-fields :deep(.v-input--disabled .v-input__details) {
  opacity: 1;
}

.reminder-settings-fields :deep(.v-input--disabled .v-messages) {
  opacity: var(--v-medium-emphasis-opacity);
}

.reminder-sound {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px 16px;
}

.reminder-sound-select {
  flex: 1 1 200px;
}

.reminder-play {
  margin-top: 8px;
}
</style>
