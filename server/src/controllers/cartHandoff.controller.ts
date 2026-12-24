import { currentUser, requestContext } from '../middleware/auth';
import type { ClaimCartHandoffInput } from '../schemas/cartHandoff.schema';
import { claimCartHandoff } from '../services/cartHandoff.service';
import { linkWhatsAppFromOrder } from '../services/whatsapp.service';
import type { CartHandoffDto, OrderWhatsAppLinkDto } from '../types/api';
import type { BodyHandler } from '../types/http';
import type { RequestHandler } from 'express';

/** POST /api/cart-handoffs/claim (public): a WhatsApp chat's cart, once. Never cached: it is spent by this read. */
export const claimHandoff: BodyHandler<ClaimCartHandoffInput> = async (req, res) => {
  const handoff: CartHandoffDto = await claimCartHandoff(req.body.token);
  req.log.info(
    { handoffId: handoff.id, storeId: handoff.store.id, lines: handoff.items.length },
    'Cart handoff claimed',
  );
  res.set('Cache-Control', 'no-store').json({ handoff });
};

/** POST /api/orders/:id/whatsapp-link: the order page's "Get updates on WhatsApp?", tapped. */
export const linkFromOrder: RequestHandler<{ id: string }> = async (req, res) => {
  const result: OrderWhatsAppLinkDto = await linkWhatsAppFromOrder(
    currentUser(req),
    req.params.id,
    requestContext(req),
  );
  req.log.info({ orderId: req.params.id, linked: result.linked }, 'WhatsApp link from order');
  res.set('Cache-Control', 'no-store').json(result);
};
