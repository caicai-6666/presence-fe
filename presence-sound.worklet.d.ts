export type MouthEvent =
  | { type: "played"; number: number; at: number }
  | { type: "stopped"; before: number; number: number }
  | { type: "placed"; number: number; at: number }
  | { type: "turned"; part: number; at: number };

/** Precomputed windowed-sinc polyphase resampler table for the audio thread. */
export class Between {
  wide: number;
  table: Float32Array;
  constructor(cut: number);
  /** Sample `ring` (power-of-two length, `mask = ring.length - 1`) at fractional index `place`. */
  at(ring: Float32Array, mask: number, place: number): number;
}

/** Microphone capture processor resampling arbitrary input rates to 16 kHz / 20 ms s16le PCM frames. */
export class Ear {
  step: number;
  between: Between;
  wide: number;
  ring: Float32Array;
  written: number;
  at: number;
  out: Int16Array;
  count: number;
  closed: boolean;
  send: (pcm: ArrayBuffer) => void;
  constructor(rate: number, send: (pcm: ArrayBuffer) => void);
  /** Close or reopen the microphone gate without leaking buffered samples or filter history. */
  shut(on: boolean): void;
  /** Consume mono Float32 input samples from the audio thread. */
  take(x: Float32Array): void;
}

/** Playback processor resampling numbered 24 kHz s16le PCM frames with 5 ms click-free stop fade. */
export class Mouth {
  rate: number;
  step: number;
  between: Between;
  ring: Float32Array;
  soft: number;
  written: number;
  at: number;
  frames: Array<{ n: number; from: number; to: number }>;
  next: number;
  from: number;
  gain: number;
  goal: number;
  watched: number | null;
  tell: (event: MouthEvent) => void;
  constructor(rate: number, tell: (event: MouthEvent) => void);
  /** Queue a numbered 24 kHz mono s16le PCM frame with linear gain scaling. */
  add(n: number, pcm: ArrayBufferLike, gain: number, now: number): void;
  /** Discard frames numbered below `before` and fade out currently playing audio within 5 ms. */
  stop(before: number): void;
  /** Fill the mono Float32 output buffer and emit `played` receipts as frames finish. */
  fill(out: Float32Array, now: number): void;
}
