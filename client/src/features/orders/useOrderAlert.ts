import { useCallback, useEffect, useRef, useState } from 'react';
import type { Order } from '../../types/api';
import { newPlacedOrders } from './staffBoardRules';

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  return (
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext
  );
}

/** Two short rising notes, made with an oscillator: no audio file to download. */
function playChime(ctx: AudioContext): void {
  const at = ctx.currentTime;
  [660, 880].forEach((hz, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.2, at + i * 0.18);
    gain.gain.exponentialRampToValueAtTime(0.001, at + i * 0.18 + 0.16);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at + i * 0.18);
    osc.stop(at + i * 0.18 + 0.17);
  });
}

/**
 * The board's sound switch: a chime and a buzz when an order is PLACED that the previous poll did not hold. Off until
 * the tap that turns it on, which also creates the AudioContext (a browser lets sound start only from a tap). The
 * switch lives in memory: it is off again after a reload, so nothing new is stored on the device.
 */
export function useOrderAlert(orders: Order[] | null) {
  const [on, setOn] = useState(false);
  const ctx = useRef<AudioContext | null>(null);
  // The ids the previous poll held; null until the first load, whose orders are never "new".
  const known = useRef<ReadonlySet<string> | null>(null);
  // The store those ids belong to: switching store (/staff/:storeSlug, the page stays mounted) starts afresh, or every
  // order already waiting there would ring as new.
  const knownStore = useRef<string | null>(null);
  const onRef = useRef(on);
  useEffect(() => {
    onRef.current = on;
  });

  useEffect(() => {
    if (!orders) return;
    const store = orders[0]?.store.id;
    if (store && store !== knownStore.current) {
      if (knownStore.current !== null) known.current = null;
      knownStore.current = store;
    }
    const fresh = newPlacedOrders(known.current, orders);
    known.current = new Set(orders.map((o) => o.id));
    if (fresh.length === 0 || !onRef.current) return;
    if (ctx.current) playChime(ctx.current);
    navigator.vibrate?.([200, 100, 200]);
  }, [orders]);

  // Release the audio device when the board unmounts; a reopened board makes a fresh context on its next tap.
  useEffect(
    () => () => {
      void ctx.current?.close();
      ctx.current = null;
    },
    [],
  );

  const toggle = useCallback((next: boolean) => {
    if (next) {
      const Ctor = audioContextCtor();
      if (Ctor && !ctx.current) ctx.current = new Ctor();
      void ctx.current?.resume();
    }
    setOn(next);
  }, []);

  return { on, toggle, supported: audioContextCtor() !== undefined };
}
