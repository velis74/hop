import { readonly, type Ref, ref } from 'vue';

import type { AlarmSound } from './types';

/** Whether the shared audio context plays: `unavailable` without Web Audio or when it could not be created. */
export type AudioState = 'running' | 'suspended' | 'unavailable';

/** Milliseconds between the starts of two plays of a loud alarm. */
export const ALARM_REPEAT_MS = 3000;
/** How long a loud alarm repeats at most. */
export const ALARM_DURATION_MS = 60_000;

type AudioContextClass = typeof AudioContext;

let context: AudioContext | null = null;
const state = ref<AudioState>(audioContextClass() ? 'suspended' : 'unavailable');

/** The state of the shared audio context; `suspended` also before it exists. */
export const audioState: Readonly<Ref<AudioState>> = readonly(state);

function audioContextClass(): AudioContextClass | undefined {
  const scope = globalThis as { AudioContext?: AudioContextClass; webkitAudioContext?: AudioContextClass };
  return scope.AudioContext ?? scope.webkitAudioContext;
}

function updateState(): void {
  if (!context) return;
  state.value = context.state === 'running' ? 'running' : context.state === 'closed' ? 'unavailable' : 'suspended';
}

/** The shared audio context, created when missing; null without Web Audio. It is not resumed here. */
function sharedContext(): AudioContext | null {
  if (context) return context;
  const AudioContextClass = audioContextClass();
  if (!AudioContextClass) {
    state.value = 'unavailable';
    return null;
  }
  try {
    context = new AudioContextClass();
  } catch {
    state.value = 'unavailable';
    return null;
  }
  context.addEventListener?.('statechange', updateState);
  updateState();
  return context;
}

/**
 * Creates the shared audio context when missing, without resuming it: a browser that allows audio without a gesture
 * runs it at once, the others keep it suspended until {@link unlockAudio}.
 */
export function prepareAudio(): void {
  sharedContext();
}

/**
 * Creates the shared audio context when missing and resumes it, synchronously. Browsers start audio only from a user
 * gesture, so this runs in the handler of a press.
 */
export function unlockAudio(): void {
  const audio = sharedContext();
  if (!audio || audio.state === 'running') return;
  try {
    const resumed = audio.resume() as Promise<void> | undefined;
    resumed?.then(updateState, updateState);
  } catch {
    // A context that cannot resume stays suspended.
  }
  updateState();
}

/**
 * Adds a one-shot document listener for `pointerdown` and `keydown` that unlocks the audio; returns the function that
 * removes it. It removes itself once the context runs.
 */
export function unlockAudioOnGesture(): () => void {
  const listener = (): void => {
    unlockAudio();
    if (state.value === 'running') remove();
  };
  const remove = (): void => {
    document.removeEventListener('pointerdown', listener, true);
    document.removeEventListener('keydown', listener, true);
  };
  document.addEventListener('pointerdown', listener, true);
  document.addEventListener('keydown', listener, true);
  return remove;
}

interface Tone {
  /** Seconds after the start of the sound. */
  at: number;
  frequency: number;
  /** Seconds until the tone has faded out. */
  duration: number;
  peak: number;
  type: OscillatorType;
}

/** "Chime": two tones, about 1.5 s. */
const CHIME: Tone[] = [
  { at: 0, frequency: 880, duration: 0.8, peak: 0.3, type: 'sine' },
  { at: 0.6, frequency: 659.25, duration: 0.9, peak: 0.3, type: 'sine' },
];

/** "Bell": one strike with inharmonic partials decaying over about 2 s. */
const BELL: Tone[] = [1, 2, 2.76, 5.4].map((ratio, index) => ({
  at: 0,
  frequency: 523.25 * ratio,
  duration: 2 - index * 0.35,
  peak: 0.3 / (index + 1),
  type: 'sine' as OscillatorType,
}));

/** "Beeps": three short beeps, about 1.5 s. */
const BEEPS: Tone[] = [0, 0.5, 1].map((at) => ({ at, frequency: 1000, duration: 0.25, peak: 0.2, type: 'square' }));

const SOUNDS: Record<AlarmSound, Tone[]> = { chime: CHIME, bell: BELL, beeps: BEEPS };

/** Schedules the tones of `sound` from now; returns the oscillators. */
function schedule(audio: AudioContext, sound: AlarmSound): OscillatorNode[] {
  const start = audio.currentTime;
  return SOUNDS[sound].map((tone) => {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    const begin = start + tone.at;
    const end = begin + tone.duration;
    try {
      oscillator.type = tone.type;
      oscillator.frequency.setValueAtTime(tone.frequency, begin);
      gain.gain.setValueAtTime(0.0001, begin);
      gain.gain.exponentialRampToValueAtTime(tone.peak, begin + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
    } catch {
      // Without automation the tone plays at full volume for its duration.
    }
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(begin);
    oscillator.stop(end + 0.05);
    return oscillator;
  });
}

export interface PlayOptions {
  /** Plays every {@link ALARM_REPEAT_MS} until stopped, at most {@link ALARM_DURATION_MS}. */
  repeat: boolean;
  /** Called once when a repeating sound ends by itself after {@link ALARM_DURATION_MS}. */
  onEnd?: () => void;
}

/**
 * Plays `sound` once, or with `repeat` every 3 s for at most 60 s (timers, so that a page whose audio clock stops does
 * not queue the plays); returns the function that stops it. Without Web Audio nothing plays.
 */
export function playSound(sound: AlarmSound, options: PlayOptions): () => void {
  const audio = sharedContext();
  if (!audio) return () => undefined;
  let oscillators: OscillatorNode[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const began = Date.now();

  const play = (): void => {
    try {
      oscillators = schedule(audio, sound);
    } catch {
      oscillators = [];
    }
  };
  const silence = (): void => {
    for (const oscillator of oscillators) {
      try {
        oscillator.stop();
      } catch {
        // Already stopped.
      }
    }
    oscillators = [];
  };
  const next = (): void => {
    timer = null;
    if (stopped) return;
    if (Date.now() - began + ALARM_REPEAT_MS > ALARM_DURATION_MS) {
      stopped = true;
      options.onEnd?.();
      return;
    }
    play();
    timer = setTimeout(next, ALARM_REPEAT_MS);
  };

  play();
  if (options.repeat) timer = setTimeout(next, ALARM_REPEAT_MS);
  return () => {
    if (timer) clearTimeout(timer);
    timer = null;
    stopped = true;
    silence();
  };
}
