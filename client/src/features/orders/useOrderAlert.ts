import { useCallback, useEffect, useRef, useState } from 'react';
import type { Order } from '../../types/api';
import { newPlacedOrders } from './staffBoardRules';
import { buzz } from '../../lib/buzz';
import { alertKnown } from './boardMemory';

type AudioContextCtor = typeof AudioContext;

// A device preference (no personal data), kept through sign-out. Storage may be blocked: the switch then just starts off.
const SOUND_KEY = 'khanha_board_sound';

function savedOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) === '1';
  } catch {
    return false;
  }
}

function saveOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(SOUND_KEY, '1');
    else localStorage.removeItem(SOUND_KEY);
  } catch {
    // Nothing to do: the choice is only a convenience.
  }
}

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
 * The board's sound switch: a chime and a buzz when an order is PLACED that the previous poll did not hold. The choice is
 * remembered on this device (`khanha_board_sound`). A browser lets sound start only from a gesture: the tap that turns the
 * switch on creates the AudioContext, and when the saved choice is on after a reload the first tap or key press anywhere
 * does (until then the switch shows on but the chime is silent).
 */
export function useOrderAlert(orders: Order[] | null, storeId: string | undefined) {
  const [on, setOn] = useState(() => audioContextCtor() !== undefined && savedOn());
  const ctx = useRef<AudioContext | null>(null);
  // The list already looked at: a switch of store must not file the last store's list under the new one.
  const handled = useRef<Order[] | null>(null);
  const onRef = useRef(on);
  useEffect(() => {
    onRef.current = on;
  });

  useEffect(() => {
    if (!orders || !storeId || orders === handled.current) return;
    handled.current = orders;
    // Kept outside the component, per store: the first load of a store is never "new", and an order that arrived while
    // another page was up still rings.
    const fresh = newPlacedOrders(alertKnown.get(storeId) ?? null, orders);
    alertKnown.set(storeId, new Set(orders.map((o) => o.id)));
    if (fresh.length === 0 || !onRef.current) return;
    if (ctx.current) playChime(ctx.current);
    buzz([200, 100, 200]);
  }, [orders, storeId]);

  // Release the audio device when the board unmounts; a reopened board makes a fresh context on its next tap.
  useEffect(
    () => () => {
      void ctx.current?.close();
      ctx.current = null;
    },
    [],
  );

  const start = useCallback(() => {
    const Ctor = audioContextCtor();
    if (Ctor && !ctx.current) ctx.current = new Ctor();
    return ctx.current?.resume();
  }, []);

  // Restored on after a reload: no gesture yet, so the first one anywhere starts the audio. WebKit lets audio start only
  // while a tap is still fresh (`isActive`, not `hasBeenActive`), and a refused resume() stays pending, so the listeners
  // stay until it resolves. `pointerup` is there because a touch's `pointerdown` does not count as a gesture.
  useEffect(() => {
    if (!on || ctx.current) return;
    const events = ['pointerdown', 'pointerup', 'keydown'] as const;
    const stop = () => events.forEach((e) => window.removeEventListener(e, go));
    const go = () => void start()?.then(stop);
    events.forEach((e) => window.addEventListener(e, go));
    // A page reached by a tap (board to chats) may start at once.
    if (navigator.userActivation?.isActive) go();
    return stop;
  }, [on, start]);

  const toggle = useCallback(
    (next: boolean) => {
      if (next) start();
      saveOn(next);
      setOn(next);
    },
    [start],
  );

  return { on, toggle, supported: audioContextCtor() !== undefined };
}
