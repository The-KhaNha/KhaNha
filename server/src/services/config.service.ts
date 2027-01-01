import { STORE_TAGS } from '../domain/discovery';
import type { ConfigDto } from '../types/api';
import { env } from '../utils/env';
import { IntegrationError } from '../utils/errors';
import { logger } from '../utils/logger';
import { APP_VERSION } from '../utils/version';
import { evaluateFlag, getFlags, type FlagContext } from './flags.service';
import { getSettings } from './settings.service';

// Every app start fetches the config, so an unreadable flags table would log on each one: once per outage instead.
let flagsUnreadable = false;
// The same for the staff board's per-store read, which retries every poll while it fails.
let storeFlagsUnreadable = false;

/**
 * Every client-visible flag for `/api/config`, for nobody in particular: an untargeted flag is its `enabled`, a targeted
 * one is false (the staff board reads its store's through `storeFeatures`). Fails closed: if the flags cannot be read,
 * the client gets no features, never a 500 on the config every app start needs.
 */
export async function clientFeatures(): Promise<Record<string, boolean>> {
  try {
    const features = visibleFeatures(await getFlags(), {});
    flagsUnreadable = false;
    return features;
  } catch (err) {
    if (!flagsUnreadable) logger.warn({ err }, 'Feature flags unreadable, no features');
    flagsUnreadable = true;
    return {};
  }
}

/**
 * One store's client-visible flags for the staff board (`GET /stores/:storeId/features`, P6.4). Unlike the config, an
 * unreadable flags table is an error (503 `UPSTREAM_UNAVAILABLE`): "nothing on" would quietly turn a store's pickup-code
 * check off, so the board keeps its saved copy, or waits, instead.
 */
export async function storeFeatures(ctx: FlagContext): Promise<Record<string, boolean>> {
  try {
    const features = visibleFeatures(await getFlags(), ctx);
    storeFlagsUnreadable = false;
    return features;
  } catch (err) {
    // The board retries every few seconds while this fails: the error handler logs the first failure of an outage at
    // `error` and the repeats at `debug`.
    const repeat = storeFlagsUnreadable;
    storeFlagsUnreadable = true;
    if (err instanceof IntegrationError)
      throw repeat
        ? new IntegrationError(err.provider, err.operation, err.retryable, {
            cause: err.cause,
            repeat,
          })
        : err;
    throw new IntegrationError('supabase', 'feature_flags read', true, { cause: err, repeat });
  }
}

function visibleFeatures(flags: Awaited<ReturnType<typeof getFlags>>, ctx: FlagContext) {
  const visible = [...flags.values()].filter((flag) => flag.clientVisible);
  return Object.fromEntries(visible.map((flag) => [flag.key, evaluateFlag(flag, ctx)]));
}

/**
 * What the client needs to run: limits, poll intervals, the session length, the error-reporting sample, the
 * client-visible flags and the payment provider. Derived
 * from the cached site settings, so it has no cache key or invalidation of its own: an admin's change reaches it
 * through invalidate('site_settings'), and a flag flip through invalidate('feature_flags').
 */
export async function getConfig(): Promise<ConfigDto> {
  const [settings, features] = await Promise.all([getSettings(), clientFeatures()]);
  return {
    serverVersion: APP_VERSION,
    minClientVersion: settings.min_client_version,
    features,
    // The provider a new checkout uses; null where there is none (production until a merchant account is live), which
    // the checkout page explains before Pay. No provider has a public key yet: a client SDK arrives with an adapter.
    payment:
      env.PAYMENT_PROVIDER === 'none' ? null : { provider: env.PAYMENT_PROVIDER, publicKey: null },
    limits: {
      maxLinesPerOrder: settings.max_lines_per_order,
      maxCancellationFeePercent: settings.max_cancellation_fee_percent,
    },
    polling: {
      orderMs: settings.order_poll_ms,
      ordersMs: settings.orders_poll_ms,
      staffBoardMs: settings.staff_board_poll_ms,
    },
    session: { idleDays: env.SESSION_IDLE_DAYS },
    clientErrors: { samplePercent: settings.client_error_sample_percent },
    legal: {
      standardCancelMinutes: settings.standard_cancel_minutes,
      officerName: settings.grievance_officer_name,
      officerDesignation: settings.grievance_officer_designation,
      officerEmail: settings.grievance_officer_email,
      officerPhone: settings.grievance_officer_phone,
      sellerName: settings.seller_legal_name,
      sellerAddress: settings.seller_address,
      supportEmail: settings.support_email,
    },
    discovery: {
      radiusKm: settings.discovery_radius_km,
      rankWeights: {
        distance: settings.store_rank_weight_distance,
        rating: settings.store_rank_weight_rating,
        popularity: settings.store_rank_weight_popularity,
      },
      tags: STORE_TAGS.map(({ id, label }) => ({ id, label })),
    },
    // All three keys or none (utils/env.ts); only the public one ever leaves the server.
    push:
      env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY ? { publicKey: env.VAPID_PUBLIC_KEY } : null,
  };
}
