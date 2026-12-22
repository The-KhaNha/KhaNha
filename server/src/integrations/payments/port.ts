/** The providers an adapter exists for. `none` is not one: it is the absence of a provider (production until G3). */
export type PaymentProvider = 'fake' | 'cashfree' | 'razorpay';

/**
 * Where the customer goes to pay: a page to send the browser to, or a session the provider's own script opens (P4
 * step 5: Cashfree has no plain redirect URL; its JS SDK takes the session id and sends the browser to its page;
 * Razorpay's Checkout.js opens its order in a popup with the public key id).
 */
export type CheckoutSession =
  | { mode: 'redirect'; url: string }
  | { mode: 'sdk'; provider: 'cashfree'; sessionId: string; environment: 'sandbox' | 'production' }
  | {
      mode: 'sdk';
      provider: 'razorpay';
      keyId: string;
      orderId: string;
      returnUrl: string;
      /** The customer's checkout details, filled into the popup so it does not ask for them again. */
      prefill?: { name?: string; contact?: string };
    };

export type GatewayPaymentStatus = 'PENDING' | 'PAID' | 'FAILED';
export type GatewayRefundStatus = 'PENDING' | 'PROCESSED' | 'FAILED';

export interface CreateGatewayOrder {
  /** Our order id: the provider's idempotency key, so a retried create returns the same gateway order. */
  orderId: string;
  amountPaise: number;
  customer: { id: string; name?: string; phone?: string };
  /** Where the provider sends the browser after the payment page. */
  returnUrl: string;
  /** Where the provider posts its webhooks. */
  notifyUrl: string;
  expiresAt: Date;
  /**
   * The provider order already attached to this checkout, if any: its session is answered instead of a new order.
   * A provider whose create is idempotent on `orderId` (fake, Cashfree) may ignore it; Razorpay's is not (a repeated
   * receipt makes another order), so it reads this one back instead.
   */
  gatewayOrderId?: string;
}

export interface GatewayOrderStatus {
  gatewayOrderId: string;
  status: GatewayPaymentStatus;
  amountPaise: number;
  /** How it was paid ('upi', 'card', ...), for analytics only: never a card number or a VPA. */
  method: string;
}

export interface GatewayRefund {
  /** Ours: the provider's idempotency key for the refund. */
  refundId: string;
  /** The provider's own reference, shown to the customer and matched in its settlement report. */
  gatewayRefundId: string;
  status: GatewayRefundStatus;
  amountPaise: number;
}

/**
 * A webhook whose signature checked out. Only ids and states: a handler re-reads anything else from the provider.
 * `eventId` is the provider's own id for the delivery, the inbox's key, so a retried delivery is kept once.
 */
export type GatewayEvent =
  | { kind: 'payment'; eventId: string; gatewayOrderId: string; status: GatewayPaymentStatus }
  | {
      kind: 'refund';
      eventId: string;
      gatewayOrderId: string;
      refundId: string;
      status: GatewayRefundStatus;
    };

/**
 * One line of a provider's settlement report (P5.10): money it settled for us, a payment in or a refund out, by our
 * ids. `settledAt` decides the day it belongs to; `feePaise` is what the provider kept for it, before GST.
 */
export type SettlementItem =
  | {
      kind: 'PAYMENT';
      gatewayOrderId: string;
      amountPaise: number;
      feePaise: number;
      settledAt: string;
    }
  | {
      kind: 'REFUND';
      gatewayOrderId: string;
      /** Ours: the refund's idempotency key. */
      refundId: string;
      amountPaise: number;
      feePaise: number;
      settledAt: string;
    };

/** The providers an adapter exists for, to check a provider name read from the database or a URL. */
const PAYMENT_PROVIDERS: readonly PaymentProvider[] = ['fake', 'cashfree', 'razorpay'];

export function isPaymentProvider(value: string): value is PaymentProvider {
  return (PAYMENT_PROVIDERS as readonly string[]).includes(value);
}

/**
 * A payment provider (P5.1). Amounts are paise everywhere; only an adapter converts to its provider's unit. Every
 * call that can reach the provider fails with an IntegrationError when it cannot be reached, and every write
 * carries our own id so a retry cannot charge or refund twice.
 */
export interface PaymentGateway {
  readonly provider: PaymentProvider;
  createOrder(
    input: CreateGatewayOrder,
  ): Promise<{ gatewayOrderId: string; session: CheckoutSession }>;
  getOrderStatus(gatewayOrderId: string): Promise<GatewayOrderStatus>;
  /** The verified event, or null for a bad signature or a body that is not one of the provider's events. */
  verifyWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): GatewayEvent | null;
  /** Idempotent on `refundId` (ours): a repeat returns the first refund. */
  refund(input: {
    gatewayOrderId: string;
    refundId: string;
    amountPaise: number;
    note: string;
  }): Promise<GatewayRefund>;
  /** null when the provider has no refund under our id: the refund job creates it only then. */
  getRefund(gatewayOrderId: string, refundId: string): Promise<GatewayRefund | null>;
  /** Everything the provider settled with `settledAt` in [from, to): the nightly reconciliation's report. */
  listSettlements(range: { from: Date; to: Date }): Promise<SettlementItem[]>;
}
