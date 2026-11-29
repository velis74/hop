import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type FakeAudio, FakeAudioContext, installFakeAudio } from './test-audio';

type AlarmSoundModule = typeof import('./alarm-sound');

/** The module with its own shared context, as on a new page load. */
async function load(): Promise<AlarmSoundModule> {
  vi.resetModules();
  return import('./alarm-sound');
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('alarm sound', () => {
  let audio: FakeAudio;

  beforeEach(() => {
    audio = installFakeAudio();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is suspended until a gesture unlocks it, and then runs in one shared context', async () => {
    const sound = await load();
    expect(sound.audioState.value).toBe('suspended');
    expect(audio.contexts).toHaveLength(0);

    sound.unlockAudio();
    await settle();
    expect(audio.contexts).toHaveLength(1);
    expect(audio.resumes).toBe(1);
    expect(sound.audioState.value).toBe('running');

    sound.unlockAudio();
    expect(audio.contexts).toHaveLength(1);
    expect(audio.resumes).toBe(1);
  });

  it('stays suspended when the browser does not let the context start', async () => {
    FakeAudioContext.resumeStarts = false;
    const sound = await load();
    sound.unlockAudio();
    await settle();
    expect(sound.audioState.value).toBe('suspended');

    audio.contexts[0].run();
    expect(sound.audioState.value).toBe('running');
  });

  it('is unavailable without Web Audio, and playing does nothing and throws nothing', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const sound = await load();
    expect(sound.audioState.value).toBe('unavailable');
    expect(() => sound.unlockAudio()).not.toThrow();
    const stop = sound.playSound('chime', { repeat: true });
    expect(() => stop()).not.toThrow();
    expect(audio.starts).toEqual([]);
  });

  it('is unavailable when the context cannot be created', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('Not allowed');
        }
      },
    );
    const sound = await load();
    sound.unlockAudio();
    expect(sound.audioState.value).toBe('unavailable');
  });

  it('synthesises each sound from its own tones', async () => {
    const sound = await load();
    sound.unlockAudio();

    sound.playSound('chime', { repeat: false });
    expect(audio.starts).toEqual([880, 659.25]);

    audio.starts.splice(0);
    sound.playSound('bell', { repeat: false });
    expect(audio.starts).toHaveLength(4);
    expect(audio.starts[0]).toBeCloseTo(523.25);

    audio.starts.splice(0);
    sound.playSound('beeps', { repeat: false });
    expect(audio.starts).toEqual([1000, 1000, 1000]);
  });

  it('plays once without repeat', async () => {
    vi.useFakeTimers();
    const sound = await load();
    sound.unlockAudio();
    sound.playSound('beeps', { repeat: false });
    vi.advanceTimersByTime(30_000);
    expect(audio.starts).toHaveLength(3);
  });

  it('repeats a loud alarm every 3 s for 60 s, and then ends by itself', async () => {
    vi.useFakeTimers();
    const sound = await load();
    sound.unlockAudio();
    const onEnd = vi.fn();
    sound.playSound('chime', { repeat: true, onEnd });

    expect(audio.starts).toHaveLength(2);
    vi.advanceTimersByTime(2999);
    expect(audio.starts).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(audio.starts).toHaveLength(4);

    vi.advanceTimersByTime(57_000);
    // Plays at 0, 3, …, 57 s: 20 plays of two tones.
    expect(audio.starts).toHaveLength(40);
    expect(onEnd).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(30_000);
    expect(audio.starts).toHaveLength(40);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('stops a loud alarm at once, also the tones that still sound', async () => {
    vi.useFakeTimers();
    const sound = await load();
    sound.unlockAudio();
    const onEnd = vi.fn();
    const stop = sound.playSound('beeps', { repeat: true, onEnd });
    vi.advanceTimersByTime(3000);
    expect(audio.starts).toHaveLength(6);

    stop();
    expect(audio.earlyStops).toBe(3);
    vi.advanceTimersByTime(60_000);
    expect(audio.starts).toHaveLength(6);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('unlocks on the next press or key on the page and then stops listening', async () => {
    FakeAudioContext.resumeStarts = false;
    const sound = await load();
    const remove = sound.unlockAudioOnGesture();

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(audio.resumes).toBe(1);

    FakeAudioContext.resumeStarts = true;
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(audio.resumes).toBe(2);
    expect(sound.audioState.value).toBe('running');

    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(audio.resumes).toBe(2);
    remove();
  });

  it('stops listening for a gesture when removed', async () => {
    const sound = await load();
    sound.unlockAudioOnGesture()();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(audio.resumes).toBe(0);
  });
});
