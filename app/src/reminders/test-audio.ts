import { vi } from 'vitest';

/** What the fake Web Audio of {@link installFakeAudio} recorded. */
export interface FakeAudio {
  /** Every audio context created. */
  contexts: FakeAudioContext[];
  /** The frequency of every oscillator started, in start order. */
  starts: number[];
  /** Calls of `resume()`. */
  resumes: number;
  /** Oscillators stopped before their scheduled end. */
  earlyStops: number;
}

class FakeParam {
  value = 0;
  setValueAtTime(value: number): this {
    this.value = value;
    return this;
  }
  exponentialRampToValueAtTime(): this {
    return this;
  }
}

class FakeOscillator {
  type = 'sine';
  readonly frequency = new FakeParam();
  private scheduledStop = false;

  constructor(private readonly audio: FakeAudio) {}

  connect(): void {}

  start(): void {
    this.audio.starts.push(this.frequency.value);
  }

  stop(at?: number): void {
    if (at === undefined && this.scheduledStop) this.audio.earlyStops += 1;
    this.scheduledStop = true;
  }
}

export class FakeAudioContext extends EventTarget {
  state: AudioContextState = 'suspended';
  currentTime = 0;
  readonly destination = {};
  static audio: FakeAudio;
  /** Whether `resume()` starts the context; false keeps it suspended, as a browser does outside a gesture. */
  static resumeStarts = true;

  constructor() {
    super();
    FakeAudioContext.audio.contexts.push(this);
  }

  createOscillator(): FakeOscillator {
    return new FakeOscillator(FakeAudioContext.audio);
  }

  createGain(): { gain: FakeParam; connect(): void } {
    return { gain: new FakeParam(), connect: () => undefined };
  }

  resume(): Promise<void> {
    FakeAudioContext.audio.resumes += 1;
    if (FakeAudioContext.resumeStarts) this.run();
    return Promise.resolve();
  }

  /** Starts the context, as the browser does after a gesture. */
  run(): void {
    this.state = 'running';
    this.dispatchEvent(new Event('statechange'));
  }
}

/** Replaces `AudioContext` with a fake that records contexts, resumes and oscillator starts. */
export function installFakeAudio(): FakeAudio {
  const audio: FakeAudio = { contexts: [], starts: [], resumes: 0, earlyStops: 0 };
  FakeAudioContext.audio = audio;
  FakeAudioContext.resumeStarts = true;
  vi.stubGlobal('AudioContext', FakeAudioContext);
  return audio;
}
