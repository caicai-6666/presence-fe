// The two ends of the sound, on the browser's sound thread. Nothing is kept.
//
// presence-ear    what the microphone hears, 16 kHz, 20 ms at a time
// presence-mouth  plays numbered frames of 20 ms at 24 kHz, falls silent within 5 ms, and says
//                 which frame it is really playing
const TAPS = 16; // on each side of the middle
const PHASES = 512;

/** For a new rate: each new sample is the mean of what lies around it, without what the new rate
    cannot hold. Worked out once, because the sound thread of a phone has no time to spare. */
export class Between {
  constructor(cut) {
    this.wide = Math.ceil(TAPS / cut);
    const size = 2 * this.wide;
    this.table = new Float32Array(PHASES * size);
    for (let phase = 0; phase < PHASES; phase++) {
      const row = this.table.subarray(phase * size, (phase + 1) * size);
      let whole = 0;
      for (let k = 0; k < size; k++) {
        const far = k - this.wide + 1 - phase / PHASES;
        const x = far * cut;
        const edge = far / this.wide;
        row[k] = Math.abs(edge) >= 1
          ? 0
          : (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos(Math.PI * edge));
        whole += row[k];
      }
      for (let k = 0; k < size; k++) row[k] /= whole;
    }
  }
  /** `ring` holds a power of two samples, `mask` is one less. */
  at(ring, mask, place) {
    let middle = Math.floor(place);
    let phase = Math.round((place - middle) * PHASES);
    if (phase === PHASES) { phase = 0; middle++; }
    const size = 2 * this.wide;
    const row = phase * size;
    const first = middle - this.wide + 1;
    let sum = 0;
    for (let k = 0; k < size; k++) sum += this.table[row + k] * ring[(first + k) & mask];
    return sum;
  }
}

export class Ear {
  constructor(rate, send) {
    this.step = rate / 16000;
    this.between = new Between(Math.min(1, 0.92 / this.step));
    this.wide = this.between.wide + 1;
    this.ring = new Float32Array(4096);
    this.written = this.wide; // the first samples have silence before them
    this.at = this.wide;
    this.out = new Int16Array(320);
    this.count = 0;
    this.closed = false;
    this.send = send;
  }
  /** The microphone is closed, or open again. From here on nothing of before is in the sound: not in
      the piece that was begun, and not in the memory of the filter. */
  shut(on) {
    this.closed = on;
    this.out.fill(0);
    this.ring.fill(0);
  }
  take(x) {
    for (let i = 0; i < x.length; i++) this.ring[(this.written + i) & 4095] = this.closed ? 0 : x[i];
    this.written += x.length;
    for (; this.at + this.wide < this.written; this.at += this.step) {
      const v = this.between.at(this.ring, 4095, this.at);
      this.out[this.count++] = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
      if (this.count === this.out.length) {
        this.send(this.out.slice().buffer);
        this.count = 0;
      }
    }
  }
}

const LONG = 1 << 17; // five seconds at 24 kHz, far more than is ever sent ahead
export class Mouth {
  constructor(rate, tell) {
    this.rate = rate;
    this.step = 24000 / rate;
    this.between = new Between(Math.min(1, 0.95 / this.step));
    this.ring = new Float32Array(LONG);
    this.soft = 1 - Math.exp(-1 / (0.008 * rate)); // how fast the loudness follows
    this.written = 0;
    this.at = 0; // both in samples of 24 kHz since the beginning
    this.frames = []; // {n, from, to}, not yet played to their end
    this.next = 0; // the number after the last one that was played
    this.from = 0; // frames below this number are not wanted any more
    this.gain = this.goal = 1;
    this.watched = null;
    this.tell = tell;
  }
  add(n, pcm, gain, now) {
    if (n < this.from || this.written - this.at > LONG - 4096) return;
    const samples = new Int16Array(pcm);
    if (this.written < this.at) this.written = Math.ceil(this.at);
    const from = this.written;
    for (let i = 0; i < samples.length; i++) this.ring[(from + i) & (LONG - 1)] = samples[i] / 32768 * gain;
    this.written = from + samples.length;
    this._quiet();
    this.frames.push({ n, from, to: this.written });
    if (n === this.watched) {
      this.watched = null;
      this.tell({ type: "placed", number: n, at: now + (from - this.at) / 24000 });
    }
  }
  /** After the last sample there is silence, also where older sound still lies in the ring. */
  _quiet() {
    for (let i = 0; i <= this.between.wide; i++) this.ring[(this.written + i) & (LONG - 1)] = 0;
  }
  /** Not one of the frames below `before` any more. What sounds now fades in 5 ms, without a click. */
  stop(before) {
    this.from = Math.max(this.from, before);
    const sounding = this.frames.find((f) => f.n < before);
    this.tell({ type: "stopped", before, number: sounding ? sounding.n : this.next });
    if (!sounding) return;
    const kept = this.frames
      .filter((f) => f.n >= before)
      .map((f) => ({ n: f.n, x: Array.from({ length: f.to - f.from }, (_, i) => this.ring[(f.from + i) & (LONG - 1)]) }));
    const start = Math.ceil(this.at);
    const fade = Math.min(120, Math.max(0, this.written - start));
    for (let i = 0; i < fade; i++) this.ring[(start + i) & (LONG - 1)] *= 1 - (i + 1) / fade;
    this.written = start + fade;
    this._quiet();
    this.frames = [];
    for (const { n, x } of kept) {
      const from = this.written;
      x.forEach((v, i) => { this.ring[(from + i) & (LONG - 1)] = v; });
      this.written += x.length;
      this.frames.push({ n, from, to: this.written });
    }
    this._quiet();
  }
  fill(out, now) {
    const before = this.next;
    for (let i = 0; i < out.length; i++) {
      this.gain += (this.goal - this.gain) * this.soft;
      if (this.at >= this.written) { out[i] = 0; continue; }
      out[i] = this.between.at(this.ring, LONG - 1, this.at) * this.gain;
      this.at += this.step;
    }
    while (this.frames.length && this.at >= this.frames[0].to) {
      this.next = Math.max(this.next, this.frames.shift().n + 1);
    }
    if (this.next !== before) this.tell({ type: "played", number: this.next, at: now + out.length / this.rate });
  }
}

if (typeof registerProcessor === "function") {
  registerProcessor("presence-ear", class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.ear = new Ear(sampleRate, (x) => this.port.postMessage(x, [x]));
      this.port.onmessage = ({ data }) => this.ear.shut(data.shut);
    }
    process(inputs) {
      const x = inputs[0]?.[0];
      this.ear.take(x ?? new Float32Array(128)); // no microphone for a moment is silence, not a gap
      return true;
    }
  });
  registerProcessor("presence-mouth", class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.mouth = new Mouth(sampleRate, (x) => this.port.postMessage(x));
      this.port.onmessage = ({ data }) => {
        if (data.pcm) this.mouth.add(data.number, data.pcm, data.gain, currentTime);
        else if (data.stop !== undefined) this.mouth.stop(data.stop);
        else if (data.volume !== undefined) {
          this.mouth.goal = data.volume;
          this.port.postMessage({ type: "turned", part: data.volume, at: currentTime });
        }
        else if (data.watch !== undefined) this.mouth.watched = data.watch;
        else if (data.skip !== undefined) this.mouth.next = Math.max(this.mouth.next, data.skip);
      };
    }
    process(_, outputs) {
      const [first, ...more] = outputs[0];
      this.mouth.fill(first, currentTime);
      for (const x of more) x.set(first);
      return true;
    }
  });
}
