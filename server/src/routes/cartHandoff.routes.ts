import { Router } from 'express';
import { claimHandoff } from '../controllers/cartHandoff.controller';
import { validate } from '../middleware/validate';
import { claimCartHandoffSchema } from '../schemas/cartHandoff.schema';

export const cartHandoffRouter = Router();

// Public: the link opens before sign-in (a guest signs up and comes back to the cart). The flood guard covers it; a
// token is 192 random bits, so guessing one is not the threat a tighter limit would answer.
cartHandoffRouter.post('/claim', validate(claimCartHandoffSchema), claimHandoff);
