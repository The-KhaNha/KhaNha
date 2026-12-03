import { Router } from 'express';
import * as checkout from '../controllers/checkout.controller';
import { requireAuth } from '../middleware/auth';
import { writeLimiter } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { createCheckoutSchema, createOrderSchema } from '../schemas/order.schema';

export const checkoutRouter = Router();

// No side effects, so no write limit (the flood guard covers every /api request): the checkout page asks on each
// cart change.
checkoutRouter.post('/quote', requireAuth, validate(createOrderSchema), checkout.quoteCheckout);

checkoutRouter.post(
  '/',
  requireAuth,
  writeLimiter,
  validate(createCheckoutSchema),
  checkout.createCheckout,
);
