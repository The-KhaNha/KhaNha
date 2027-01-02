import { ratingOf, type DayFigures, type Figures } from '../domain/analytics';
import type { ComplaintRow } from '../services/complaint.service';
import type { ExpenseRow, listCosts } from '../services/cost.service';
import type { ReviewListRow, ReviewRow } from '../services/review.service';
import type { OrderWindowRow } from '../services/orderWindow.service';
import type {
  AdminRefundDto,
  AnalyticsFiguresDto,
  ComplaintDto,
  CostsDto,
  ExpenseDto,
  HandledComplaintDto,
  ManagedReviewDto,
  OrderWindowDto,
  OrderWindowRunLocalDto,
  PublicReviewDto,
  ReconExceptionDto,
  ReviewDto,
  UnitCostDto,
} from '../types/api';
import { paiseToRupeeText } from './money';
import type { Tables } from '../types/database';
import { toIso } from './serializers';

/**
 * The DTOs of what managers and admins read back (complaints, order windows, reviews, analytics, costs, reconciliation
 * exceptions, refunds), split from serializers.ts by responsibility.
 */

const COMPLAINT_PHOTO = {
  PENDING: 'PROCESSING',
  UPLOADED: 'PROCESSING',
  PROCESSED: 'READY',
  FAILED: 'FAILED',
} as const;

/** A complaint for the customer who wrote it: not who handles it, nor what the store told the admin. */
export function toComplaintDto(row: ComplaintRow): ComplaintDto {
  return {
    id: row.id,
    order: row.order && {
      id: row.order.id,
      orderNumber: row.order.order_number,
      pickupToken: row.order.pickup_token,
      storeName: row.order.store_name,
    },
    // Text with a CHECK in the database, so the generated types say string.
    kind: row.kind as ComplaintDto['kind'],
    body: row.body,
    status: row.status as ComplaintDto['status'],
    resolution: row.resolution as ComplaintDto['resolution'],
    resolutionNote: row.resolution_note,
    photo: row.photo && COMPLAINT_PHOTO[row.photo.status],
    createdAt: toIso(row.created_at),
    resolvedAt: row.resolved_at && toIso(row.resolved_at),
  };
}

/** For who answers it: the store's managers and owner, or an admin. */
export function toHandledComplaintDto(row: ComplaintRow): HandledComplaintDto {
  return {
    ...toComplaintDto(row),
    customerName: row.customer.name,
    escalationReason: row.escalation_reason as HandledComplaintDto['escalationReason'],
    storeNote: row.store_note,
  };
}

const hhmm = (time: string): string => time.slice(0, 5);

/** An instant's store-local day (YYYY-MM-DD) and time (HH:MM). */
function localDayTime(iso: string, timeZone: string): { day: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

const daysBetween = (later: string, earlier: string): number =>
  Math.round((Date.parse(later) - Date.parse(earlier)) / (24 * 60 * 60 * 1000));

/** A run's times in the window's own terms, so a manager's editor starts from this run as it stands. */
function runLocal(
  run: OrderWindowRow['order_window_runs'][number],
  timeZone: string,
): OrderWindowRunLocalDto {
  const opens = localDayTime(run.opens_at, timeZone);
  const cutoff = localDayTime(run.cutoff_at, timeZone);
  return {
    opensDaysBefore: daysBetween(run.pickup_on, opens.day),
    opensAt: opens.time,
    cutoffDaysBefore: daysBetween(run.pickup_on, cutoff.day),
    cutoffAt: cutoff.time,
    pickupFrom: localDayTime(run.pickup_from, timeZone).time,
    pickupUntil: localDayTime(run.pickup_until, timeZone).time,
  };
}

export function toOrderWindowDto(row: OrderWindowRow): OrderWindowDto {
  return {
    id: row.id,
    name: row.name,
    repeatWeekdays: row.repeat_weekdays,
    onceOn: row.once_on,
    opensDaysBefore: row.opens_days_before,
    opensAt: row.opens_at === null ? null : hhmm(row.opens_at),
    cutoffDaysBefore: row.cutoff_days_before,
    cutoffAt: hhmm(row.cutoff_at),
    pickupFrom: hhmm(row.pickup_from),
    pickupUntil: hhmm(row.pickup_until),
    maxOrders: row.max_orders,
    allowModifiers: row.allow_modifiers,
    allowNotes: row.allow_notes,
    items: row.order_window_items.map((item) => ({
      menuItemId: item.menu_item_id,
      maxQty: item.max_qty,
      fixedOptionIds: item.fixed_modifier_option_ids,
    })),
    runs: row.order_window_runs.map((run) => ({
      id: run.id,
      pickupOn: run.pickup_on,
      opensAt: toIso(run.opens_at),
      cutoffAt: toIso(run.cutoff_at),
      pickupFrom: toIso(run.pickup_from),
      pickupUntil: toIso(run.pickup_until),
      skipped: run.skipped,
      changed: run.changed_at !== null,
      orderCount: run.orders[0]?.count ?? 0,
      local: runLocal(run, row.stores.timezone),
    })),
  };
}

/** The caller's own review: a thumb is stored as 5 (up) or 1 (down). */
export function toReviewDto(row: ReviewRow, editableUntil: Date): ReviewDto {
  return {
    id: row.id,
    orderId: row.order_id,
    rating: row.rating,
    comment: row.comment,
    tags: row.tags,
    items: row.items.map((i) => ({ orderItemId: i.order_item_id, liked: i.rating === 5 })),
    status: row.status as ReviewDto['status'],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    editableUntil: editableUntil.toISOString(),
  };
}

/** A store's figures (a day, a month, a range or a branch) as the analytics API sends them. */
export function toAnalyticsFiguresDto(f: Figures): AnalyticsFiguresDto {
  return {
    ordersPaid: f.orders_paid,
    ordersCollected: f.orders_collected,
    ordersExpired: f.orders_expired,
    ordersCancelled: f.orders_cancelled,
    ordersRejected: f.orders_rejected,
    grossSalesPaise: f.gross_sales_paise,
    refundsPaise: f.refunds_paise,
    netSalesPaise: f.net_sales_paise,
    commissionPaise: f.commission_paise,
    avgAcceptSeconds: f.avg_accept_seconds,
    avgPrepMinutes: f.avg_prep_minutes,
    p90PrepMinutes: f.p90_prep_minutes,
    slaBreaches: f.sla_breaches,
    uniqueCustomers: f.unique_customers,
    newCustomers: f.new_customers,
    ratingCount: f.rating_count,
    rating: ratingOf(f),
  };
}

/** The analytics export's columns (GET …/analytics/export.csv), one line per day; money in rupees. */
export const ANALYTICS_CSV_HEADER = [
  'Date',
  'Orders paid',
  'Collected',
  'Expired',
  'Cancelled',
  'Rejected',
  'Gross sales (INR)',
  'Refunds (INR)',
  'Net sales (INR)',
  'Commission (INR)',
  'Average acceptance (seconds)',
  'Average preparation (minutes)',
  '90th percentile preparation (minutes)',
  'Late orders',
  'Customers',
  'New customers',
  'Ratings',
  'Average rating',
] as const;

/** One day's cells, in ANALYTICS_CSV_HEADER's order. */
export function toAnalyticsCsvCells(day: DayFigures): (string | number | null)[] {
  const rating = ratingOf(day);
  return [
    day.business_date,
    day.orders_paid,
    day.orders_collected,
    day.orders_expired,
    day.orders_cancelled,
    day.orders_rejected,
    paiseToRupeeText(day.gross_sales_paise),
    paiseToRupeeText(day.refunds_paise),
    paiseToRupeeText(day.net_sales_paise),
    paiseToRupeeText(day.commission_paise),
    day.avg_accept_seconds,
    day.avg_prep_minutes,
    day.p90_prep_minutes,
    day.sla_breaches,
    day.unique_customers,
    day.new_customers,
    day.rating_count,
    rating === null ? null : rating.toFixed(2),
  ];
}

/**
 * The writer as a stranger may see them: the first name and the last name's initial ("Asha K."), a one-word name as it
 * is, and "A customer" for a deleted account (delete_own_account renames it "Deleted customer"). Never the surname.
 */
export function reviewAuthor(name: string | null | undefined, deleted: boolean): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (deleted || !first) return 'A customer';
  const last = words.length > 1 ? words.at(-1) : undefined;
  return last ? `${first} ${[...last][0]}.` : first;
}

/** A published review as anyone reads it: no user id, no order id, no status. */
export function toPublicReviewDto(row: ReviewListRow): PublicReviewDto {
  return {
    id: row.id,
    rating: row.rating,
    comment: row.comment,
    tags: row.tags,
    items: row.items.map((i) => ({
      menuItemId: i.menu_item_id,
      name: i.line.name,
      liked: i.rating === 5,
    })),
    createdAt: toIso(row.created_at),
    author: reviewAuthor(row.author.name, row.author.deleted_at !== null),
  };
}

/** A review as its café's managers and an admin read it: the public view, its status, the report and the decision. */
export function toManagedReviewDto(row: ReviewListRow): ManagedReviewDto {
  return {
    ...toPublicReviewDto(row),
    storeId: row.store_id,
    storeName: row.store.name,
    orderId: row.order_id,
    status: row.status as ManagedReviewDto['status'],
    reported:
      row.reported_reason && row.reported_at
        ? { reason: row.reported_reason, at: toIso(row.reported_at) }
        : null,
    moderated:
      row.moderated_reason && row.moderated_at
        ? { reason: row.moderated_reason, at: toIso(row.moderated_at) }
        : null,
  };
}

interface CostRow {
  unit_cost_paise: number;
  effective_from: string;
  from_template: boolean;
}

const toUnitCostDto = (row: CostRow | undefined): UnitCostDto | null =>
  row
    ? {
        unitCostPaise: row.unit_cost_paise,
        effectiveFrom: row.effective_from,
        source: row.from_template ? 'TEMPLATE' : 'OWN',
      }
    : null;

export function toCostsDto({
  timezone,
  items,
  groups,
  itemGroupIds,
  itemCosts,
  optionCosts,
}: Awaited<ReturnType<typeof listCosts>>): CostsDto {
  return {
    timezone,
    items: items.map((item) => ({
      menuItemId: item.id,
      name: item.name,
      category: item.category,
      modifierGroupIds: itemGroupIds[item.id] ?? [],
      cost: toUnitCostDto(itemCosts.get(item.id)),
    })),
    modifierGroups: groups.map((group) => ({
      id: group.id,
      name: group.name,
      options: group.options.map((option) => ({
        id: option.id,
        name: option.name,
        cost: toUnitCostDto(optionCosts.get(option.id)),
      })),
    })),
  };
}

export function toExpenseDto(row: ExpenseRow): ExpenseDto {
  return {
    id: row.id,
    category: row.category,
    amountPaise: row.amount_paise,
    incurredOn: row.incurred_on,
    // The column's CHECK admits only these two.
    recurrence: row.recurrence as ExpenseDto['recurrence'],
    note: row.note,
    createdAt: row.created_at,
  };
}

export function toReconExceptionDto(row: Tables<'recon_exceptions'>): ReconExceptionDto {
  return {
    id: row.id,
    kind: row.kind,
    provider: row.provider,
    orderId: row.order_id,
    detail: row.detail as Record<string, unknown>,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    resolutionNote: row.resolution_note,
  };
}

export function toAdminRefundDto(row: Tables<'refunds'>): AdminRefundDto {
  return {
    id: row.id,
    orderId: row.order_id,
    paymentId: row.payment_id,
    amountPaise: row.amount_paise,
    reason: row.reason,
    state: row.state,
    attempts: row.attempts,
    lastError: row.last_error,
    gatewayRefundId: row.gateway_refund_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    processedAt: row.processed_at,
  };
}
