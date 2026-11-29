<template>
  <div class="reminder-banners-host">
    <v-container v-if="store.banners.length" class="pb-0">
      <section :aria-labelledby="regionId" class="reminder-banners">
        <span :id="regionId" class="visually-hidden">{{ t('reminders.banner.region') }}</span>
        <ul class="reminder-banner-list">
          <li v-for="banner in store.banners" :key="banner.id">
            <div role="group" :aria-label="banner.label" class="reminder-banner" :data-reminder-banner="banner.id">
              <v-icon icon="mdi-bell-ring" aria-hidden="true" class="reminder-banner-icon" />
              <div class="reminder-banner-texts">
                <p>{{ banner.text }}</p>
                <p v-if="banner.soundBlocked">{{ t('reminders.banner.soundBlocked') }}</p>
              </div>
              <div class="reminder-banner-actions">
                <v-btn v-if="banner.alarming" variant="flat" color="primary" @click="stopAlarm(banner.id)">
                  {{ t('reminders.banner.stopAlarm') }}
                </v-btn>
                <v-btn variant="text" :data-reminder-dismiss="banner.id" @click="dismiss(banner.id, $event)">
                  {{ t('reminders.banner.dismiss') }}
                </v-btn>
              </div>
            </div>
          </li>
        </ul>
      </section>
    </v-container>
    <div role="alert" class="visually-hidden" data-reminder-alert>{{ store.alertText }}</div>
    <div aria-live="polite" aria-atomic="true" class="visually-hidden" data-reminder-announcements>
      {{ store.announcement }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import { audioState, unlockAudio, unlockAudioOnGesture } from '../reminders/alarm-sound';
import { setNotificationNavigator } from '../reminders/notify';
import { useReminderBannersStore } from '../stores/reminder-banners';
import { useRemindersStore } from '../stores/reminders';

/**
 * The "Get moving" region at the top of the main content: the banners of reminders, newest first, the alert element
 * that announces each new banner and the polite live region of reminder announcements. While a reminder exists and
 * the browser blocks audio, any press on the page allows it; Escape stops a sounding loud alarm.
 */
const { t } = useI18n();
const store = useReminderBannersStore();
const reminders = useRemindersStore();
const router = useRouter();
const regionId = `${useId()}-reminder-banners`;

function stopAlarm(bannerId: string): void {
  unlockAudio();
  store.stopAlarm(bannerId);
  void nextTick(() =>
    document.querySelector<HTMLElement>(`[data-reminder-dismiss="${CSS.escape(bannerId)}"]`)?.focus(),
  );
}

function dismiss(bannerId: string, event: Event): void {
  unlockAudio();
  const item = (event.currentTarget as HTMLElement | null)?.closest('li');
  const hadFocus = !!item && item.contains(document.activeElement);
  store.dismiss(bannerId);
  if (hadFocus) void nextTick(() => document.getElementById('main-content')?.focus());
}

/** Escape stops every sounding alarm while no dialog or menu is open; focus stays where it is. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (!store.banners.some((banner) => banner.alarming)) return;
  if (document.querySelector('.v-overlay--active')) return;
  store.stopAllAlarms();
}

/* While a reminder or a banner waits for sound and the audio is blocked, the next press on the page allows it. */
const needsUnlock = computed(
  () =>
    audioState.value === 'suspended' &&
    (reminders.reminders.length > 0 || store.banners.some((banner) => banner.soundBlocked)),
);
let removeGestureListener: (() => void) | null = null;
watch(
  needsUnlock,
  (needed) => {
    if (needed && !removeGestureListener) removeGestureListener = unlockAudioOnGesture();
    else if (!needed && removeGestureListener) {
      removeGestureListener();
      removeGestureListener = null;
    }
  },
  { immediate: true },
);

onMounted(() => {
  document.addEventListener('keydown', onKeydown);
  setNotificationNavigator((path) => {
    if (router.currentRoute.value.path !== path) void router.push(path);
  });
});

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown);
  removeGestureListener?.();
  removeGestureListener = null;
  setNotificationNavigator(null);
});
</script>

<style scoped>
.reminder-banner-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0;
  margin: 0;
  list-style: none;
}

.reminder-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 12px 16px;
  border: 2px solid rgb(var(--v-theme-primary));
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}

.reminder-banner-icon {
  color: rgb(var(--v-theme-primary));
}

.reminder-banner-texts {
  flex: 1 1 240px;
}

.reminder-banner-texts p + p {
  margin-top: 4px;
}

.reminder-banner-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
</style>
