import type { Timbre } from '../music/mapping';

export interface Theme {
  id: 'neon-cosmos' | 'golden-harp' | 'white-silk';
  background: string;
  colors: Record<Timbre, string>;
  /** Base line width in CSS pixels. */
  width: number;
  font: string;
  bloom: number;
}

export const THEMES: Theme[] = [
  {
    id: 'neon-cosmos',
    background: '#05060F',
    colors: {
      crystal: '#7CF7FF',
      kalimba: '#8CFFB4',
      handpan: '#8FA8FF',
      harp: '#FF4FD8',
      rhodes: '#FF8A5C',
      cello: '#B47CFF',
      bass: '#FFC857',
    },
    width: 2.2,
    font: "'Sora', system-ui, sans-serif",
    bloom: 1.15,
  },
  {
    id: 'golden-harp',
    background: '#0E0904',
    colors: {
      crystal: '#FFE3A3',
      kalimba: '#FFF0C2',
      handpan: '#E9C77E',
      harp: '#F2A93B',
      rhodes: '#E88B4E',
      cello: '#D9774F',
      bass: '#C8703A',
    },
    width: 2,
    font: "'Inter', system-ui, sans-serif",
    bloom: 1.0,
  },
  {
    id: 'white-silk',
    background: '#000000',
    colors: {
      crystal: '#FFFFFF',
      kalimba: '#F3F5F8',
      handpan: '#EAEDF1',
      harp: '#E2E6EB',
      rhodes: '#D3D8DF',
      cello: '#C6CCD4',
      bass: '#B8BEC8',
    },
    width: 1.1,
    font: "'Manrope', system-ui, sans-serif",
    bloom: 0.7,
  },
];

export const themeById = (id: string): Theme =>
  THEMES.find((t) => t.id === id) ?? (THEMES[0] as Theme);
