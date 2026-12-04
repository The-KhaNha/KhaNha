import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Check, CircleAlert, ShoppingBag } from 'lucide-react';
import { Button, ButtonLink } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { Input, Textarea } from '../components/Input';
import { Price } from '../components/Price';
import { Skeleton } from '../components/Skeleton';
import { selectUser, useAuthStore } from '../features/auth/authStore';
import {
  NAME_MAX_LENGTH,
  NOTE_MAX_LENGTH,
  errorOnBlur,
  errorOnChange,
  validateName,
  validateNote,
  validatePhone,
} from '../features/auth/validation';
import {
  describeProblems,
  isItemErrorCode,
  lineProblem,
  orderItems,
  problemLabel,
} from '../features/cart/cartRules';
import {
  selectLimits,
  selectLines,
  selectMenuHref,
  selectStoreName,
  selectTotal,
  useCartStore,
  type CartLine,
} from '../features/cart/cartStore';
import { useCheckoutDraftStore } from '../features/checkout/checkoutDraftStore';
import { useCheckoutQuote } from '../features/checkout/useCheckoutQuote';
import { useMenu } from '../features/menu/useMenu';
import { ApiError } from '../services/api';
import { createOrder } from '../services/orders';
import { cn } from '../lib/cn';
import { formatPrepRange, formatPrice } from '../lib/format';
import { scrollBehavior } from '../lib/useReducedMotion';
import { optionsLabel } from '../features/menu/modifierRules';

/** The API's field names for the pickup inputs, which carry the same names, mapped to this form's error keys. */
const FORM_FIELD = { customerName: 'name', customerPhone: 'phone', note: 'note' } as const;

/** How long the green "Order placed" state shows before the success screen takes over. */
const PAID_HOLD_MS = 500;

/** What was just ordered: shown during the "Order placed" hold after the cart has already been emptied. */
interface Receipt {
  lines: CartLine[];
  total: number;
}

export function CheckoutPage() {
  const lines = useCartStore(selectLines);
  const limits = useCartStore(selectLimits);
  const total = useCartStore(selectTotal);
  const menuHref = useCartStore(selectMenuHref);
  const clear = useCartStore((s) => s.clear);
  const fix = useCartStore((s) => s.fix);
  const setAvailability = useCartStore((s) => s.setAvailability);
  const syncPrices = useCartStore((s) => s.syncPrices);
  const storeId = useCartStore((s) => s.storeId);
  const storeName = useCartStore(selectStoreName);
  const user = useAuthStore(selectUser);
  const navigate = useNavigate();
  // Refreshes each line's stock limit from the live menu on arrival. Prices are left alone, except on the load a
  // PRICE_CHANGED refusal asks for: then the cart takes the new price, so the next Pay shows what it will charge.
  // Until that load lands, Pay stays off: the price on screen is the one the server just refused.
  const { menu, error: menuError, retry: reloadMenu } = useMenu();
  const repriceOnLoad = useRef(false);
  const [repricing, setRepricing] = useState(false);
  useEffect(() => {
    if (!menu || !repriceOnLoad.current) return;
    repriceOnLoad.current = false;
    setRepricing(false);
    syncPrices(
      menu.categories.flatMap((category) => category.items),
      menu.modifierGroups,
    );
  }, [menu, syncPrices]);
  /** A refusal about the cart, from the quote or from Pay: reprice, flag the line, or reload the menu. */
  function applyCartRefusal(refusal: ApiError) {
    // Closed or paused since the menu was read: the cart stays; the refreshed menu shows the state.
    if (refusal.code === 'STORE_CLOSED' || refusal.code === 'STORE_PAUSED') reloadMenu();
    // A line's options no longer fit the item (a group made required, an option switched off): the server's message
    // names the group, and the fresh menu has the item's current choices. From the quote too: retrying the same
    // options would be refused again, and Pay waits for a quote.
    if (refusal.code === 'MODIFIER_REQUIRED' || refusal.code === 'MODIFIER_INVALID') reloadMenu();
    if (refusal.code === 'PRICE_CHANGED') {
      repriceOnLoad.current = true;
      setRepricing(true);
      reloadMenu();
    }
    // The server names the line it refused and how many are left: record that so the summary highlights it.
    if (isItemErrorCode(refusal.code) && refusal.details?.menuItemId)
      setAvailability(refusal.details.menuItemId, refusal.details.available ?? 0);
  }
  // What the server would promise for this cart (P6.1), asked on arrival and on every cart change. Pay waits for it.
  const items = useMemo(() => orderItems(lines), [lines]);
  const {
    quote,
    error: quoteError,
    loading: quoting,
    retry: retryQuote,
  } = useCheckoutQuote(items, storeId, applyCartRefusal);

  // That load failed: the error card, already scrolled into view, says so and retries it.
  const repriceError = repricing ? menuError : null;

  // The form lives in the session draft, so a refresh or Back mid-checkout keeps what was typed; the profile only
  // fills a field that was never touched.
  const draft = useCheckoutDraftStore();
  const name = draft.name ?? user?.name ?? '';
  const phone = draft.phone ?? user?.phone ?? '';
  const note = draft.note ?? '';
  const [errors, setErrors] = useState<{ name?: string; phone?: string; note?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  const [paid, setPaid] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const holdTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  // A failed Pay puts its reason where the customer is looking: the error is scrolled into view and focused (a line
  // error sits at the top of the form, far above the button that was pressed). Again whenever a price reload fails or
  // is retried: its Try Again lives in that card and unmounts when pressed, so the card takes focus back and comes back
  // into view if the retry fails while the customer has scrolled away.
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!error) return;
    errorRef.current?.scrollIntoView?.({ block: 'center', behavior: scrollBehavior() });
    errorRef.current?.focus({ preventScroll: true });
  }, [error, repriceError]);

  const shownLines = receipt?.lines ?? lines;
  const shownTotal = receipt?.total ?? total;

  // Lines the shop can't fulfil as they stand: flagged by the menu refresh or by the server's refusal.
  const flagged = paid ? [] : lines.filter((line) => lineProblem(line, limits, lines) !== null);
  const blocked = flagged.length > 0;
  // A paused store takes no orders: say why before Pay, not after. Opening hours are left to the server's answer.
  const paused = !paid && menu?.store.openState === 'PAUSED' ? menu.store : null;
  // An API without the quote route (a new page before its server, mid-deploy) answers 404: Pay goes ahead without it,
  // and a store that is really gone gets the same answer from Pay.
  const quoteMissing = quoteError?.code === 'NOT_FOUND';
  const payDisabled = paid || blocked || repricing || paused !== null || (!quote && !quoteMissing);
  // A cart problem the flagged lines or the reprice already show is not shown twice.
  const quoteFailure = quoteError && !blocked && !repricing ? quoteError : null;
  // An error about one specific line; anything else gets the plain retry block.
  const itemError = error && isItemErrorCode(error.code) ? error : null;

  if (lines.length === 0 && !paid) {
    return (
      <EmptyState
        icon={ShoppingBag}
        title="Your cart is empty."
        description="Add a few items before checking out."
        action={
          <ButtonLink to={menuHref} size="lg">
            Browse Menu
          </ButtonLink>
        }
      />
    );
  }

  async function placeOrder() {
    const nextErrors = {
      name: validateName(name),
      phone: validatePhone(phone),
      note: validateNote(note),
    };
    setErrors(nextErrors);
    if (nextErrors.name || nextErrors.phone || nextErrors.note) return;

    setSubmitting(true);
    setError(null);
    try {
      const trimmedPhone = phone.trim();
      const trimmedNote = note.trim();
      // The same key on every retry of this attempt: a lost response can never turn into a second order.
      const order = await createOrder({
        // The price on screen goes with each line (orderItems): a price moved since it was added is refused
        // (PRICE_CHANGED) instead of charged, and the cart reprices below.
        items: orderItems(lines),
        ...(storeId ? { storeId } : {}),
        customerName: name.trim(),
        ...(trimmedPhone ? { customerPhone: trimmedPhone } : {}),
        ...(trimmedNote ? { note: trimmedNote } : {}),
        idempotencyKey: draft.ensureKey(),
      });
      // Commit the green "Paid" state and the receipt first, then empty the cart right away: the
      // summary keeps showing what was paid for, and leaving early can't strand paid items in the cart.
      flushSync(() => {
        setSubmitting(false);
        setPaid(true);
        setReceipt({ lines, total });
      });
      clear();
      draft.reset();
      holdTimer.current = window.setTimeout(() => {
        navigate(`/orders/${order.id}/success`, { replace: true, state: { order } });
      }, PAID_HOLD_MS);
    } catch (err) {
      const apiError =
        err instanceof ApiError ? err : new ApiError(0, 'UNKNOWN', 'Something went wrong.');
      // The key already placed an order for a different cart (a Pay whose answer was lost, then the cart changed):
      // that order stands, and the next Pay is a new attempt with a new key for what is in the cart now.
      if (apiError.code === 'IDEMPOTENCY_KEY_REUSED') draft.dropKey();
      applyCartRefusal(apiError);
      // A rejected field (a phone the server will not take) is shown on that field, not in a banner above Pay.
      const apiField = apiError.details?.field;
      if (apiError.code === 'VALIDATION_ERROR' && apiField && apiField in FORM_FIELD) {
        const key = FORM_FIELD[apiField as keyof typeof FORM_FIELD];
        setErrors((prev) => ({ ...prev, [key]: apiError.message }));
        setSubmitting(false);
        document.querySelector<HTMLElement>(`[name="${apiField}"]`)?.focus();
        return;
      }
      setError(apiError);
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting || payDisabled) return;
    void placeOrder();
  }

  /** Trims every flagged line to what is left (or drops it), so the customer can pay again right here. */
  function fixCart() {
    for (const line of flagged) fix(line.lineKey);
    setError(null);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="pt-4 animate-fade-up">
      {(blocked || itemError) && (
        <div ref={itemError ? errorRef : undefined} tabIndex={-1} className="focus:outline-none">
          <ErrorState
            compact
            className="mb-4"
            title={
              itemError ? itemErrorMessage(itemError, lines) : describeProblems(flagged, limits)
            }
            message={blocked ? "We've highlighted it below." : 'Go back to your cart to change it.'}
            actions={
              <>
                {blocked && (
                  <Button size="lg" onClick={fixCart}>
                    Fix cart
                  </Button>
                )}
                <Button variant="secondary" onClick={() => navigate('/cart')}>
                  Back to cart
                </Button>
              </>
            }
          />
        </div>
      )}

      <Card padding="lg">
        <h2 className="eyebrow wrap-anywhere text-muted">
          Your order{storeName ? ` from ${storeName}` : ''}
        </h2>
        <ul className="mt-3 space-y-2.5 text-body font-medium">
          {shownLines.map((line) => {
            const problem = paid ? null : lineProblem(line, limits, lines);
            return (
              <li
                key={line.lineKey}
                data-flagged={problem ? true : undefined}
                className={cn(
                  'flex items-baseline justify-between gap-3',
                  problem && '-mx-2.5 rounded-xl px-2.5 py-2 ring-2 ring-brand-500',
                )}
              >
                <span className="min-w-0">
                  <span className="line-clamp-2 wrap-anywhere">
                    <span className="font-extrabold tabular-nums">{line.quantity} ×</span>{' '}
                    {line.name}
                  </span>
                  {line.options.length > 0 && (
                    <span className="block wrap-anywhere text-caption text-muted">
                      {optionsLabel(line.options)}
                    </span>
                  )}
                  {problem && (
                    <span className="mt-0.5 inline-flex items-center gap-1 text-xs font-bold text-brand-700">
                      <CircleAlert className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
                      {problemLabel(problem)}
                    </span>
                  )}
                </span>
                <Price value={line.unitPrice * line.quantity} className="shrink-0 font-bold" />
              </li>
            );
          })}
        </ul>
      </Card>

      <Card padding="lg" className="mt-4 space-y-4">
        <h2 className="eyebrow text-muted">Pickup details</h2>
        <Input
          label="Name"
          name="customerName"
          autoComplete="name"
          placeholder="Who's picking up?"
          maxLength={NAME_MAX_LENGTH}
          value={name}
          onChange={(e) => {
            draft.setField('name', e.target.value);
            setErrors(errorOnChange('name', validateName(e.target.value)));
          }}
          onBlur={() => setErrors(errorOnBlur('name', validateName(name)))}
          error={errors.name}
        />
        <Input
          label="Phone"
          hint="Optional"
          type="tel"
          name="customerPhone"
          autoComplete="tel"
          inputMode="tel"
          placeholder="98765 43210"
          value={phone}
          onChange={(e) => {
            draft.setField('phone', e.target.value);
            setErrors(errorOnChange('phone', validatePhone(e.target.value)));
          }}
          onBlur={() => setErrors(errorOnBlur('phone', validatePhone(phone)))}
          error={errors.phone}
        />
        <Textarea
          label="Note for the kitchen"
          hint={`Optional · ${note.length}/${NOTE_MAX_LENGTH}`}
          name="note"
          placeholder="e.g. Less spicy"
          maxLength={NOTE_MAX_LENGTH}
          value={note}
          onChange={(e) => draft.setField('note', e.target.value)}
          error={errors.note}
        />
      </Card>

      {paused && (
        <p role="status" className="mt-4 rounded-2xl bg-gold-50 px-4 py-3 text-sm text-gold-700">
          <b>{paused.name} isn't taking orders right now.</b> {paused.openLabel}
        </p>
      )}

      {error && !itemError && error.code === 'IDEMPOTENCY_KEY_REUSED' && (
        <div ref={errorRef} tabIndex={-1} className="mt-4 focus:outline-none">
          <ErrorState
            compact
            title="Your earlier order went through."
            message={error.message}
            actions={
              error.details?.orderId && (
                <ButtonLink variant="secondary" to={`/orders/${error.details.orderId}`}>
                  View order #{error.details.orderNumber}
                </ButtonLink>
              )
            }
          />
        </div>
      )}

      {/* No Retry of its own: Pay, right below, is the retry. Unless the new price failed to load: Pay is off until it
          does, so this card retries that load (a second card below it would sit off screen on a phone). `code` turns
          CLIENT_RELOAD_REQUIRED (sign-in failed to load) into a Reload, the one thing that can help. */}
      {error && !itemError && error.code !== 'IDEMPOTENCY_KEY_REUSED' && (
        <div ref={errorRef} tabIndex={-1} className="mt-4 focus:outline-none">
          <ErrorState
            compact
            title="Your order didn't go through."
            message={
              repriceError
                ? `${error.message} We can't place your order until the new price loads.`
                : error.message
            }
            unreachable={(repriceError ?? error).isUnreachable}
            code={error.code}
            onRetry={repriceError ? reloadMenu : undefined}
          />
        </div>
      )}

      <Card padding="lg" className="mt-4">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div>
            <p className="eyebrow text-muted">Total to pay</p>
            <Price
              value={shownTotal}
              className="mt-1.5 block text-display font-extrabold leading-none"
            />
          </div>
          <p className="max-w-[9rem] text-right text-caption leading-snug text-muted">
            No taxes or fees. Exactly what you saw.
          </p>
        </div>
        {!paid && (
          <div className="mt-4" aria-live="polite">
            {repriceError && !error ? (
              // A quote's PRICE_CHANGED has no Pay error card to carry this retry, and Pay is off until the prices load.
              <ErrorState
                compact
                title="We couldn't load the new prices."
                message="We can't place your order until they load."
                unreachable={repriceError.isUnreachable}
                code={repriceError.code}
                onRetry={reloadMenu}
              />
            ) : quote ? (
              <p className="text-body font-semibold">
                Ready in {formatPrepRange(quote.etaMinutes.low, quote.etaMinutes.high)}
              </p>
            ) : quoteFailure ? (
              <ErrorState
                compact
                title="We couldn't check the wait."
                message={quoteFailure.message}
                unreachable={quoteFailure.isUnreachable}
                code={quoteFailure.code}
                onRetry={retryQuote}
              />
            ) : quoting || repricing ? (
              <Skeleton className="h-6 w-48" />
            ) : null}
          </div>
        )}
        <p className="mt-4 text-caption text-muted">
          {/* createOrder takes no money: the customer pays at the counter (docs/PAYMENTS.md). */}
          You pay at the counter when you collect.
        </p>
      </Card>

      {/* Pinned to the bottom of the screen (checkout has no bottom nav), so Place order is in reach from the first
          field on a 640px phone instead of under three cards. Static on a phone on its side, where it would cover half
          the form. */}
      <div className="sticky bottom-0 z-20 -mx-4 mt-4 border-t border-line bg-bg px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 short:static short:border-t-0">
        <Button
          type="submit"
          size="lg"
          fullWidth
          variant={paid ? 'success' : 'primary'}
          loading={submitting || (repricing && !menuError)}
          disabled={payDisabled}
          iconLeft={
            paid ? (
              <Check className="h-5 w-5 animate-check-pop" strokeWidth={3} aria-hidden />
            ) : (
              <ShoppingBag className="h-5 w-5" aria-hidden />
            )
          }
        >
          {paid
            ? 'Order placed'
            : submitting
              ? 'Placing order…'
              : repricing
                ? 'Updating price…'
                : `Place order · ${formatPrice(shownTotal)}`}
        </Button>
        {blocked && (
          <p
            role="status"
            className="mt-2 flex items-start justify-center gap-1.5 text-center text-caption font-semibold text-brand-700"
          >
            <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden />
            <span>
              {describeProblems(flagged, limits)} Fix {flagged.length === 1 ? 'it' : 'them'} above
              to place your order.
            </span>
          </p>
        )}
      </div>
    </form>
  );
}

/**
 * The server's own sentence already names the item, except when the item is gone from the menu entirely
 * (it can't know the name then) — the cart line still does, so name it from there.
 */
function itemErrorMessage(error: ApiError, lines: CartLine[]): string {
  if (error.code !== 'ITEM_NOT_FOUND') return error.message;
  const line = lines.find((l) => l.menuItemId === error.details?.menuItemId);
  return line ? `${line.name} is no longer on the menu.` : error.message;
}
