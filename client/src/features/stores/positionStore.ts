import { create } from 'zustand';
import type { Position } from '../../lib/useGeolocation';

/**
 * This visit's position for Near you (P12.2, D12): in memory only, with no `persist`, so a visit to a store and back
 * keeps it and a reload forgets it. It is never sent, stored or logged: the device ranks the public list itself.
 */
export const usePositionStore = create<{
  position: Position | null;
  setPosition: (position: Position | null) => void;
}>()((set) => ({ position: null, setPosition: (position) => set({ position }) }));
