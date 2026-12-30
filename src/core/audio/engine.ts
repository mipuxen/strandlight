import { midiToFreq } from '../music/scales';
import type { Mood, Timbre } from '../music/mapping';
import { makeImpulse } from './reverb';
import workletUrl from './karplus.worklet.ts?worker&url';

export interface PluckOptions {
  midi: number;
  timbre: Timbre;
  velocity: number; // 0..1
  pan?: number; // -1..1
  bend?: number; // semitones
}

/**
 * Web Audio synthesis engine. Every sound is generated in code:
 * Crystal = 2-operator FM, Harp = Karplus-Strong, Bass = Karplus-Strong + sub sine,
 * Kalimba = sine tine + FM click, Handpan = three tuned sine modes, Rhodes = FM tine + tremolo,
 * Cello = bowed detuned saws with delayed vibrato.
 */

/** Effect settings per mood: reverb and delay sends, delay times, feedback and tone. */
const MOOD_FX: Record<
  Mood,
  { reverb: number; delay: number; times: [number, number]; feedback: number; tone: number }
> = {
  joyful: { reverb: 0.22, delay: 0.2, times: [0.25, 0.375], feedback: 0.3, tone: 4200 },
  calm: { reverb: 0.5, delay: 0.12, times: [0.5, 0.75], feedback: 0.35, tone: 2400 },
  sad: { reverb: 0.55, delay: 0.14, times: [0.45, 0.68], feedback: 0.4, tone: 1800 },
  romantic: { reverb: 0.38, delay: 0.18, times: [0.33, 0.5], feedback: 0.32, tone: 3200 },
};

/** Oscillator voices above this count steal the oldest one, so fast playing stays smooth. */
const MAX_VOICES = 40;
export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private dry!: GainNode;
  private reverbSend!: GainNode;
  private delaySend!: GainNode;
  private harpNode: AudioWorkletNode | null = null;
  private bassNode: AudioWorkletNode | null = null;
  private bassFilter!: BiquadFilterNode;
  private padBus!: GainNode;
  private padFilter!: BiquadFilterNode;
  private padOscs: OscillatorNode[][] = [];
  private padGain!: GainNode;
  private activeFm = new Set<{ stop: () => void }>();
  /** For the recorder: a stream of exactly what the instrument plays. */
  recordDest: MediaStreamAudioDestinationNode | null = null;
  a4 = 440;
  private sustain = false;
  private volume = 0.9;
  private mood: Mood = 'joyful';
  private delayL!: DelayNode;
  private delayR!: DelayNode;
  private delayFb!: GainNode;
  private delayTone!: BiquadFilterNode;

  private built = false;

  /** True once the whole graph exists (start() is async because of the worklet). */
  get ready(): boolean {
    return this.built;
  }

  /** Must be called from a user gesture (browser autoplay rules). */
  async start(): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.15;

    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(limiter);
    limiter.connect(ctx.destination);
    this.recordDest = ctx.createMediaStreamDestination();
    limiter.connect(this.recordDest);

    this.dry = ctx.createGain();
    this.dry.connect(this.master);

    const convolver = ctx.createConvolver();
    convolver.buffer = makeImpulse(ctx);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.32;
    this.reverbSend.connect(convolver);
    convolver.connect(this.master);

    // Ping-pong stereo delay.
    this.delaySend = ctx.createGain();
    this.delaySend.gain.value = 0.16;
    const dl = ctx.createDelay(2);
    const dr = ctx.createDelay(2);
    dl.delayTime.value = 0.33;
    dr.delayTime.value = 0.5;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3200;
    const merger = ctx.createChannelMerger(2);
    this.delaySend.connect(dl);
    dl.connect(tone);
    tone.connect(dr);
    dr.connect(fb);
    fb.connect(dl);
    dl.connect(merger, 0, 0);
    dr.connect(merger, 0, 1);
    merger.connect(this.master);
    this.delayL = dl;
    this.delayR = dr;
    this.delayFb = fb;
    this.delayTone = tone;

    const bus = (node: AudioNode) => {
      node.connect(this.dry);
      node.connect(this.reverbSend);
      node.connect(this.delaySend);
    };

    await ctx.audioWorklet.addModule(workletUrl);
    this.harpNode = new AudioWorkletNode(ctx, 'strandlight-karplus', {
      numberOfInputs: 0,
      outputChannelCount: [2],
    });
    bus(this.harpNode);

    this.bassNode = new AudioWorkletNode(ctx, 'strandlight-karplus', {
      numberOfInputs: 0,
      outputChannelCount: [2],
    });
    this.bassFilter = ctx.createBiquadFilter();
    this.bassFilter.type = 'lowpass';
    this.bassFilter.frequency.value = 900;
    this.bassFilter.Q.value = 0.8;
    this.bassNode.connect(this.bassFilter);
    bus(this.bassFilter);

    // Pad: 5 threads × 2 detuned saws through a soft filter.
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0;
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 600;
    this.padFilter.Q.value = 0.5;
    this.padBus = ctx.createGain();
    this.padBus.gain.value = 0.05;
    this.padBus.connect(this.padFilter);
    this.padFilter.connect(this.padGain);
    bus(this.padGain);
    for (let i = 0; i < 5; i++) {
      const pair: OscillatorNode[] = [];
      for (const detune of [-9, 9]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.detune.value = detune;
        o.frequency.value = 220;
        o.connect(this.padBus);
        o.start();
        pair.push(o);
      }
      this.padOscs.push(pair);
    }
    this.built = true;
    this.applyMoodFx();
  }

  /** Kayfiyat: changes the room (reverb, echo, tone). Voices are chosen by mapping.ts. */
  setMood(mood: Mood): void {
    this.mood = mood;
    this.applyMoodFx();
  }

  private applyMoodFx(): void {
    if (!this.built || !this.ctx) return;
    const fx = MOOD_FX[this.mood];
    const t = this.ctx.currentTime;
    this.reverbSend.gain.setTargetAtTime(this.sustain ? 0.6 : fx.reverb, t, 0.2);
    this.delaySend.gain.setTargetAtTime(fx.delay, t, 0.2);
    this.delayL.delayTime.setTargetAtTime(fx.times[0], t, 0.1);
    this.delayR.delayTime.setTargetAtTime(fx.times[1], t, 0.1);
    this.delayFb.gain.setTargetAtTime(fx.feedback, t, 0.1);
    this.delayTone.frequency.setTargetAtTime(fx.tone, t, 0.1);
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.built && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  setSustain(on: boolean): void {
    this.sustain = on;
    if (!this.built || !this.ctx) return;
    this.reverbSend.gain.setTargetAtTime(
      on ? 0.6 : MOOD_FX[this.mood].reverb,
      this.ctx.currentTime,
      0.2,
    );
  }

  pluck(o: PluckOptions): void {
    if (!this.built || !this.ctx || !this.harpNode || !this.bassNode) return;
    const freq = midiToFreq(o.midi + (o.bend ?? 0), this.a4);
    const v = Math.min(1, Math.max(0.08, o.velocity));
    const sustainMul = this.sustain ? 1.8 : 1;
    if (o.timbre === 'harp') {
      this.harpNode.port.postMessage({
        type: 'pluck',
        freq,
        velocity: v,
        brightness: 0.35 + v * 0.55,
        decay: 3.2 * sustainMul,
      });
    } else if (o.timbre === 'bass') {
      this.bassNode.port.postMessage({
        type: 'pluck',
        freq,
        velocity: v,
        brightness: 0.25 + v * 0.4,
        decay: 4.5 * sustainMul,
      });
      this.sub(freq / 2, v, 2.5 * sustainMul);
    } else if (o.timbre === 'kalimba') {
      this.kalimba(freq, v, 1.8 * sustainMul, o.pan ?? 0);
    } else if (o.timbre === 'handpan') {
      this.handpan(freq, v, 3.6 * sustainMul, o.pan ?? 0);
    } else if (o.timbre === 'rhodes') {
      this.rhodes(freq, v, 3.2 * sustainMul, o.pan ?? 0);
    } else if (o.timbre === 'cello') {
      this.cello(freq, v, sustainMul, o.pan ?? 0);
    } else {
      this.fm(freq, v, 4 * sustainMul);
    }
  }

  // ───────────────────────────── oscillator voices

  /** Output gain → stereo pan → dry, reverb and delay. */
  private voiceOut(pan: number): GainNode {
    const ctx = this.ctx as AudioContext;
    const amp = ctx.createGain();
    amp.gain.value = 0;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan * 0.6));
    amp.connect(p);
    p.connect(this.dry);
    p.connect(this.reverbSend);
    p.connect(this.delaySend);
    return amp;
  }

  /** Starts oscillators, stops them at `end`, and lets muteAll() / voice stealing silence them. */
  private run(amp: GainNode, oscs: OscillatorNode[], end: number): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime;
    for (const o of oscs) {
      o.start(t);
      o.stop(end + 0.05);
    }
    const handle = {
      stop: () => {
        amp.gain.cancelScheduledValues(ctx.currentTime);
        amp.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      },
    };
    if (this.activeFm.size >= MAX_VOICES) {
      const oldest = this.activeFm.values().next().value;
      if (oldest) {
        oldest.stop();
        this.activeFm.delete(oldest);
      }
    }
    this.activeFm.add(handle);
    const last = oscs[0];
    if (last) last.onended = () => this.activeFm.delete(handle);
  }

  private osc(type: OscillatorType, freq: number): OscillatorNode {
    const o = (this.ctx as AudioContext).createOscillator();
    o.type = type;
    o.frequency.value = freq;
    return o;
  }

  /** A decaying partial: sine at `freq` into its own envelope, into `dest`. */
  private partial(
    dest: AudioNode,
    freq: number,
    peak: number,
    attack: number,
    decay: number,
  ): OscillatorNode {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime;
    const o = this.osc('sine', freq);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(1e-4, t + decay);
    o.connect(g);
    g.connect(dest);
    return o;
  }

  /** Kalimba: a warm sine tine, a bright overtone that dies fast and a tiny FM "tick". */
  private kalimba(freq: number, v: number, decay: number, pan: number): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime;
    const amp = this.voiceOut(pan);
    amp.gain.setValueAtTime(1, t);
    const body = this.partial(amp, freq, 0.36 * v, 0.002, decay);
    const tine = this.partial(amp, freq * 5.95, 0.06 * v, 0.001, 0.22);
    const mod = this.osc('sine', freq * 2);
    const modGain = ctx.createGain();
    modGain.gain.setValueAtTime(freq * (0.6 + v), t);
    modGain.gain.exponentialRampToValueAtTime(1, t + 0.06);
    mod.connect(modGain);
    modGain.connect(body.frequency);
    this.run(amp, [body, tine, mod], t + decay);
  }

  /** Handpan: fundamental, octave and compound fifth, with a slow shimmer between two copies. */
  private handpan(freq: number, v: number, decay: number, pan: number): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime;
    const amp = this.voiceOut(pan);
    amp.gain.setValueAtTime(1, t);
    const soft = ctx.createBiquadFilter();
    soft.type = 'lowpass';
    soft.frequency.value = Math.min(9000, freq * 8);
    soft.connect(amp);
    const oscs = [
      this.partial(soft, freq, 0.22 * v, 0.008, decay),
      this.partial(soft, freq * 1.004, 0.08 * v, 0.008, decay * 0.9),
      this.partial(soft, freq * 2, 0.09 * v, 0.006, decay * 0.6),
      this.partial(soft, freq * 3, 0.04 * v, 0.005, decay * 0.35),
    ];
    this.run(amp, oscs, t + decay);
  }

  /** Rhodes: FM tine (1:1) whose brightness falls quickly, a bell tick and a soft tremolo. */
  private rhodes(freq: number, v: number, decay: number, pan: number): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime;
    const amp = this.voiceOut(pan);
    amp.gain.setValueAtTime(1, t);
    const trem = ctx.createGain();
    trem.gain.value = 0.85;
    trem.connect(amp);
    const lfo = this.osc('sine', 4.6);
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.15;
    lfo.connect(lfoGain);
    lfoGain.connect(trem.gain);
    const carrier = this.partial(trem, freq, 0.36 * v, 0.003, decay);
    const mod = this.osc('sine', freq);
    const modGain = ctx.createGain();
    modGain.gain.setValueAtTime(freq * (0.5 + v * 1.4), t);
    modGain.gain.exponentialRampToValueAtTime(freq * 0.08, t + 0.9);
    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    const bell = this.partial(trem, freq * 7.02, 0.025 * v, 0.001, 0.12);
    this.run(amp, [carrier, mod, bell, lfo], t + decay);
  }

  /** Cello: two detuned saws, a body filter, a slow bow attack and vibrato that blooms in. */
  private cello(freq: number, v: number, sustainMul: number, pan: number): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime;
    const amp = this.voiceOut(pan);
    const attack = 0.08 + (1 - v) * 0.12;
    const hold = 0.7 * sustainMul;
    const release = 1.6 * sustainMul;
    const end = t + attack + hold + release;
    const peak = 0.1 + v * 0.07;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + attack);
    amp.gain.setTargetAtTime(peak * 0.75, t + attack, 0.3);
    amp.gain.setTargetAtTime(0, t + attack + hold, release / 4);
    const body = ctx.createBiquadFilter();
    body.type = 'lowpass';
    body.frequency.setValueAtTime(Math.min(6000, freq * 3), t);
    body.frequency.linearRampToValueAtTime(Math.min(7000, freq * (4 + v * 3)), t + attack);
    body.Q.value = 0.9;
    const formant = ctx.createBiquadFilter();
    formant.type = 'peaking';
    formant.frequency.value = 900;
    formant.Q.value = 1.2;
    formant.gain.value = 5;
    body.connect(formant);
    formant.connect(amp);
    const a = this.osc('sawtooth', freq);
    const b = this.osc('sawtooth', freq);
    a.detune.value = -5;
    b.detune.value = 5;
    a.connect(body);
    b.connect(body);
    const vib = this.osc('sine', 5.3);
    const vibGain = ctx.createGain();
    vibGain.gain.setValueAtTime(0, t);
    vibGain.gain.linearRampToValueAtTime(freq * 0.006, t + attack + 0.35);
    vib.connect(vibGain);
    vibGain.connect(a.frequency);
    vibGain.connect(b.frequency);
    this.run(amp, [a, b, vib], end);
  }

  /** Sub sine under the bass for weight. */
  private sub(freq: number, v: number, decay: number): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.28 * v, t + 0.01);
    g.gain.exponentialRampToValueAtTime(1e-4, t + decay);
    osc.connect(g);
    g.connect(this.dry);
    osc.start(t);
    osc.stop(t + decay + 0.05);
    const handle = {
      stop: () => {
        g.gain.cancelScheduledValues(ctx.currentTime);
        g.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      },
    };
    this.activeFm.add(handle);
    osc.onended = () => this.activeFm.delete(handle);
  }

  /** Two-operator FM with an inharmonic ratio: a glass bell. */
  private fm(freq: number, v: number, decay: number): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime;
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const amp = ctx.createGain();
    carrier.frequency.value = freq;
    mod.frequency.value = freq * 3.53;
    modGain.gain.setValueAtTime(freq * (1.2 + v * 2.2), t);
    modGain.gain.exponentialRampToValueAtTime(freq * 0.05, t + decay * 0.5);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.22 * v, t + 0.004);
    amp.gain.exponentialRampToValueAtTime(1e-4, t + decay);
    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(amp);
    amp.connect(this.dry);
    amp.connect(this.reverbSend);
    amp.connect(this.delaySend);
    carrier.start(t);
    mod.start(t);
    carrier.stop(t + decay + 0.05);
    mod.stop(t + decay + 0.05);
    const handle = {
      stop: () => {
        amp.gain.cancelScheduledValues(ctx.currentTime);
        amp.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      },
    };
    this.activeFm.add(handle);
    carrier.onended = () => this.activeFm.delete(handle);
  }

  /** Fist: silence every ringing voice. */
  muteAll(): void {
    this.harpNode?.port.postMessage({ type: 'mute' });
    this.bassNode?.port.postMessage({ type: 'mute' });
    for (const h of this.activeFm) h.stop();
    this.activeFm.clear();
    this.setPad(null, 0);
  }

  /** Two-hand pad. `notes` = 5 MIDI notes or null to fade out; tension 0..1 brightens it. */
  setPad(notes: number[] | null, tension: number): void {
    if (!this.built || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (!notes) {
      this.padGain.gain.setTargetAtTime(0, t, 0.25);
      return;
    }
    this.padGain.gain.setTargetAtTime(1, t, 0.3);
    this.padFilter.frequency.setTargetAtTime(400 + tension * 3600, t, 0.08);
    notes.forEach((n, i) => {
      const f = midiToFreq(n, this.a4);
      for (const o of this.padOscs[i] ?? []) o.frequency.setTargetAtTime(f, t, 0.12);
    });
  }

  click(accent: boolean): void {
    if (!this.built || !this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = accent ? 1760 : 1320;
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(1e-4, t + 0.05);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + 0.06);
  }
}
