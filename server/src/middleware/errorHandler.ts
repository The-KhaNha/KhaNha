import type { ErrorRequestHandler, RequestHandler } from 'express';
import { PostgrestError } from '@supabase/supabase-js';
import { ZodError } from 'zod';
import {
  AppError,
  IntegrationError,
  InvariantError,
  payloadTooLarge,
  type ErrorCode,
  type ErrorDetails,
} from '../utils/errors';
import { asDatabaseUnavailable } from '../utils/supabase';
import { describeIssue } from './validate';

interface ErrorDescription {
  status: number;
  code: ErrorCode;
  message: string;
  details?: ErrorDetails;
  /** A level other than the status's usual one (AppError.logLevel, or a database error worth a second look). */
  logLevel?: 'debug' | 'warn';
  /** Constant fields added to the log line; never the value the client sent. */
  logFields?: Record<string, string>;
}

const UPSTREAM_UNAVAILABLE: ErrorDescription = {
  status: 503,
  code: 'UPSTREAM_UNAVAILABLE',
  message: 'The service is temporarily unavailable. Please try again in a moment.',
};
const RETRY_AFTER_SECONDS = '5';

const INTERNAL: ErrorDescription = {
  status: 500,
  code: 'INTERNAL',
  message: 'Something went wrong. Please try again.',
};

/**
 * Responses whose failure was logged at debug. app.ts's access line follows them down, so an expected repeat (a stale
 * tab's 426, a 429 after the first in its window) writes nothing above debug.
 */
export const loggedAtDebug = new WeakSet<object>();

/** Final non-error middleware: anything that reached here matched no route. */
export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: `No route matches ${req.method} ${req.path}.` },
  });
};

// Express only treats a 4-argument function as an error handler, so `_next` must stay.
export const errorHandler: ErrorRequestHandler = (thrown: unknown, req, res, _next) => {
  const err = asDatabaseUnavailable(thrown) ?? thrown;
  const { status, code, message, details, logLevel, logFields } = describeError(err);
  if (err instanceof IntegrationError) res.set('Retry-After', RETRY_AFTER_SECONDS);
  // A 429 raised past the limiters (the unpaid-checkout cap, a phone code's daily bound) carries its wait in the body;
  // the header says it too, as a limiter's own refusal does.
  else if (status === 429 && details && 'retryAfterSeconds' in details)
    res.set('Retry-After', String(details.retryAfterSeconds));
  // The one place a failed request is logged. Only 5xx carries the error and its stack; a 4xx is an expected
  // client error, and 401/403/429 and a pickup lockout (423) are warn because a burst of them is worth noticing. A repeat 429 in its window
  // is debug (AppError.logLevel): the first one already said so. A PGRST102 400 is warn (describeDatabaseError).
  // A 426 is debug: a stale tab keeps asking until it reloads, and each ask is expected.
  if (status >= 500) {
    const route = req.route ? `${req.baseUrl}${String(req.route.path)}` : req.path;
    const invariant = err instanceof InvariantError || undefined;
    // An error's own fields too (which order, which provider), so a 5xx names what it was about.
    const fields = { err, route, status, code, userId: req.user?.id, invariant, ...logFields };
    // A repeat of an outage already logged (the staff board retries every few seconds) is debug, like a repeat 429.
    if (err instanceof IntegrationError && err.repeat) {
      loggedAtDebug.add(res);
      req.log.debug(fields, 'Request failed');
    } else {
      req.log.error(fields, 'Request failed');
    }
  } else {
    const fields = { status, code, ...logFields };
    const level =
      status === 426
        ? 'debug'
        : logLevel || ([401, 403, 423, 429].includes(status) ? 'warn' : 'info');
    if (level === 'debug') loggedAtDebug.add(res);
    req.log[level](fields, message);
  }
  // The envelope is { error: { code, message } }, plus `details` when the error has them (utils/errors.ts
  // ErrorDetails: a cart line, a reused idempotency key, the field at fault, the seconds until a limit resets).
  res.status(status).json({ error: { code, message, ...(details && { details }) } });
};

function describeError(err: unknown): ErrorDescription {
  if (err instanceof AppError) return err;
  if (err instanceof IntegrationError) return UPSTREAM_UNAVAILABLE;
  if (err instanceof ZodError) {
    return { status: 400, code: 'VALIDATION_ERROR', message: describeIssue(err.issues[0]) };
  }
  if (err instanceof URIError) {
    // The router throws this when a path segment has bad percent-encoding (e.g. /api/orders/%E0).
    return { status: 400, code: 'BAD_REQUEST', message: 'The request URL is malformed.' };
  }
  if (err instanceof PostgrestError) return describeDatabaseError(err);
  return describeHttpError(err) ?? INTERNAL;
}

/**
 * Postgres errors (SQLSTATE codes) and PostgREST ones (PGRST…) that a client can cause despite validation; everything
 * else is a real 500.
 */
function describeDatabaseError(err: PostgrestError): ErrorDescription {
  switch (err.code) {
    case '22001': // value too long for the column
      return { status: 400, code: 'VALIDATION_ERROR', message: 'One of the values is too long.' };
    case '22021': // invalid byte sequence, e.g. a NUL byte that slipped past validation
    case '22P05': // untranslatable character, the same for JSON arguments
      return { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid characters in input.' };
    case 'PGRST102':
      // PostgREST could not read an RPC's arguments as JSON: a lone UTF-16 surrogate let through. Validation refuses
      // those, so this is also what a server bug building a bad RPC payload looks like: warn, so it is not lost at info.
      return {
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Invalid characters in input.',
        logLevel: 'warn',
        logFields: { dbCode: err.code },
      };
    default:
      return INTERNAL;
  }
}

/**
 * body-parser and raw-body throw http-errors carrying a `type` and a 4xx `status`.
 * The two a client can realistically trigger get their own codes; the rest stay 4xx without a stack trace.
 */
function describeHttpError(err: unknown): ErrorDescription | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const { type, status } = err as { type?: unknown; status?: unknown };

  if (type === 'entity.too.large') return payloadTooLarge();
  if (type === 'entity.parse.failed') {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'Malformed request body.' };
  }
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return { status, code: 'BAD_REQUEST', message: 'The request could not be processed.' };
  }
  return undefined;
}
