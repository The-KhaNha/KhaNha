import { Router } from 'express';
import {
  abandonCheckout,
  confirmPayment,
  paymentSession,
} from '../controllers/checkout.controller';
import * as orders from '../controllers/order.controller';
import { requireAuth } from '../middleware/auth';
import { writeLimiter } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { listOrdersQuerySchema } from '../schemas/order.schema';

export const orderRouter = Router();

orderRouter.use(requireAuth);

// An order is placed through POST /api/checkout, paid, then confirmed (P5.3): there is no other way in.
orderRouter.get('/', validate(listOrdersQuerySchema, 'query'), orders.listOrders);
orderRouter.get('/:id', orders.getOrder);
orderRouter.post('/:id/abandon', writeLimiter, abandonCheckout);
orderRouter.post('/:id/payment/confirm', writeLimiter, confirmPayment);
orderRouter.post('/:id/payment/session', writeLimiter, paymentSession);
