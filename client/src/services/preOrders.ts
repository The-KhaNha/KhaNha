import type { OrderWindow, OrderWindowItem } from '../types/api';
import { request } from './api';

const base = (storeId: string, tail = '') =>
  `/stores/${encodeURIComponent(storeId)}/order-windows${tail}`;

/** A pre-order as saved: the whole body, every time (POST and PATCH both replace it). */
export interface OrderWindowInput {
  name: string;
  repeatWeekdays: number[];
  onceOn: string | null;
  opensDaysBefore: number;
  opensAt: string | null;
  cutoffDaysBefore: number;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
  maxOrders: number | null;
  allowModifiers: boolean;
  allowNotes: boolean;
  items: OrderWindowItem[];
}

/** One run changed alone: skipped (or brought back), or moved to new times. */
export type RunChange =
  | { skipped: boolean }
  | {
      pickupOn: string;
      /** Both or neither: left out, the run keeps its opening. */
      opensDaysBefore?: number;
      opensAt?: string;
      cutoffDaysBefore: number;
      cutoffAt: string;
      pickupFrom: string;
      pickupUntil: string;
    };

export const fetchOrderWindows = async (storeId: string) =>
  (await request<{ orderWindows: OrderWindow[] }>(base(storeId))).orderWindows;

export const createOrderWindow = async (storeId: string, input: OrderWindowInput) =>
  (await request<{ orderWindow: OrderWindow }>(base(storeId), { method: 'POST', body: input }))
    .orderWindow;

export const updateOrderWindow = async (storeId: string, id: string, input: OrderWindowInput) =>
  (
    await request<{ orderWindow: OrderWindow }>(base(storeId, `/${encodeURIComponent(id)}`), {
      method: 'PATCH',
      body: input,
    })
  ).orderWindow;

export const deleteOrderWindow = (storeId: string, id: string) =>
  request<void>(base(storeId, `/${encodeURIComponent(id)}`), { method: 'DELETE' });

export const changeOrderWindowRun = async (
  storeId: string,
  id: string,
  runId: string,
  change: RunChange,
) =>
  (
    await request<{ orderWindow: OrderWindow }>(
      base(storeId, `/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`),
      { method: 'PATCH', body: change },
    )
  ).orderWindow;
