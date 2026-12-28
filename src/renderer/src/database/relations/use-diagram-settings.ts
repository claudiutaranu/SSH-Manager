import { create } from 'zustand';

import { readSaved, saveSetting } from '../../helpers/saved-setting.js';
import type { Direction } from './diagram-layout.js';

const PULSES_KEY = 'relation-pulses';
const DIRECTION_KEY = 'diagram-direction';

/** On, unless the user turned it off here, or asked the whole computer for less motion. */
function readPulses(): boolean {
  const saved = readSaved(PULSES_KEY);
  return saved === null ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches : saved === 'on';
}

type DiagramSettings = {
  /** Whether a light travels along the lines. */
  hasPulses: boolean;
  direction: Direction;
  togglePulses: () => void;
  setDirection: (direction: Direction) => void;
};

/** Shared by every open diagram, and kept for the next time. */
export const useDiagramSettings = create<DiagramSettings>()((set, get) => ({
  hasPulses: readPulses(),
  direction: readSaved(DIRECTION_KEY) === 'down' ? 'down' : 'right',
  togglePulses: () => {
    const hasPulses = !get().hasPulses;
    set({ hasPulses });
    saveSetting(PULSES_KEY, hasPulses ? 'on' : 'off');
  },
  setDirection: (direction) => {
    set({ direction });
    saveSetting(DIRECTION_KEY, direction);
  },
}));
