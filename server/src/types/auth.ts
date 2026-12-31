import type { StoreAccess } from '../domain/permissions';
import type { Role, StoreRole, StoreStatus } from './enums';

/** The authenticated caller, attached to `req.user` by `requireAuth`. */
export interface AuthUser {
  id: string;
  role: Role;
  /** The stores the caller works at, read with the profile on every request. */
  memberships: { storeId: string; role: StoreRole }[];
  /** The brands the caller owns: OWNER of every store of each (ADR-001). */
  ownedBrandIds: string[];
  /**
   * The access token's `iat` (seconds). A write that must not outlive a reclaim (the phone writes) checks it against
   * sessions_revoked_at inside the write, since a reclaim can land after requireAuth read the profile (review of #368).
   */
  issuedAt?: number;
  /**
   * An ADMIN signed in without a second factor while ADMIN_MFA_REQUIRED is on: `role` is CUSTOMER for this request,
   * so no route grants admin power, and requireAdmin answers MFA_REQUIRED (P7.4a PR 04).
   */
  adminMfaPending?: boolean;
  /**
   * When this session last entered an authenticator code (seconds since epoch; the token's newest `amr` `totp` entry):
   * the step-up for deleting a branch or a chain counts it while it is recent (domain/stepUp.ts).
   */
  totpAt?: number;
}

/** The store a store route names, set by `requireStore` with the caller's access there. */
export interface StoreContext {
  id: string;
  brandId: string;
  status: StoreStatus;
  timezone: string;
}

/**
 * Who caused a write: recorded with the domain event it emits and its audit row. The roadmap's actor shape; a job's
 * writes will use another `type` (`actor_type` in the database). `storeRole` is the capacity a store-scoped request
 * acted in; the audit row records it as `actor_role` in place of the profile role.
 */
type Actor = {
  type: 'USER';
  id: string;
  role: Role;
  storeRole?: StoreAccess;
  /** A write made from a linked WhatsApp chat, as that profile (P7-B.3b): marks its event. */
  channel?: 'whatsapp';
};

/** What a write records about the request behind it, built once per request by its controller. */
export interface RequestContext {
  actor: Actor;
  requestId: string;
}
