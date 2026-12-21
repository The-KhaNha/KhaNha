import type { RequestHandler } from 'express';
import { currentUser, requestContext, verifyBearer } from '../middleware/auth';
import type { RegisterInput, UpdateMeInput } from '../schemas/auth.schema';
import * as authService from '../services/auth.service';
import type { BodyHandler } from '../types/http';
import { toUserDto } from '../utils/serializers';

export const register: BodyHandler<RegisterInput> = async (req, res) => {
  res.status(201).json({ user: toUserDto(await authService.register(req.body)) });
};

export const me: RequestHandler = async (req, res) => {
  const profile = await authService.getProfile(currentUser(req).id);
  res.json({ user: toUserDto(profile) });
};

/** PATCH /api/me: the caller's phone number. */
export const updateMe: BodyHandler<UpdateMeInput> = async (req, res) => {
  const profile = await authService.updateMe(currentUser(req).id, req.body, requestContext(req));
  req.log.info({ userId: profile.id }, 'Phone number changed');
  res.json({ user: toUserDto(profile) });
};

/** POST /api/me/email/verified: the token's own proof (an emailed code or Google) marks the email verified. */
export const verifyEmail: RequestHandler = async (req, res) => {
  const { data } = await verifyBearer(req);
  const profile = await authService.verifyEmail(
    currentUser(req).id,
    (data?.jwtClaims ?? {}) as Record<string, unknown>,
    requestContext(req),
  );
  res.json({ user: toUserDto(profile) });
};
