import type { Router } from 'vue-router';

/** What the journey page does when it opens: focus the heading of a section and show a status text. */
export interface JourneyPageHandoff {
  journeyId: string;
  /** The section whose heading gets focus instead of the page heading. */
  focusSectionId?: string;
  /** Text for the page's status message. */
  status?: string;
}

let pending: JourneyPageHandoff | null = null;

/** The path of the journey page of `journeyId`. */
export function journeyPagePath(journeyId: string): string {
  return `/journeys/${encodeURIComponent(journeyId)}`;
}

/** Opens the journey page of `journeyId`, which then takes `handoff` with {@link takeJourneyPageHandoff}. */
export async function openJourneyPage(
  router: Router,
  journeyId: string,
  handoff: Omit<JourneyPageHandoff, 'journeyId'> = {},
): Promise<void> {
  pending = { journeyId, ...handoff };
  await router.push(journeyPagePath(journeyId));
}

/** The handoff for the journey page of `journeyId`, once; null when there is none for it. */
export function takeJourneyPageHandoff(journeyId: string): JourneyPageHandoff | null {
  const found = pending?.journeyId === journeyId ? pending : null;
  pending = null;
  return found;
}
