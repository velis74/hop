import { defineStore } from 'pinia';
import { nextTick } from 'vue';

import type { ReminderNoticeKind } from '../reminders/types';

/** An in-page notice of a reminder, shown in the "Get moving" region until dismissed. */
export interface ReminderBanner {
  id: string;
  reminderId: string;
  kind: ReminderNoticeKind;
  /** The visible text, also written into the alert element. */
  text: string;
  /** The accessible name of the banner. */
  label: string;
  /** The browser blocked the banner's sound; it starts once the audio is allowed. */
  soundBlocked: boolean;
  /** Stops the banner's sound, also one still waiting for the audio; null without one. */
  stop: (() => void) | null;
  /** A loud alarm of the banner sounds ("Stop alarm" is offered). */
  alarming: boolean;
}

/** What {@link useReminderBannersStore} `push` takes: a banner without the fields of its sound. */
export type NewReminderBanner = Pick<ReminderBanner, 'id' | 'reminderId' | 'kind' | 'text' | 'label'> &
  Partial<Pick<ReminderBanner, 'soundBlocked' | 'stop' | 'alarming'>>;

/** The banners of reminders, newest first, and the texts of the live regions of the banner host. */
export const useReminderBannersStore = defineStore('reminderBanners', {
  state: () => ({
    banners: [] as ReminderBanner[],
    /** Text of the polite live region. */
    announcement: '',
    /** Text of the alert element. */
    alertText: '',
  }),
  actions: {
    /** Shows `banner` above the others and writes its text into the alert element; returns the stored banner. */
    push(banner: NewReminderBanner): ReminderBanner {
      this.banners.unshift({ soundBlocked: false, stop: null, alarming: false, ...banner });
      this.alert(banner.text);
      return this.banners[0];
    },
    /** Removes the banner and stops its sound. */
    dismiss(bannerId: string): void {
      this.stopAlarm(bannerId);
      this.banners = this.banners.filter((banner) => banner.id !== bannerId);
    },
    /** Stops the sound of the banner; the banner stays. */
    stopAlarm(bannerId: string): void {
      const banner = this.banners.find((candidate) => candidate.id === bannerId);
      if (!banner) return;
      const stop = banner.stop;
      banner.stop = null;
      banner.alarming = false;
      banner.soundBlocked = false;
      stop?.();
    },
    /** Stops the sound of every banner of the reminder. */
    stopAlarmsFor(reminderId: string): void {
      for (const banner of this.banners) if (banner.reminderId === reminderId) this.stopAlarm(banner.id);
    },
    /** Stops the sound of every banner. */
    stopAllAlarms(): void {
      for (const banner of this.banners) this.stopAlarm(banner.id);
    },
    /** Says `text` in the polite live region; emptied first so that a repeated text is read again. */
    announce(text: string): void {
      this.announcement = '';
      void nextTick(() => {
        this.announcement = text;
      });
    },
    /** Says `text` in the alert element; emptied first so that a repeated text is read again. */
    alert(text: string): void {
      this.alertText = '';
      void nextTick(() => {
        this.alertText = text;
      });
    },
  },
});
