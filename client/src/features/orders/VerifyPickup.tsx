import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Banknote, Camera, UserRound } from 'lucide-react';
import type { CollectInput, Order } from '../../types/api';
import { Button } from '../../components/Button';
import { formatPrice } from '../../lib/format';
import { Input } from '../../components/Input';
import { ApiError } from '../../services/api';
import { collectOrder, verifyPickup } from '../../services/orders';
import { cn } from '../../lib/cn';
import { errorText } from '../../lib/errorText';
import { tr, useLangAttr, useT } from '../../lib/i18n';
import { useBackToClose } from '../../lib/useBackToClose';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { orderLineOptions } from '../menu/modifierRules';
import { paysAtCounter } from './orderStatus';
import { cleanCodeInput, codeFromScan, isCompleteCode, pickupHeadline } from './pickupRules';
import { useQrScanner } from './useQrScanner';

interface VerifyPickupProps {
  storeId: string;
  /** The ticket whose Hand over opened this: the order the manual check is about. */
  order: Order;
  onClose: () => void;
  /** The order the server collected; the board puts it in place of the old one and reloads what it affects. */
  onCollected: (order: Order) => void;
}

/** What the customer showed: the six digits and whether they came off a scan (QR) or the keys (CODE). */
interface Shown {
  code: string;
  method: 'QR' | 'CODE';
}

const CODES_OFF = tr('Codes are not checked here. Check the name and token instead.');
const LOCKED = tr('Too many wrong codes for this order. Check the name and token instead.');

/**
 * The check at the counter (flag `pickup_qr`): the camera where the browser can read a QR, and always a six-digit
 * field. A match shows who the order is for and one Hand over button; "Can't check the code" falls back to checking
 * the name and token by eye (recorded MANUAL). Mount it only while it is open (the ReplaceCartSheet pattern).
 */
export function VerifyPickup({ storeId, order, onClose, onCollected }: VerifyPickupProps) {
  const t = useT();
  const lang = useLangAttr();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  useBackToClose(true, onClose);
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const [typed, setTyped] = useState('');
  const [matches, setMatches] = useState<Order[] | null>(null);
  const [chosen, setChosen] = useState<Order | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [manual, setManual] = useState(false);
  /** Why only the manual way is left (locked, or codes off here); null while codes can still be checked. */
  const [manualOnly, setManualOnly] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lastScan = useRef<string | null>(null);
  const entering = !manual && manualOnly === null && matches === null;
  const { videoRef, scanning } = useQrScanner(entering && !busy, (text) => {
    const scan = codeFromScan(text);
    // The same QR stays in view after a miss: look at it once, or every frame would ask the server again.
    if (!scan || scan.payload === lastScan.current) return;
    lastScan.current = scan.payload;
    void check(scan.payload, { code: scan.code, method: 'QR' });
  });

  async function check(sent: string, what: Shown) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const found = await verifyPickup(storeId, sent);
      setShown(what);
      setMatches(found);
      setChosen(found.length === 1 ? found[0]! : null);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PICKUP_CODES_OFF') {
        setManualOnly(CODES_OFF);
        setManual(true);
        return;
      }
      if (err instanceof ApiError && err.code === 'PICKUP_LOCKED') {
        setManualOnly(LOCKED);
        setManual(true);
        return;
      }
      // Only a wrong code clears the field: after a dropped connection the same six digits are tried again.
      if (err instanceof ApiError && err.code === 'PICKUP_CODE_INVALID') setTyped('');
      // The request never reached the server: let the QR still in view be read again.
      if (what.method === 'QR' && err instanceof ApiError && err.isUnreachable)
        lastScan.current = null;
      setError(
        err instanceof ApiError && err.code === 'PICKUP_CODE_INVALID'
          ? tr('No order matches that code. Check it and try again.')
          : errorText(err, tr('Something went wrong.')),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handOver(target: Order, body: CollectInput) {
    setBusy(true);
    setError(null);
    try {
      onCollected(await collectOrder(storeId, target.id, body));
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PICKUP_LOCKED') {
        setManualOnly(LOCKED);
        setManual(true);
      } else if (err instanceof ApiError && err.code === 'PICKUP_CODES_OFF') {
        setManualOnly(CODES_OFF);
        setManual(true);
      } else if (err instanceof ApiError && err.code === 'PICKUP_CODE_INVALID') {
        setMatches(null);
        setChosen(null);
        setTyped('');
        setError(tr('That code is not right for this order. Try again.'));
      } else {
        setError(errorText(err, tr('Something went wrong.')));
      }
    } finally {
      setBusy(false);
    }
  }

  function backToCode() {
    setMatches(null);
    setChosen(null);
    setManual(false);
    setError(null);
    lastScan.current = null;
  }

  // The manual check is about the order the code matched, if one did (a lockout after a match), else the ticket.
  const target = manual ? (chosen ?? order) : chosen;

  return createPortal(
    <div
      lang={lang}
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6"
    >
      <button
        type="button"
        aria-label={t('Close')}
        onClick={onClose}
        tabIndex={-1}
        className="absolute inset-0 animate-fade-in bg-overlay/45 backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="verify-pickup-title"
        tabIndex={-1}
        className="relative max-h-dvh w-full animate-sheet-up overflow-y-auto rounded-t-card bg-surface p-5 pb-safe shadow-float outline-none md:max-w-[440px] md:animate-scale-in md:rounded-card"
      >
        <h2 id="verify-pickup-title" className="text-title font-extrabold leading-tight">
          {manual ? t('Check at the counter') : t('Check the pickup code')}
        </h2>

        {target ? (
          <div className="mt-4">
            <p className="text-number font-extrabold tabular-nums leading-none">
              {pickupHeadline(target)}
            </p>
            <p className="mt-3 flex items-start gap-1.5 text-body font-semibold">
              <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 wrap-anywhere">
                <bdi>{target.customerName}</bdi>
              </span>
            </p>
            <ul className="mt-3 space-y-1 text-body">
              {target.items.map((item) => (
                <li key={item.id} className="wrap-anywhere">
                  <span className="font-bold tabular-nums">{item.quantity} ×</span> {item.name}
                  {orderLineOptions(item) && (
                    <span className="block font-semibold">{orderLineOptions(item)}</span>
                  )}
                </li>
              ))}
            </ul>
            {paysAtCounter(target) && (
              <p className="mt-3 flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-lead font-extrabold tabular-nums text-brand-700">
                <Banknote className="h-5 w-5 shrink-0" aria-hidden />
                {/* One key with the amount in it: Hindi puts it before the verb. */}
                {t('Collect {amount}', { amount: formatPrice(target.total) })}
              </p>
            )}
            {manual && (
              <p className="mt-3 text-caption text-muted">
                {manualOnly
                  ? t(manualOnly)
                  : t('Only confirm once you have checked their name and token.')}
              </p>
            )}
          </div>
        ) : matches && matches.length > 1 ? (
          <div className="mt-4">
            <p className="text-body text-muted">
              {t('More than one order has this code. Pick the number the customer shows.')}
            </p>
            <ul className="mt-3 space-y-2">
              {matches.map((match) => (
                <li key={match.id}>
                  <Button size="lg" fullWidth variant="secondary" onClick={() => setChosen(match)}>
                    {pickupHeadline(match)}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <form
            className="mt-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (isCompleteCode(typed)) void check(typed, { code: typed, method: 'CODE' });
            }}
          >
            {/* One element for the camera's whole life (a stream is bound to it); hidden until the camera is live. */}
            <div
              className={cn(
                'relative mb-4 overflow-hidden rounded-card bg-overlay',
                !scanning && 'hidden',
              )}
            >
              <video
                ref={videoRef}
                muted
                playsInline
                aria-label={t("Camera: point it at the customer's QR code")}
                className="aspect-video w-full object-cover"
              />
              <p className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-overlay/60 py-1.5 text-caption font-semibold text-white">
                <Camera className="h-4 w-4" aria-hidden /> {t('Scanning for the QR')}
              </p>
            </div>
            <Input
              label={t('Or type the 6-digit code')}
              value={typed}
              onChange={(event) => setTyped(cleanCodeInput(event.target.value))}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              data-autofocus
              error={error ? t(error) : undefined}
              className="[&_input]:h-16 [&_input]:text-center [&_input]:text-title [&_input]:font-extrabold [&_input]:tracking-widest [&_input]:tabular-nums"
            />
            <Button
              type="submit"
              size="lg"
              fullWidth
              className="mt-3"
              loading={busy}
              disabled={!isCompleteCode(typed)}
            >
              {t('Check code')}
            </Button>
          </form>
        )}

        {target && error && (
          <p role="alert" className="mt-3 text-caption font-semibold text-brand-700">
            {t(error)}
          </p>
        )}

        <div className="mt-4 space-y-2 pb-2">
          {target && (
            <Button
              data-testid="journey-handover"
              size="lg"
              fullWidth
              loading={busy}
              onClick={() =>
                void handOver(
                  target,
                  manual || !shown
                    ? { method: 'MANUAL' }
                    : { method: shown.method, code: shown.code },
                )
              }
            >
              {manual ? t('Checked the name and token') : t('Hand over')}
            </Button>
          )}
          {(target || matches) && !manualOnly && (
            <Button variant="ghost" fullWidth onClick={backToCode} disabled={busy}>
              {t('Try another code')}
            </Button>
          )}
          {!manual && !manualOnly && (
            <Button variant="ghost" fullWidth onClick={() => setManual(true)} disabled={busy}>
              {t('Can’t check the code')}
            </Button>
          )}
          <Button variant="ghost" fullWidth onClick={onClose}>
            {t('Close')}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
