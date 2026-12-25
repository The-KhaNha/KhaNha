import { Router } from 'express';
import {
  abandonCheckout,
  confirmPayment,
  paymentSession,
} from '../controllers/checkout.controller';
import { linkFromOrder } from '../controllers/cartHandoff.controller';
import { reportOrder } from '../controllers/complaint.controller';
import * as orders from '../controllers/order.controller';
import { submitReview } from '../controllers/review.controller';
import { requireAuth } from '../middleware/auth';
import { complaintLimiter, reviewLimiter, writeLimiter } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { orderComplaintSchema } from '../schemas/complaint.schema';
import { cancelOwnOrderSchema, listOrdersQuerySchema } from '../schemas/order.schema';
import { submitReviewSchema } from '../schemas/review.schema';

export const orderRouter = Router();

orderRouter.use(requireAuth);

// An order is placed through POST /api/checkout, paid, then confirmed (P5.3): there is no other way in.
orderRouter.get('/', validate(listOrdersQuerySchema, 'query'), orders.listOrders);
orderRouter.get('/:id', orders.getOrder);
orderRouter.post('/:id/cancel', writeLimiter, validate(cancelOwnOrderSchema), orders.cancelOrder);
orderRouter.post('/:id/abandon', writeLimiter, abandonCheckout);
orderRouter.post('/:id/payment/confirm', writeLimiter, confirmPayment);
orderRouter.post('/:id/payment/session', writeLimiter, paymentSession);
orderRouter.post('/:id/whatsapp-link', writeLimiter, linkFromOrder);
orderRouter.post('/:id/complaints', complaintLimiter, validate(orderComplaintSchema), reportOrder);
orderRouter.post('/:id/review', reviewLimiter, validate(submitReviewSchema), submitReview);
