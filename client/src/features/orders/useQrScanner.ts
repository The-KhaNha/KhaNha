import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

interface Detector {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
}
type DetectorConstructor = new (options: { formats: string[] }) => Detector;

/** How often a frame is looked at: a few a second finds a QR held steady, and costs a cheap phone almost nothing. */
const SCAN_EVERY_MS = 250;

/** The browser's QR detector (Chromium on Android has it, Safari does not yet), or null: no decoder library is shipped. */
function detectorConstructor(): DetectorConstructor | null {
  return (globalThis as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector ?? null;
}

interface QrScanner {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** True while the camera is open and being read. False where the browser cannot scan or the camera was refused. */
  scanning: boolean;
}

/**
 * Opens the rear camera and calls `onScan` with the text of each QR it reads, while `active`. Where the browser has no
 * QR detector or the camera is refused it does nothing and says nothing: the caller always has a typing path.
 */
export function useQrScanner(active: boolean, onScan: (text: string) => void): QrScanner {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [live, setLive] = useState(false);
  const [refused, setRefused] = useState(false);
  const onScanRef = useRef(onScan);
  useLayoutEffect(() => {
    onScanRef.current = onScan;
  });
  const supported = detectorConstructor() !== null && Boolean(navigator.mediaDevices?.getUserMedia);

  useEffect(() => {
    const Detector = detectorConstructor();
    if (!active || !Detector || !navigator.mediaDevices?.getUserMedia) return;
    let stopped = false;
    let timer: number | undefined;
    let stream: MediaStream | null = null;

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((opened) => {
        const video = videoRef.current;
        if (stopped || !video) {
          opened.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = opened;
        video.srcObject = opened;
        void video.play().catch(() => {});
        setLive(true);
        const detector = new Detector({ formats: ['qr_code'] });
        const tick = async () => {
          try {
            const hit = (await detector.detect(video)).find((code) => code.rawValue);
            if (hit && !stopped) onScanRef.current(hit.rawValue);
          } catch {
            // A frame that cannot be read (the video is still starting): the next one will.
          }
          if (!stopped) timer = window.setTimeout(() => void tick(), SCAN_EVERY_MS);
        };
        void tick();
      })
      .catch(() => setRefused(true));

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      setLive(false);
    };
  }, [active]);

  return { videoRef, scanning: supported && !refused && live && active };
}
