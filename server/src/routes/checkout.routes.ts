import { Router } from 'express';
import * as checkout from '../controllers/checkout.controller';
import { requireAuth } from '../middleware/auth';
import { writeLimiter } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { createCheckoutSchema } from '../schemas/order.schema';

export const checkoutRouter = Router();

checkoutRouter.post(
  '/',
  requireAuth,
  writeLimiter,
  validate(createCheckoutSchema),
  checkout.createCheckout,
);
