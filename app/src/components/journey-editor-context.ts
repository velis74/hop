import { type ComputedRef, inject, type InjectionKey } from 'vue';

import type { LineUpProblem, StayDraft } from '../journeys/model';
import type { Journey } from '../journeys/types';

/** How a place found on the map is added: as "Add to" and "Position" say, or as a new alternative route. */
export type AddPlaceAs = 'stay' | 'alternative';

/**
 * The journey page's editor, shared by its list, map and dialogs. Every action writes the page's status message; an
 * action that opens a dialog returns focus to the control focused when it was called.
 */
export interface JourneyEditor {
  journey: ComputedRef<Journey>;
  readOnly: ComputedRef<boolean>;
  /** Main and alternative stays reached the limit. */
  staysFull: ComputedRef<boolean>;
  /** Line-up problems by section id. */
  problems: ComputedRef<ReadonlyMap<string, LineUpProblem[]>>;
  /** Derived name of the alternative `alternativeId`. */
  alternativeName(alternativeId: string): string;
  addPlace(draft: StayDraft, as: AddPlaceAs): Promise<void>;
  editStay(stayId: string): Promise<void>;
  moveStay(stayId: string, direction: 'up' | 'down'): Promise<void>;
  removeStay(stayId: string): Promise<void>;
  skipStay(stayId: string): Promise<void>;
  /** Opens the planner for the section (D item 46). */
  findConnection(sectionId: string): void;
  markTransport(sectionId: string): Promise<void>;
  removeTransport(sectionId: string): Promise<void>;
  editRidePlan(rideId: string): Promise<void>;
  applyAlternative(alternativeId: string): Promise<void>;
  removeAlternative(alternativeId: string): Promise<void>;
  classifyConnection(connectionId: string): Promise<void>;
  removeConnection(connectionId: string): Promise<void>;
  /** Moves focus to the heading of the stay in the list. */
  showStay(stayId: string): void;
  /** Moves focus to the heading of the alternative in the list. */
  showAlternative(alternativeId: string): void;
}

export const JOURNEY_EDITOR: InjectionKey<JourneyEditor> = Symbol('journey-editor');

export function useJourneyEditor(): JourneyEditor {
  const editor = inject(JOURNEY_EDITOR);
  if (!editor) throw new Error('No journey editor is provided.');
  return editor;
}

/** Ids of the elements the editor moves focus to. */
export const editorIds = {
  stayHeading: (stayId: string) => `journey-stay-${stayId}-heading`,
  sectionHeading: (sectionId: string) => `journey-section-${sectionId}-heading`,
  alternativeHeading: (alternativeId: string) => `journey-alternative-${alternativeId}-heading`,
};
