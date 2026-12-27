/**
 * The only place money changes unit (ADR-004): every amount is paise in the database, and the API's existing fields
 * (`price`, `total`, `unitPrice`, `lineTotal`) are whole rupees. A conversion anywhere else is a bug
 * (test/unit/money-boundary.safe.test.ts).
 */
const PAISE_PER_RUPEE = 100;

/**
 * Paise to whole rupees, for the API's rupee fields. The database refuses a paise value that is not a whole rupee
 * while such a field exists, so a remainder means that check is gone: it throws rather than round a price.
 */
export function paiseToRupees(paise: number): number {
  if (!Number.isSafeInteger(paise) || paise % PAISE_PER_RUPEE !== 0) {
    throw new RangeError(`Not a whole number of rupees in paise: ${paise}`);
  }
  return paise / PAISE_PER_RUPEE;
}

/**
 * An amount in paise as the customer reads it: `₹200` for whole rupees, `₹12.50` otherwise (a partial refund need not
 * be whole rupees). For copy, never for a field.
 */
export function formatPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError(`Not a whole number of paise: ${paise}`);
  const rupees = Math.trunc(paise / PAISE_PER_RUPEE);
  const rest = Math.abs(paise % PAISE_PER_RUPEE);
  return rest === 0 ? `₹${rupees}` : `₹${rupees}.${String(rest).padStart(2, '0')}`;
}

/**
 * Paise as a provider's decimal rupee amount (Cashfree's `order_amount`, `refund_amount`): 12345 → 123.45. Exact for
 * any safe integer of paise, since a two-decimal value prints back as itself.
 */
export function paiseToDecimalRupees(paise: number): number {
  if (!Number.isSafeInteger(paise)) throw new RangeError(`Not a whole number of paise: ${paise}`);
  return Number((paise / PAISE_PER_RUPEE).toFixed(2));
}

/** Paise as rupees with two decimals, for a CSV cell: 12345 → "123.45", 5 → "0.05". Exact, unlike a float. */
export function paiseToRupeeText(paise: number): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError(`Not a whole number of paise: ${paise}`);
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}${Math.trunc(abs / PAISE_PER_RUPEE)}.${String(abs % PAISE_PER_RUPEE).padStart(2, '0')}`;
}

/** A provider's decimal rupee amount as paise: 123.45 → 12345. Refuses anything finer than a paisa. */
export function decimalRupeesToPaise(rupees: number): number {
  const paise = Math.round(rupees * PAISE_PER_RUPEE);
  if (!Number.isSafeInteger(paise) || Math.abs(paise - rupees * PAISE_PER_RUPEE) > 1e-6) {
    throw new RangeError(`Not a whole number of paise: ${rupees}`);
  }
  return paise;
}

export function rupeesToPaise(rupees: number): number {
  const paise = rupees * PAISE_PER_RUPEE;
  if (!Number.isSafeInteger(paise)) throw new RangeError(`Not a whole number of paise: ${rupees}`);
  return paise;
}

/** `percent` of an amount in paise, to the nearest paisa (a cancellation's refund share; cancel_order rounds alike). */
export function percentOfPaise(paise: number, percent: number): number {
  return Math.round((paise * percent) / 100);
}
