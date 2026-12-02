import { useMemo } from 'react';
import { encode } from 'uqr';
import { cn } from '../lib/cn';

interface QrCodeProps {
  value: string;
  /** What a screen reader hears; the code is for a scanner, so say what it is for. */
  label: string;
  className?: string;
}

/** Quiet zone in modules: the spec asks for four, and a scanner needs it on every side. */
const QUIET = 4;

/**
 * A QR code as one SVG path (no canvas, no image to download). Dark modules are `--color-on-gold` and the zone around
 * them `--color-qr-quiet`, both fixed in dark mode too: scanners need dark on light. Lazy-load it (it pulls in the
 * encoder, the card's only dependency): PickupCard does.
 */
export default function QrCode({ value, label, className }: QrCodeProps) {
  const { size, path } = useMemo(() => {
    const { data, size: modules } = encode(value, { ecc: 'M', border: 0 });
    let d = '';
    data.forEach((row, y) => {
      // One rect per run of dark modules in a row, not per module: a third of the path.
      let x = 0;
      while (x < row.length) {
        if (!row[x]) {
          x += 1;
          continue;
        }
        const start = x;
        while (x < row.length && row[x]) x += 1;
        d += `M${start + QUIET} ${y + QUIET}h${x - start}v1h${start - x}z`;
      }
    });
    return { size: modules + QUIET * 2, path: d };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className={cn('block aspect-square bg-qr-quiet text-on-gold', className)}
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
}
