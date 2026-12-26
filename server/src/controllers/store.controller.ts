import type { RequestHandler } from 'express';
import * as menuService from '../services/menu.service';
import * as storeService from '../services/store.service';
import { platformBanner } from '../services/banner.service';
import type { StoreListResponseDto, StoreRatingDto } from '../types/api';
import { storeRatings } from '../services/review.service';
import type {
  ArchiveInput,
  StoreListQuery,
  UpdateStoreProfileInput,
} from '../schemas/store.schema';
import { currentStore, currentUser, requestContext } from '../middleware/auth';
import type { UpdateStoreSettingsInput } from '../schemas/storeSettings.schema';
import * as scheduleService from '../services/schedule.service';
import type { CreateExceptionInput, SetStoreHoursInput } from '../schemas/storeHours.schema';
import * as hoursService from '../services/storeHours.service';
import * as settingsService from '../services/storeSettings.service';
import * as pauseService from '../services/storePause.service';
import * as policyService from '../services/policy.service';
import * as etaService from '../services/eta.service';
import * as pickupService from '../services/pickup.service';
import type { SetCancellationPolicyInput } from '../schemas/cancellationPolicy.schema';
import type { PauseStoreInput } from '../schemas/storePause.schema';
import type { BodyHandler } from '../types/http';
import { toStoreDto, toStoreSettingsDto, type StoreWithBrand } from '../utils/serializers';

export const listStores: RequestHandler = async (req, res) => {
  const { area } = req.query as StoreListQuery;
  const [stores, banner] = await Promise.all([storeService.listStores(area), platformBanner()]);
  const body: StoreListResponseDto = banner === undefined ? { stores } : { stores, banner };
  res.json(body);
};

// Independent reads, one round trip on a cache miss.
const storeDto = async (store: StoreWithBrand, rating: StoreRatingDto | null) =>
  toStoreDto(
    store,
    ...(await Promise.all([
      scheduleService.getOpenFields(store),
      policyService.storePolicy(store),
      etaService.storeEta(store),
    ])),
    rating,
  );

const activeStore = async (ref: string | string[] | undefined) =>
  storeService.getActiveStore(await storeService.resolveStoreRef(String(ref)));

export const getStoreByRef: RequestHandler = async (req, res) => {
  const store = await activeStore(req.params.storeRef);
  res.json({ store: await storeDto(store, store.rating) });
};

export const getStoreMenu: RequestHandler = async (req, res) => {
  res.json(await menuService.getStoreMenu(await activeStore(req.params.storeRef)));
};

/** GET /api/stores/:storeRef/display (P6.2): the counter screen's READY tokens. A store not trading is 404. */
export const getStoreDisplay: RequestHandler = async (req, res) => {
  const store = await activeStore(req.params.storeRef);
  const ready = await pickupService.storeDisplayTokens(store);
  res.json({ display: { storeName: store.name, ready } });
};

/** GET /api/stores/:storeRef/hours: public, the week and the exceptions from today on. */
export const getStoreHours: RequestHandler = async (req, res) => {
  res.json(await scheduleService.getStoreSchedule(await activeStore(req.params.storeRef)));
};

/** GET /api/stores/:storeId/settings, after requireStore('settings.edit'). */
export const getStoreSettings: RequestHandler = async (req, res) => {
  res.json({
    settings: toStoreSettingsDto(await settingsService.getStoreSettings(currentStore(req).id)),
  });
};

/** PATCH /api/stores/:storeId/settings, after requireStore('settings.edit'). */
export const updateStoreSettings: BodyHandler<UpdateStoreSettingsInput> = async (req, res) => {
  const settings = await settingsService.updateStoreSettings(
    currentStore(req).id,
    req.body,
    requestContext(req),
  );
  res.json({ settings: toStoreSettingsDto(settings) });
};

/** PUT /api/stores/:storeId/hours, after requireStore('hours.edit'). Answers with the saved schedule. */
export const setStoreHours: BodyHandler<SetStoreHoursInput> = async (req, res) => {
  const store = currentStore(req);
  await hoursService.setStoreHours(store.id, req.body, requestContext(req));
  res.json(await scheduleService.getStoreSchedule(await storeService.getStoreById(store.id)));
};

/** PUT /api/stores/:storeId/cancellation-policy, after requireStore('policy.edit'). Answers with the policy customers see. */
export const setCancellationPolicy: BodyHandler<SetCancellationPolicyInput> = async (req, res) => {
  const storeId = currentStore(req).id;
  const policy = await policyService.setCancellationPolicy(storeId, req.body, requestContext(req));
  // A repeat of the active policy logs the same version again; the audit row and event are written only on a change.
  req.log.info(
    { storeId, template: policy.template, version: policy.version },
    'Cancellation policy saved',
  );
  res.json({ cancellationPolicy: policy });
};

/** POST /api/stores/:storeId/schedule-exceptions, after requireStore('hours.edit'). */
export const createScheduleException: BodyHandler<CreateExceptionInput> = async (req, res) => {
  const store = currentStore(req);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: store.timezone }).format(new Date());
  const exception = await hoursService.createException(
    store.id,
    today,
    req.body,
    requestContext(req),
  );
  res.status(201).json({ exception });
};

/** DELETE /api/stores/:storeId/schedule-exceptions/:exceptionId, after requireStore('hours.edit'). */
export const deleteScheduleException: RequestHandler = async (req, res) => {
  await hoursService.deleteException(
    currentStore(req).id,
    String(req.params.exceptionId),
    requestContext(req),
  );
  res.status(204).end();
};

// A pause or a resume answers with the store as customers now see it, read uncached.
const freshStore = async (id: string) => {
  const [store, ratings] = await Promise.all([storeService.getStore(id), storeRatings([id])]);
  return storeDto(store, ratings.get(id) ?? null);
};

/** POST /api/stores/:storeId/pause, after requireStore('store.pause'). */
export const pauseStore: BodyHandler<PauseStoreInput> = async (req, res) => {
  const { id } = currentStore(req);
  const ctx = requestContext(req);
  await pauseService.pauseStore(id, req.body, ctx);
  // Whether staff left customers a message, never its text: it is free text.
  const { minutes, until, reason } = req.body;
  req.log.info(
    { storeId: id, by: ctx.actor.id, minutes, until, withMessage: Boolean(reason) },
    'Store paused',
  );
  res.json({ store: await freshStore(id) });
};

/** POST /api/stores/:storeId/resume, after requireStore('store.pause'). */
export const resumeStore: RequestHandler = async (req, res) => {
  const { id } = currentStore(req);
  const ctx = requestContext(req);
  await pauseService.resumeStore(id, ctx);
  req.log.info({ storeId: id, by: ctx.actor.id }, 'Store resumed');
  res.json({ store: await freshStore(id) });
};

/** GET /api/stores/:storeId/manage, after requireStore('store.profile'). */
export const getManagedStore: RequestHandler = async (req, res) => {
  res.json(await storeService.getManagedStore(currentStore(req).id));
};

/**
 * GET /api/stores/:storeId/manage/hours, after requireStore('hours.edit'): uncached, whatever the status (the public
 * read is cached and serves only ACTIVE stores).
 */
export const getManagedHours: RequestHandler = async (req, res) => {
  res.json(
    await scheduleService.getStoreSchedule(await storeService.getStore(currentStore(req).id), true),
  );
};

/** PATCH /api/stores/:storeId/profile, after requireStore('store.profile'). */
export const updateStoreProfile: BodyHandler<UpdateStoreProfileInput> = async (req, res) => {
  const { id, status } = currentStore(req);
  const store = await storeService.updateStoreProfile(id, status, req.body, requestContext(req));
  res.json({ store });
};

/** POST /api/stores/:storeId/publish, after requireStore('store.publish'). */
export const publishStore: RequestHandler = async (req, res) => {
  res.json({
    store: await storeService.setStoreStatus(currentStore(req).id, 'ACTIVE', requestContext(req)),
  });
};

/**
 * POST /api/stores/:storeId/archive, after requireStore('store.archive'): the owner deletes the branch (an archive).
 * A repeat answers the archived store and logs nothing.
 */
export const archiveStore: BodyHandler<ArchiveInput> = async (req, res) => {
  const { id, status } = currentStore(req);
  const store = await storeService.archiveStore(
    id,
    req.body,
    currentUser(req),
    requestContext(req),
  );
  if (status !== 'ARCHIVED')
    req.log.info({ storeId: id, by: currentUser(req).id }, 'Branch deleted');
  res.json({ store });
};

/** POST /api/stores/:storeId/unpublish, after requireStore('store.publish'). */
export const unpublishStore: RequestHandler = async (req, res) => {
  res.json({
    store: await storeService.setStoreStatus(currentStore(req).id, 'DRAFT', requestContext(req)),
  });
};
