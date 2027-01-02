import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CircleAlert, ShoppingBag, Wallet } from 'lucide-react';
import { Button, ButtonLink } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { Input, Textarea } from '../components/Input';
import { Price } from '../components/Price';
import { Skeleton } from '../components/Skeleton';
import { currentSessionEpoch, selectUser, useAuthStore } from '../features/auth/authStore';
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
  notesAllowed,
  orderItems,
  problemLabel,
} from '../features/cart/cartRules';
import { PickupWindow } from '../components/PickupWindow';
import {
  selectLimits,
  selectLines,
  selectMenuHref,
  selectStoreName,
  selectTotal,
  useCartStore,
  type CartLine,
} from '../features/cart/cartStore';
import { useRunClosed } from '../features/cart/useRunClosed';
import { useCheckoutDraftStore } from '../features/checkout/checkoutDraftStore';
import { attemptCart, useCheckoutKeyStore } from '../features/checkout/checkoutKeyStore';
import { useConfig } from '../features/config/useConfig';
import { usePaymentLauncher } from '../features/checkout/paymentSession';
import { useCheckoutQuote } from '../features/checkout/useCheckoutQuote';
import { PhoneField } from '../features/auth/PhoneField';
import { PhoneSheet } from '../features/auth/PhoneSheet';
import { VerifyEmailSheet } from '../features/auth/VerifyEmailSheet';
import { useMenu } from '../features/menu/useMenu';
import { pricedForRun } from '../features/menu/preorderRules';
import { ApiError } from '../services/api';
import { getSupabase } from '../lib/supabase';
import { createCheckout } from '../services/checkout';
import { cn } from '../lib/cn';
import { formatPrepRange, formatPrice } from '../lib/format';
import { pickupWindowLine } from '../features/orders/pickupRules';
import { scrollBehavior } from '../lib/useReducedMotion';
import { optionsLabel } from '../features/menu/modifierRules';
import { StoreTimeZoneProvider } from '../lib/storeTimeZone';

/** The API's field names for the pickup inputs, which carry the same names, mapped to this form's error keys. */
const FORM_FIELD = { customerName: 'name', customerPhone: 'phone', note: 'note' } as const;

function focusField(name: string) {
  document.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
}

/**
 * Refusals the server gives only after its replay check (server checkout.service.ts createCheckout, create_checkout
 * under the key's lock): the key started no checkout that can still be paid, so the next Pay is a new attempt.
 * CHECKOUT_EXPIRED is the key's own checkout, let go or run out: paying it is over. Any other refusal (rate limit,
 * outdated client, sign-in, a malformed body) can come before that check, while an earlier Pay under the key may have
 * started the checkout: the key stays, so a retry can only return it (code review, 2026-12-09: dropping it on a 429
 * let the next Pay start a second one). ITEM_UNAVAILABLE is not one: the checks before the lock give it too
 * (order.service priceLines), racing an earlier Pay (code review, 2026-12-14).
 */
const KEY_SETTLED = new Set([
  'IDEMPOTENCY_KEY_REUSED',
  'INSUFFICIENT_STOCK',
  'POLICY_CHANGED',
  'CHECKOUT_EXPIRED',
]);

export function CheckoutPage() {
  const lines = useCartStore(selectLines);
  const limits = useCartStore(selectLimits);
  const total = useCartStore(selectTotal);
  const menuHref = useCartStore(selectMenuHref);
  const fix = useCartStore((s) => s.fix);
  const setAvailability = useCartStore((s) => s.setAvailability);
  const syncPrices = useCartStore((s) => s.syncPrices);
  const storeId = useCartStore((s) => s.storeId);
  const storeName = useCartStore(selectStoreName);
  // The pre-order run the cart is for (P7-B.5); null for an ordinary cart.
  const run = useCartStore((s) => s.run);
  const handoffId = useCartStore((s) => s.handoffId);
  const setLineNote = useCartStore((s) => s.setNote);
  const user = useAuthStore(selectUser);
  const provider = useConfig().payment?.provider ?? null;
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const navigate = useNavigate();
  const openPaymentSession = usePaymentLauncher();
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
      menu.categories.flatMap((category) =>
        category.items.map((item) => pricedForRun(item, run?.runId ?? null)),
      ),
      menu.modifierGroups,
    );
  }, [menu, run, syncPrices]);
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
  // Without the lines' notes: they change no price or wait, so typing one asks nothing. Keyed by content, since a note
  // edit still gives `lines` a new identity.
  const itemsKey = JSON.stringify(orderItems(lines));
  const items = useMemo(() => JSON.parse(itemsKey) as ReturnType<typeof orderItems>, [itemsKey]);
  const {
    quote,
    error: quoteError,
    loading: quoting,
    retry: retryQuote,
  } = useCheckoutQuote(items, storeId, applyCartRefusal, run?.runId ?? null);
  // Notes where the café takes them, and a pre-order's run too (P7-B.5); until the menu loads, the store's say is
  // unknown and the fields stay (the server is the judge, and a note it refuses is named).
  const notesOn = notesAllowed(menu?.store.allowOrderNotes ?? true, run);

  // That load failed: the error card, already scrolled into view, says so and retries it.
  const repriceError = repricing ? menuError : null;

  // The form lives in the session draft, so a refresh or Back mid-checkout keeps what was typed; the profile only
  // fills a field that was never touched.
  const draft = useCheckoutDraftStore();
  const attempt = useCheckoutKeyStore();
  const name = draft.name ?? user?.name ?? '';
  const phone = draft.phone ?? user?.phone ?? '';
  const note = draft.note ?? '';
  const [errors, setErrors] = useState<{ name?: string; phone?: string; note?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  // On the way to the payment page: the browser is leaving, so nothing on this page may be pressed again.
  const [leaving, setLeaving] = useState(false);
  // The policy version a POLICY_CHANGED answer named, until a fresh quote shows it (P5.8): Pay sends what is shown.
  const [changedPolicy, setChangedPolicy] = useState<{ version: number; summary: string } | null>(
    null,
  );
  const [error, setError] = useState<ApiError | null>(null);
  // Ordering needs a proved email (P15 part 06): the sheet proves it, then the same order is placed again.
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [verifyingPhone, setVerifyingPhone] = useState(false);
  // Back from the payment page can restore this page from the back/forward cache as it was left, mid-"Opening
  // payment…": Pay must work again (the same key answers with the same checkout).
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false);
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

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

  const policy = changedPolicy ?? quote?.cancellationPolicy ?? null;
  // Payments off at this store (staging's pay_at_counter): the order is placed unpaid, with no payment step.
  const counter = quote?.payAtCounter === true;

  // Lines the shop can't fulfil as they stand: flagged by the menu refresh or by the server's refusal.
  // A Pay whose answer never came (its key is still kept) may have placed the order and taken the stock the refreshed
  // menu now shows gone, so stock does not stop it being sent again under that key: the server answers with the order
  // it placed, or refuses, which drops the key and flags the line as usual.
  // Only for the cart that Pay sent: an item added since is flagged as usual. A line whose options changed is refused
  // under any key, so it is never excused.
  const unanswered =
    attempt.idempotencyKey !== null && attempt.keyCart === attemptCart(lines, run?.runId ?? null);
  const problemOf = (line: CartLine) => {
    if (leaving) return null;
    const problem = lineProblem(line, limits, lines);
    return problem && unanswered && !line.optionsStale ? null : problem;
  };
  const flagged = lines.filter((line) => problemOf(line) !== null);
  const blocked = flagged.length > 0;
  // A paused store takes no orders: say why before Pay, not after. Opening hours are left to the server's answer.
  // A pre-order skips the pause (its window is the rule).
  const paused = !leaving && !run && menu?.store.openState === 'PAUSED' ? menu.store : null;
  // A saved pre-order cart whose cutoff has passed cannot be placed: say so instead of a refused Pay. An unanswered Pay
  // is not stopped: the server replays its checkout before it looks at the cutoff.
  const cutoff = useRunClosed(run);
  const closedRun = !leaving && !unanswered && cutoff.closed ? run : null;
  // An API without the quote route (a new page before its server, mid-deploy) answers 404: Pay goes ahead without it,
  // and a store that is really gone gets the same answer from Pay.
  const quoteMissing = quoteError?.code === 'NOT_FOUND';
  const payDisabled =
    leaving ||
    blocked ||
    repricing ||
    paused !== null ||
    closedRun !== null ||
    // A closed run gets no quote, so that replay (the page reloaded) does not wait for one.
    (!quote && !quoteMissing && !(unanswered && cutoff.closed));
  // A cart problem the flagged lines or the reprice already show is not shown twice.
  // A closed run already says why; a retry could only be refused again.
  const quoteFailure = quoteError && !blocked && !repricing && !cutoff.closed ? quoteError : null;
  // An error about one specific line; anything else gets the plain retry block.
  const itemError = error && isItemErrorCode(error.code) ? error : null;

  if (lines.length === 0) {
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

  /** `verifiedPhone`: the number the phone sheet just proved, which this render's draft may not hold yet. */
  async function placeOrder(verifiedPhone?: string) {
    const orderPhone = verifiedPhone ?? phone;
    const nextErrors = {
      name: validateName(name),
      phone: validatePhone(orderPhone),
      note: validateNote(note),
    };
    setErrors(nextErrors);
    const [firstInvalid] = Object.entries(FORM_FIELD).find(([, key]) => nextErrors[key]) ?? [];
    if (firstInvalid) {
      // Pay can be a screen below the form: take the customer to the field that stopped it.
      focusField(firstInvalid);
      return;
    }

    setSubmitting(true);
    setError(null);
    const epoch = currentSessionEpoch();
    try {
      const trimmedNote = note.trim();
      // The same key on every retry of this attempt, from any tab: a lost answer never becomes a second checkout.
      const { order, payment } = await createCheckout({
        // The price on screen goes with each line (orderItems): a price moved since it was added is refused
        // (PRICE_CHANGED) instead of charged, and the cart reprices below.
        items: orderItems(lines, notesOn),
        ...(storeId ? { storeId } : {}),
        ...(run ? { windowRunId: run.runId } : {}),
        ...(handoffId ? { handoffId } : {}),
        customerName: name.trim(),
        customerPhone: orderPhone.trim(),
        ...(trimmedNote && notesOn ? { note: trimmedNote } : {}),
        idempotencyKey: attempt.ensureKey(attemptCart(lines, run?.runId ?? null)),
        // The policy shown beside Pay; the default (version 0) only when the quote route is missing (mid-deploy).
        policyVersion: policy?.version ?? 0,
      });
      // The cart stays until the order page sees the order paid: a payment that fails or is abandoned comes back to it.
      attempt.setOrder(order.id);
      // The checkout saves this number to a profile that had none, best effort: read the profile back (never assume the
      // save worked) so the next checkout is filled in only with what the server kept.
      if (!user?.phone) void refreshProfile(epoch);
      if (payment) {
        setLeaving(true);
        await openPaymentSession(payment.session);
        return;
      }
      // A replay of a checkout already paid: the order is placed, nothing left to pay.
      navigate(`/orders/${order.id}`, { replace: true });
    } catch (err) {
      const apiError =
        err instanceof ApiError ? err : new ApiError(0, 'UNKNOWN', 'Something went wrong.');
      // IDEMPOTENCY_KEY_REUSED: the key already placed an order for a different cart, which stands; the next Pay is a
      // new attempt. A stock refusal: the key placed nothing. Anything else keeps it (KEY_SETTLED).
      if (KEY_SETTLED.has(apiError.code)) attempt.dropKey();
      // Switched off: the key stays (an earlier Pay may have started the checkout), but the line is flagged again and
      // Pay waits until the cart changes or the item is back. The next Pay still sends this key.
      else if (apiError.code === 'ITEM_UNAVAILABLE') attempt.releaseCart();
      // The café changed its policy: the new one is shown beside Pay, and the next Pay agrees to it.
      const changed = apiError.code === 'POLICY_CHANGED' ? apiError.details : undefined;
      if (changed?.version !== undefined && changed.summary !== undefined) {
        setChangedPolicy({ version: changed.version, summary: changed.summary });
        retryQuote();
      }
      applyCartRefusal(apiError);
      // The key stays: the gate refused before any order was placed, so the retry after verifying is the same attempt.
      // The email first, then the number: placing again after one proof answers what is still missing.
      if (apiError.code === 'VERIFICATION_REQUIRED' && apiError.details?.email === true) {
        setVerifyingEmail(true);
        setSubmitting(false);
        return;
      }
      if (apiError.code === 'VERIFICATION_REQUIRED' && apiError.details?.phone === true) {
        setVerifyingPhone(true);
        setSubmitting(false);
        return;
      }
      // A rejected field (a phone the server will not take) is shown on that field, not in a banner above Pay.
      const apiField = apiError.details?.field;
      if (apiError.code === 'VALIDATION_ERROR' && apiField && apiField in FORM_FIELD) {
        const key = FORM_FIELD[apiField as keyof typeof FORM_FIELD];
        setErrors((prev) => ({ ...prev, [key]: apiError.message }));
        setSubmitting(false);
        focusField(apiField);
        return;
      }
      // A hand-off that failed (the provider's SDK did not load) leaves the page usable: Pay is the retry.
      setLeaving(false);
      setError(apiError);
      setSubmitting(false);
    }
  }

  /** The sheet can stay open for minutes; another tab may have signed in someone else, whose token placeOrder sends. */
  async function retryAfterVerify(verifiedId: string, verifiedPhone?: string) {
    setVerifyingEmail(false);
    setVerifyingPhone(false);
    const session = await getSupabase()
      .then((supabase) => supabase.auth.getSession())
      .catch(() => null);
    const sessionUser = session?.data.session?.user.id;
    if (sessionUser && sessionUser !== verifiedId) {
      setError(
        new ApiError(
          0,
          'ACCOUNT_CHANGED',
          'You signed in as someone else in another tab. Reload to continue.',
        ),
      );
      return;
    }
    void placeOrder(verifiedPhone);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting || payDisabled || (cutoff.recheck() && !unanswered)) return;
    void placeOrder();
  }

  /** Trims every flagged line to what is left (or drops it), so the customer can pay again right here. */
  function fixCart() {
    for (const line of flagged) fix(line.lineKey);
    setError(null);
  }

  return (
    <StoreTimeZoneProvider value={menu?.store.timezone}>
      <>
        <form onSubmit={handleSubmit} noValidate className="pt-4 animate-fade-up">
          {(blocked || itemError) && (
            <div
              ref={itemError ? errorRef : undefined}
              tabIndex={-1}
              className="focus:outline-none"
            >
              <ErrorState
                compact
                className="mb-4"
                title={
                  itemError ? itemErrorMessage(itemError, lines) : describeProblems(flagged, limits)
                }
                message={
                  blocked ? "We've highlighted it below." : 'Go back to your cart to change it.'
                }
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
              {lines.map((line) => {
                const problem = problemOf(line);
                return (
                  <li
                    key={line.lineKey}
                    data-flagged={problem ? true : undefined}
                    className={cn(
                      'flex items-baseline justify-between gap-3',
                      problem && '-mx-2.5 rounded-xl px-2.5 py-2 ring-2 ring-brand-500',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 wrap-anywhere">
                        <span className="font-extrabold tabular-nums">{line.quantity} ×</span>{' '}
                        {line.name}
                      </span>
                      {line.options.length > 0 && (
                        <span className="block wrap-anywhere text-caption text-muted">
                          {optionsLabel(line.options)}
                        </span>
                      )}
                      {notesOn && (
                        <input
                          type="text"
                          aria-label={`Note for ${line.name}`}
                          placeholder="Note for this item (optional)"
                          maxLength={NOTE_MAX_LENGTH}
                          value={line.note ?? ''}
                          onChange={(e) => setLineNote(line.lineKey, e.target.value)}
                          className="mt-1 block min-h-11 w-full rounded-control border border-line bg-surface px-3 text-sm placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                        />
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
            <PhoneField
              label="Phone"
              name="customerPhone"
              value={phone}
              onChange={(next) => {
                draft.setField('phone', next);
                setErrors(errorOnChange('phone', validatePhone(next)));
              }}
              onBlur={() => setErrors(errorOnBlur('phone', validatePhone(phone)))}
              error={errors.phone}
            />
            {notesOn && (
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
            )}
          </Card>

          {closedRun && (
            <p
              role="status"
              className="mt-4 rounded-2xl bg-gold-50 px-4 py-3 text-sm text-gold-700"
            >
              <b>{closedRun.name} has stopped taking orders.</b> Clear your cart to order something
              else.
            </p>
          )}

          {paused && (
            <p
              role="status"
              className="mt-4 rounded-2xl bg-gold-50 px-4 py-3 text-sm text-gold-700"
            >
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
                  value={total}
                  className="mt-1.5 block text-display font-extrabold leading-none"
                />
              </div>
              <p className="max-w-[9rem] text-right text-caption leading-snug text-muted">
                No taxes or fees. Exactly what you saw.
              </p>
            </div>
            {policy && (
              <p className="mt-3 text-caption text-muted">
                <span className="font-semibold text-ink">Cancellation:</span> {policy.summary}
              </p>
            )}
            <Link
              to="/policies"
              className="inline-flex min-h-11 items-center rounded-control text-caption font-semibold text-muted underline underline-offset-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              Refunds and cancellation
            </Link>
            {!leaving && (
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
                ) : quote?.preorder ? (
                  // A pre-order is collected in its run's window, not in a wait from now.
                  <p className="text-body font-semibold">
                    {quote.preorder.name}: pickup{' '}
                    <PickupWindow
                      from={quote.preorder.pickupFrom}
                      until={quote.preorder.pickupUntil}
                    />
                  </p>
                ) : quote ? (
                  <>
                    <p className="text-body font-semibold">
                      Ready in {formatPrepRange(quote.etaMinutes.low, quote.etaMinutes.high)}
                    </p>
                    {/* An API rolled back to before P5.9 sends no window: then the wait alone. */}
                    {menu && Number.isFinite(menu.store.pickupWindowMinutes) && (
                      <p className="text-caption text-muted">
                        {pickupWindowLine(menu.store.pickupWindowMinutes)}
                      </p>
                    )}
                  </>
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
            <Button
              data-testid="journey-pay"
              type="submit"
              size="lg"
              fullWidth
              className="mt-5"
              loading={submitting || leaving || (repricing && !menuError)}
              disabled={payDisabled}
              iconLeft={<Wallet className="h-5 w-5" aria-hidden />}
            >
              {leaving
                ? 'Opening payment…'
                : submitting
                  ? counter
                    ? 'Placing order…'
                    : 'Starting payment…'
                  : repricing
                    ? 'Updating price…'
                    : `${counter ? 'Place order' : 'Pay'} · ${formatPrice(total)}`}
            </Button>
            {blocked ? (
              <p
                role="status"
                className="mt-3 flex items-start justify-center gap-1.5 text-center text-caption font-semibold text-brand-700"
              >
                <CircleAlert
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  strokeWidth={2.5}
                  aria-hidden
                />
                <span>
                  {describeProblems(flagged, limits)} Fix {flagged.length === 1 ? 'it' : 'them'}{' '}
                  above to place your order.
                </span>
              </p>
            ) : (
              <p className="mt-3 text-center text-xs text-muted">
                {/* The fake provider (local, CI, staging) takes no money: say so, never let it pass for a real payment. */}
                {counter
                  ? 'You pay at the counter when you collect.'
                  : provider === 'fake'
                    ? 'Test payment: no money moves.'
                    : "You'll pay on the next screen. Your items are held while you pay."}
              </p>
            )}
          </Card>
        </form>
        {/* Outside the form: a portal's submit still bubbles through React to the form it sits in. */}
        {verifyingEmail && user && (
          <VerifyEmailSheet
            email={user.email}
            title="Verify your email to order"
            intro="Your cart is saved. Once your email is verified, we place your order."
            onVerified={() => void retryAfterVerify(user.id)}
            onClose={() => setVerifyingEmail(false)}
          />
        )}
        {/* The order's number must be the account's proved one (verify_phone_to_order): proving it makes it theirs. */}
        {verifyingPhone && user && (
          <PhoneSheet
            phone={phone}
            title="Verify your number to order"
            // The number proved in the sheet (it may have been changed there) is the order's from now on.
            onVerified={(verified) => {
              draft.setField('phone', verified);
              void retryAfterVerify(user.id, verified);
            }}
            onClose={() => setVerifyingPhone(false)}
          />
        )}
      </>
    </StoreTimeZoneProvider>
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
