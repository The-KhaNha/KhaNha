import type { RequestHandler } from 'express';
import { currentStore, requestContext } from '../middleware/auth';
import type {
  AdminStoreListQuery,
  ArchiveBrandInput,
  AuditQuery,
  CreateBrandInput,
  CreateBrandInviteInput,
  StagingTeamAssignInput,
  StoreStatusReasonInput,
  UpdateFlagInput,
  UpdateSettingsInput,
} from '../schemas/admin.schema';
import * as adminBrandService from '../services/adminBrand.service';
import * as adminStoreService from '../services/adminStore.service';
import * as auditService from '../services/audit.service';
import * as flagsService from '../services/flags.service';
import * as reconService from '../services/recon.service';
import * as settingsService from '../services/settings.service';
import * as stagingTeamService from '../services/stagingTeam.service';
import type {
  ListReconExceptionsQuery,
  ListRefundsQuery,
  ResolveReconExceptionInput,
} from '../schemas/recon.schema';
import type { AdminAuditPageDto, AuditPageDto } from '../types/api';
import type { BodyHandler, QueryHandler } from '../types/http';
import {
  toAdminAuditEntryDto,
  toAuditEntryDto,
  toFeatureFlagDto,
  toSiteSettingsDto,
} from '../utils/serializers';
import { toAdminRefundDto, toReconExceptionDto } from '../utils/insightSerializers';

export const getSettings: RequestHandler = async (_req, res) => {
  res.json({ settings: toSiteSettingsDto(await settingsService.getSettings()) });
};

export const updateSettings: BodyHandler<UpdateSettingsInput> = async (req, res) => {
  const ctx = requestContext(req);
  const settings = toSiteSettingsDto(await settingsService.updateSettings(req.body, ctx));
  // Names only: some settings hold a person's email or phone. audit_log keeps the values.
  req.log.info({ changed: Object.keys(req.body), by: ctx.actor.id }, 'Site settings changed');
  res.json({ settings });
};

export const listAudit: QueryHandler<AuditQuery> = async (req, res) => {
  const { rows, nextCursor } = await auditService.listAudit(req.query);
  const names = await auditService.actorNames(rows.map((row) => row.actor_id));
  const page: AdminAuditPageDto = {
    entries: rows.map((row) => toAdminAuditEntryDto(row, names)),
    nextCursor,
  };
  // Who changed what, by whom: kept out of the browser's cache so it cannot outlive the admin's sign-out. Not polled,
  // so the global no-cache + ETag would save nothing here.
  res.set('Cache-Control', 'no-store').json(page);
};

export const listFlags: RequestHandler = async (_req, res) => {
  // Names the admins who changed them: kept out of the browser's cache, as the audit list is.
  const flags = (await flagsService.listFlags()).map(toFeatureFlagDto);
  res.set('Cache-Control', 'no-store').json({ flags });
};

export const updateFlag: BodyHandler<UpdateFlagInput, { key: string }> = async (req, res) => {
  const ctx = requestContext(req);
  const flag = toFeatureFlagDto(await flagsService.setFlag(req.params.key, req.body, ctx));
  // Which rules changed, not their contents (up to 100 store ids): audit_log holds the full change.
  const { enabled, clientVisible, rules } = req.body;
  req.log.info(
    { key: flag.key, enabled, clientVisible, rules: rules && Object.keys(rules), by: ctx.actor.id },
    'Feature flag changed',
  );
  res.json({ flag });
};

/** GET /api/stores/:storeId/audit, after requireStore('audit.store'): the store comes from `req.store`, not the query. */
export const listStoreAudit: QueryHandler<AuditQuery> = async (req, res) => {
  const { rows, nextCursor } = await auditService.listAudit(req.query, currentStore(req).id);
  const page: AuditPageDto = { entries: rows.map(toAuditEntryDto), nextCursor };
  res.set('Cache-Control', 'no-store').json(page);
};

// Restaurant onboarding (P7.4a). Owner and invitee emails: never cached by the browser, never logged.
export const listBrands: RequestHandler = async (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ brands: await adminBrandService.listBrands() });
};

export const createBrand: BodyHandler<CreateBrandInput> = async (req, res) => {
  const ctx = requestContext(req);
  const brand = await adminBrandService.createBrand(req.body, ctx);
  req.log.info({ brandId: brand.id, by: ctx.actor.id }, 'Brand created');
  res.status(201).set('Cache-Control', 'no-store').json({ brand });
};

/** POST /api/admin/brands/:brandId/archive: an ownerless chain, archived with a reason. */
export const archiveBrand: BodyHandler<ArchiveBrandInput, { brandId: string }> = async (
  req,
  res,
) => {
  const ctx = requestContext(req);
  const brand = await adminBrandService.archiveOwnerlessBrand(req.params.brandId, req.body, ctx);
  req.log.info({ brandId: brand.id, by: ctx.actor.id }, 'Chain archived');
  res.set('Cache-Control', 'no-store').json({ brand });
};

export const createOwnerInvite: BodyHandler<CreateBrandInviteInput, { brandId: string }> = async (
  req,
  res,
) => {
  const ctx = requestContext(req);
  const { invite, token } = await adminBrandService.createOwnerInvite(
    req.params.brandId,
    req.body.email,
    ctx,
  );
  req.log.info(
    { brandId: req.params.brandId, inviteId: invite.id, by: ctx.actor.id },
    'Owner invite created',
  );
  // The token is here once and never again: never stored by a cache.
  res.status(201).set('Cache-Control', 'no-store').json({ invite, token });
};

export const revokeOwnerInvite: RequestHandler<{ brandId: string; inviteId: string }> = async (
  req,
  res,
) => {
  const ctx = requestContext(req);
  const closed = await adminBrandService.revokeOwnerInvite(
    req.params.brandId,
    req.params.inviteId,
    ctx,
  );
  // A repeat changed nothing: no line for it.
  if (closed)
    req.log.info(
      { brandId: req.params.brandId, inviteId: req.params.inviteId, by: ctx.actor.id },
      'Owner invite revoked',
    );
  res.status(204).end();
};

// Staging only (the router 404s them in production). Accounts' emails: never cached, never logged.
export const listStagingTeam: RequestHandler = async (_req, res) => {
  res.set('Cache-Control', 'no-store').json(await stagingTeamService.listStagingTeam());
};

export const assignStagingTeam: BodyHandler<StagingTeamAssignInput> = async (req, res) => {
  const ctx = requestContext(req);
  await stagingTeamService.assignStagingTeam(req.body, ctx);
  req.log.info({ ...req.body, by: ctx.actor.id }, 'Staging team assigned');
  res.status(204).end();
};

// Reconciliation (P5.10, no screen until P7.4). Money and order ids: never cached by the browser.
export const listReconExceptions: QueryHandler<ListReconExceptionsQuery> = async (req, res) => {
  const exceptions = await reconService.listExceptions(req.query.status);
  res.set('Cache-Control', 'no-store').json({ exceptions: exceptions.map(toReconExceptionDto) });
};

export const resolveReconException: BodyHandler<
  ResolveReconExceptionInput,
  { exceptionId: string }
> = async (req, res) => {
  const ctx = requestContext(req);
  const { exception, repeated } = await reconService.resolveException(
    req.params.exceptionId,
    req.body.note,
    ctx,
  );
  // A repeat changed nothing: no line for it. The note stays in audit_log, not the log.
  if (!repeated)
    req.log.info(
      { exceptionId: exception.id, kind: exception.kind, by: ctx.actor.id },
      'Reconciliation exception resolved',
    );
  res.set('Cache-Control', 'no-store').json({ exception: toReconExceptionDto(exception) });
};

export const listRefunds: QueryHandler<ListRefundsQuery> = async (req, res) => {
  const refunds = await reconService.listRefunds(req.query.state);
  res.set('Cache-Control', 'no-store').json({ refunds: refunds.map(toAdminRefundDto) });
};

export const retryRefund: RequestHandler<{ refundId: string }> = async (req, res) => {
  const ctx = requestContext(req);
  const { refund, repeated } = await reconService.retryRefund(req.params.refundId, ctx);
  if (!repeated)
    req.log.info(
      { refundId: refund.id, orderId: refund.order_id, by: ctx.actor.id },
      'Refund retried',
    );
  res.set('Cache-Control', 'no-store').json({ refund: toAdminRefundDto(refund) });
};

// Stores (P7.4). The reason an admin gives stays in the store row and its audit row, never in the log.
export const listAdminStores: QueryHandler<AdminStoreListQuery> = async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await adminStoreService.listAdminStores(req.query));
};

const STORE_MOVES = { suspend: 'SUSPENDED', restore: 'ACTIVE', archive: 'ARCHIVED' } as const;

/** POST /api/admin/stores/:storeId/suspend, /restore and /archive: one handler per move. */
const moveStore =
  (move: keyof typeof STORE_MOVES): BodyHandler<StoreStatusReasonInput, { storeId: string }> =>
  async (req, res) => {
    const ctx = requestContext(req);
    const { store, changed } = await adminStoreService.changeStoreStatus(
      req.params.storeId,
      STORE_MOVES[move],
      req.body.reason,
      ctx,
    );
    // A repeat changed nothing: no line for it.
    if (changed)
      req.log.info(
        { storeId: store.id, status: store.status, by: ctx.actor.id },
        'Store status changed',
      );
    res.set('Cache-Control', 'no-store').json({ store });
  };

export const suspendStore = moveStore('suspend');
export const restoreStore = moveStore('restore');
export const archiveStore = moveStore('archive');

/** GET /api/admin/stores/:storeId/view: the read-only support view (D8); each open leaves an audit row. */
export const getStoreView: RequestHandler<{ storeId: string }> = async (req, res) => {
  const ctx = requestContext(req);
  const view = await adminStoreService.getStoreView(req.params.storeId, ctx);
  req.log.info({ storeId: view.store.id, by: ctx.actor.id }, 'Store support view opened');
  // A store's orders: never kept by the browser past the admin's sign-out.
  res.set('Cache-Control', 'no-store').json(view);
};
