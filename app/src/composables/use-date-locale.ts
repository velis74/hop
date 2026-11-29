import type { Locale } from 'date-fns';
import { de, enGB, hr, sl, sr, srLatn } from 'date-fns/locale';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import type { SupportedLocale } from '../i18n';

/** date-fns locale of each interface language, for the display and reading of dates and times. */
const DATE_FNS_LOCALES: Record<SupportedLocale, Locale> = {
  en: enGB,
  sl,
  de,
  hr,
  'sr-Cyrl': sr,
  'sr-Latn': srLatn,
};

/** The date-fns locale of the interface language, for `df-date-time`. */
export function useDateLocale() {
  const { locale } = useI18n();
  return computed(() => DATE_FNS_LOCALES[locale.value as SupportedLocale]);
}
