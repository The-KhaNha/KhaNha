import type { RequestHandler } from 'express';
import { currentUser, requestContext } from '../middleware/auth';
import type { CreateCheckoutInput, QuoteInput } from '../schemas/order.schema';
import * as checkoutService from '../services/checkout.service';
import { customerCancel } from '../services/order.service';
import type { CheckoutDto, CheckoutQuoteDto } from '../types/api';
import type { BodyHandler } from '../types/http';
import { toOrderCancelDto, toOrderDto } from '../utils/serializers';

export const createCheckout: BodyHandler<CreateCheckoutInput> = async (req, res) => {
  const {
    order: row,
    payment,
    replayed,
  } = await checkoutService.createCheckout(currentUser(req), req.body, requestContext(req));
  const order = toOrderDto(row);
  req.log.info(
    {
      orderId: order.id,
      orderNumber: order.orderNumber,
      storeId: order.store.id,
      lines: order.items.length,
      total: order.total,
      provider: payment?.provider,
    },
    // A replay is the same checkout answered again (a retried request): told apart in the logs, like a placement's.
    replayed ? 'Checkout replayed' : 'Checkout started',
  );
  const body: CheckoutDto = { order, payment };
  res.status(201).json(body);
};

/** POST /api/checkout/quote: what checking this cart out would cost and how long it would take, changing nothing. */
export const quoteCheckout: BodyHandler<QuoteInput> = async (req, res) => {
  const quote: CheckoutQuoteDto = await checkoutService.quoteCheckout(currentUser(req), req.body);
  res.json({ quote });
};

export const abandonCheckout: RequestHandler<{ id: string }> = async (req, res) => {
  const { order: row, changed } = await checkoutService.abandonCheckout(
    currentUser(req),
    req.params.id,
    requestContext(req),
  );
  const order = toOrderDto(row);
  req.log.info(
    { orderId: order.id, orderNumber: order.orderNumber, storeId: order.store.id },
    changed ? 'Checkout abandoned' : 'Checkout abandon repeated',
  );
  res.json({ order });
};

/** POST /api/orders/:id/payment/confirm: back from the payment page; the provider's answer decides (P5.3). */
export const confirmPayment: RequestHandler<{ id: string }> = async (req, res) => {
  const row = await checkoutService.confirmCheckoutPayment(
    currentUser(req),
    req.params.id,
    requestContext(req),
  );
  const order = toOrderDto(row);
  req.log.info(
    {
      orderId: order.id,
      orderNumber: order.orderNumber,
      storeId: order.store.id,
      status: order.status,
      payment: order.payment?.state,
    },
    'Payment confirm',
  );
  // The order page shows this answer before it reads the order again: the cancel offer the detail would carry. The
  // payment is settled by now, so an offer that cannot be read is left out (the page keeps what it had and reads the
  // order again), never answered as null, which would say they may not cancel.
  const cancel = await customerCancel(row, currentUser(req).role).then(
    toOrderCancelDto,
    (err: unknown) => {
      req.log.warn({ err, orderId: order.id }, 'Cancel offer unavailable');
      return undefined;
    },
  );
  res.json({ order: cancel === undefined ? order : { ...order, cancel } });
};

/** POST /api/orders/:id/payment/session: a payment page again for the same checkout, while its hold lasts. */
export const paymentSession: RequestHandler<{ id: string }> = async (req, res) => {
  const { order: row, payment } = await checkoutService.newPaymentSession(
    currentUser(req),
    req.params.id,
    requestContext(req),
  );
  const order = toOrderDto(row);
  req.log.info(
    { orderId: order.id, orderNumber: order.orderNumber, provider: payment?.provider },
    'Payment session renewed',
  );
  const body: CheckoutDto = { order, payment };
  res.json(body);
};
