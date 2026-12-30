import { SCALES, type ScaleId } from './scales';

export type Timbre = 'crystal' | 'kalimba' | 'handpan' | 'harp' | 'rhodes' | 'cello' | 'bass';
export type Mode = 'beginner' | 'musician' | 'virtuoso';
/** Mood / kayfiyat: picks the two middle voices, the Beginner scale and the effects. */
export type Mood = 'joyful' | 'calm' | 'sad' | 'romantic';

export const MOODS: Mood[] = ['joyful', 'calm', 'sad', 'romantic'];

/** Stable order for OSC indices (old ids keep 0, 1, 2) and MIDI channels. */
export const TIMBRES: Timbre[] = [
  'crystal',
  'harp',
  'bass',
  'kalimba',
  'handpan',
  'rhodes',
  'cello',
];

/** Voices for the "short" and "long" tiers of each mood. */
export const MOOD_VOICES: Record<Mood, [Timbre, Timbre]> = {
  joyful: ['kalimba', 'rhodes'],
  calm: ['handpan', 'rhodes'],
  sad: ['handpan', 'cello'],
  romantic: ['kalimba', 'cello'],
};

/** Scale used in Beginner mode for each mood (always pentatonic, so nothing clashes). */
export const MOOD_SCALE: Record<Mood, ScaleId> = {
  joyful: 'majorPentatonic',
  calm: 'majorPentatonic',
  sad: 'minorPentatonic',
  romantic: 'minorPentatonic',
};

/** Length ratios (of the screen diagonal) where one tier ends and the next begins. */
export const TIER_LIMITS = [0.14, 0.26, 0.4, 0.58] as const;

/** The five voices from shortest to longest string for a mood. */
export function tiersFor(mood: Mood): Timbre[] {
  const [short, long] = MOOD_VOICES[mood];
  return ['crystal', short, 'harp', long, 'bass'];
}

/** Timbre is chosen by string length relative to the screen diagonal: 5 tiers. */
export function timbreFor(lengthRatio: number, mood: Mood = 'joyful'): Timbre {
  let i = 0;
  while (i < TIER_LIMITS.length && lengthRatio >= (TIER_LIMITS[i] as number)) i++;
  return tiersFor(mood)[i] as Timbre;
}

export interface Tuning {
  scale: ScaleId;
  tonic: number; // 0 = C … 11 = B
  octaves: number;
  baseOctave: number; // MIDI octave of the lowest note (4 → C3 = 48)
}

export function tuningForMode(mode: Mode, scale: ScaleId, tonic: number, mood?: Mood): Tuning {
  if (mode === 'beginner')
    return {
      scale: mood ? MOOD_SCALE[mood] : 'minorPentatonic',
      tonic: 0,
      octaves: 2,
      baseOctave: 4,
    };
  if (mode === 'musician') return { scale, tonic, octaves: 3, baseOctave: 3 };
  return { scale, tonic, octaves: 4, baseOctave: 3 };
}

/** All playable MIDI notes for a tuning, ascending. */
export function scaleNotes(t: Tuning): number[] {
  const steps = SCALES[t.scale];
  const notes: number[] = [];
  const base = t.baseOctave * 12 + t.tonic;
  for (let o = 0; o < t.octaves; o++) for (const s of steps) notes.push(base + o * 12 + s);
  notes.push(base + t.octaves * 12);
  return notes;
}

/**
 * Longer strings sound lower, like a real harp. A length ratio of ~0.05 maps to the
 * top note and ~0.9 to the bottom note; the result is snapped to the nearest scale step.
 */
export function noteForLength(lengthRatio: number, t: Tuning): number {
  const notes = scaleNotes(t);
  const r = Math.min(1, Math.max(0, (lengthRatio - 0.05) / 0.85));
  // Perceptual curve: halving the length should feel like going up an octave.
  const pos = 1 - Math.log2(1 + r * 3) / 2;
  const idx = Math.round(pos * (notes.length - 1));
  return notes[Math.min(notes.length - 1, Math.max(0, idx))] as number;
}

/** Continuous (unsnapped) pitch used for pitch bend while a string is stretched. */
export function continuousNoteForLength(lengthRatio: number, t: Tuning): number {
  const notes = scaleNotes(t);
  const lo = notes[0] as number;
  const hi = notes[notes.length - 1] as number;
  const r = Math.min(1, Math.max(0, (lengthRatio - 0.05) / 0.85));
  const pos = 1 - Math.log2(1 + r * 3) / 2;
  return lo + pos * (hi - lo);
}
