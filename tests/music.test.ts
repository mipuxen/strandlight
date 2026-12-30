import { describe, expect, it } from 'vitest';
import {
  MOODS,
  MOOD_VOICES,
  noteForLength,
  scaleNotes,
  tiersFor,
  timbreFor,
  tuningForMode,
} from '../src/core/music/mapping';
import { SCALES, midiToFreq, midiName } from '../src/core/music/scales';

describe('timbre by length', () => {
  it('maps five lengths to five voices', () => {
    expect(timbreFor(0.1, 'joyful')).toBe('crystal');
    expect(timbreFor(0.2, 'joyful')).toBe('kalimba');
    expect(timbreFor(0.33, 'joyful')).toBe('harp');
    expect(timbreFor(0.5, 'joyful')).toBe('rhodes');
    expect(timbreFor(0.7, 'joyful')).toBe('bass');
  });

  it('every mood keeps crystal, harp and bass and adds two of its own', () => {
    for (const m of MOODS) {
      const tiers = tiersFor(m);
      expect(tiers).toHaveLength(5);
      expect([tiers[0], tiers[2], tiers[4]]).toEqual(['crystal', 'harp', 'bass']);
      expect(tiers.slice(1, 4).filter((x) => x !== 'harp')).toEqual(MOOD_VOICES[m]);
    }
    expect(timbreFor(0.5, 'sad')).toBe('cello');
    expect(timbreFor(0.2, 'calm')).toBe('handpan');
  });

  it('Beginner scale follows the mood', () => {
    expect(tuningForMode('beginner', 'lydian', 7, 'joyful').scale).toBe('majorPentatonic');
    expect(tuningForMode('beginner', 'lydian', 7, 'sad').scale).toBe('minorPentatonic');
  });
});

describe('notes', () => {
  it('Beginner is always C minor pentatonic over 2 octaves', () => {
    const t = tuningForMode('beginner', 'lydian', 7);
    expect(t.scale).toBe('minorPentatonic');
    expect(t.tonic).toBe(0);
    expect(scaleNotes(t)).toHaveLength(SCALES.minorPentatonic.length * 2 + 1);
  });

  it('never produces a note outside the scale', () => {
    const t = tuningForMode('musician', 'hijaz', 2);
    const allowed = new Set(scaleNotes(t));
    for (let r = 0; r <= 1; r += 0.01) expect(allowed.has(noteForLength(r, t))).toBe(true);
  });

  it('longer strings sound lower', () => {
    const t = tuningForMode('beginner', 'minorPentatonic', 0);
    expect(noteForLength(0.8, t)).toBeLessThan(noteForLength(0.1, t));
  });

  it('tunes A4 and names notes', () => {
    expect(midiToFreq(69)).toBe(440);
    expect(midiToFreq(69, 432)).toBe(432);
    expect(midiToFreq(81)).toBeCloseTo(880);
    expect(midiName(60)).toBe('C4');
  });
});
