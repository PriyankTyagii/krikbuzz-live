// The sound of the ground, made in the browser: no audio files to download.
// It starts only when a visitor chooses to bat, which is also when browsers allow it.

export type Noise = 'step' | 'bounce' | 'edge' | 'four' | 'six' | 'bowled' | 'swing';

const KEY = 'krikbuzz-sound';

export const soundWanted = (): boolean => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
};

export type Sound = {
  start(): void;
  stop(): void;
  setOn(on: boolean): void;
  play(noise: Noise): void;
};

export function createSound(): Sound {
  let audio: AudioContext | null = null;
  let master: GainNode;
  let hiss: AudioBuffer;
  let murmur: GainNode;
  let on = soundWanted();
  let playing = false;

  function wake(): AudioContext {
    if (audio) return audio;
    audio = new AudioContext();
    master = audio.createGain();
    master.gain.value = 0;
    const limit = audio.createDynamicsCompressor(); // a roar on top of a hit never distorts
    master.connect(limit).connect(audio.destination);

    hiss = audio.createBuffer(1, audio.sampleRate * 3, audio.sampleRate);
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;

    // A full ground, talking.
    murmur = audio.createGain();
    murmur.gain.value = 0.05;
    for (const [pitch, wobble] of [[420, 0.13], [760, 0.21]] as const) {
      const crowd = audio.createBufferSource();
      crowd.buffer = hiss;
      crowd.loop = true;
      crowd.playbackRate.value = 0.8 + wobble;
      const voice = audio.createBiquadFilter();
      voice.type = 'bandpass';
      voice.frequency.value = pitch;
      voice.Q.value = 0.8;
      const sway = audio.createOscillator();
      const depth = audio.createGain();
      sway.frequency.value = wobble;
      depth.gain.value = pitch * 0.15;
      sway.connect(depth).connect(voice.frequency);
      sway.start();
      crowd.connect(voice).connect(murmur);
      crowd.start();
    }
    murmur.connect(master);
    return audio;
  }

  /** Filtered noise with a sharp start and a natural fade. */
  function burst(at: number, length: number, type: BiquadFilterType, pitch: number, loud: number, q = 1): void {
    const from = audio!.createBufferSource();
    const shape = audio!.createBiquadFilter();
    const level = audio!.createGain();
    from.buffer = hiss;
    shape.type = type;
    shape.frequency.value = pitch;
    shape.Q.value = q;
    level.gain.setValueAtTime(loud, at);
    level.gain.exponentialRampToValueAtTime(0.0001, at + length);
    from.connect(shape).connect(level).connect(master);
    from.start(at, Math.random() * 2, length + 0.05);
  }

  /** Something solid being struck: a tone that drops as it dies. */
  function knock(at: number, pitch: number, length: number, loud: number): void {
    const tone = audio!.createOscillator();
    const level = audio!.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(pitch, at);
    tone.frequency.exponentialRampToValueAtTime(pitch * 0.55, at + length);
    level.gain.setValueAtTime(loud, at);
    level.gain.exponentialRampToValueAtTime(0.0001, at + length);
    tone.connect(level).connect(master);
    tone.start(at);
    tone.stop(at + length + 0.02);
  }

  /** The crowd rises, holds and settles. */
  function roar(at: number, loud: number, length: number): void {
    for (const pitch of [560, 1050, 1900]) {
      const from = audio!.createBufferSource();
      const voice = audio!.createBiquadFilter();
      const level = audio!.createGain();
      from.buffer = hiss;
      from.loop = true;
      voice.type = 'bandpass';
      voice.Q.value = 0.9;
      voice.frequency.setValueAtTime(pitch * 0.75, at);
      voice.frequency.linearRampToValueAtTime(pitch * 1.15, at + 0.6);
      voice.frequency.linearRampToValueAtTime(pitch * 0.85, at + length);
      level.gain.setValueAtTime(0.0001, at);
      level.gain.exponentialRampToValueAtTime(loud * (560 / pitch) ** 0.5, at + 0.4);
      level.gain.setValueAtTime(loud * (560 / pitch) ** 0.5, at + length * 0.45);
      level.gain.exponentialRampToValueAtTime(0.0001, at + length);
      from.connect(voice).connect(level).connect(master);
      from.start(at, Math.random() * 2);
      from.stop(at + length + 0.05);
    }
  }

  function level(): void {
    if (!audio) return;
    if (on && playing) void audio.resume();
    master.gain.setTargetAtTime(on && playing ? 0.8 : 0, audio.currentTime, 0.15);
    // Nothing is left running in the background once the over is done.
    if (!playing) {
      const was = audio;
      window.setTimeout(() => !playing && void was.suspend(), 900);
    }
  }

  return {
    start() {
      playing = true;
      try {
        wake();
      } catch {
        return; // no audio here: the game plays silently
      }
      level();
    },
    stop() {
      playing = false;
      level();
    },
    setOn(next) {
      on = next;
      try {
        localStorage.setItem(KEY, next ? 'on' : 'off');
      } catch {
        /* not remembered, still obeyed */
      }
      level();
    },
    play(noise) {
      if (!audio || !on || !playing) return;
      const t = audio.currentTime;
      if (noise === 'step') burst(t, 0.05, 'lowpass', 240, 0.16);
      if (noise === 'swing') burst(t, 0.16, 'bandpass', 900, 0.1, 0.7);
      if (noise === 'bounce') {
        burst(t, 0.05, 'lowpass', 700, 0.3);
        knock(t, 150, 0.07, 0.3);
      }
      if (noise === 'edge' || noise === 'four' || noise === 'six') {
        const clean = noise === 'edge' ? 0.45 : 1;
        burst(t, 0.028, 'highpass', 1800, 0.55 * clean);
        knock(t, noise === 'edge' ? 720 : 430, 0.11, 0.8 * clean);
        knock(t, noise === 'edge' ? 1500 : 980, 0.05, 0.3 * clean);
      }
      if (noise === 'four') roar(t + 0.15, 0.24, 2.4);
      if (noise === 'six') roar(t + 0.12, 0.42, 3.4);
      if (noise === 'bowled') {
        burst(t, 0.04, 'highpass', 1500, 0.4);
        for (const [after, pitch] of [[0, 900], [0.05, 1250], [0.12, 1050], [0.21, 1400], [0.33, 1150]] as const) {
          knock(t + after, pitch, 0.09, 0.4 - after * 0.8);
        }
        roar(t + 0.2, 0.12, 1.5);
      }
    },
  };
}
