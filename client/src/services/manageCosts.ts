import type { Costs, Expense } from '../types/api';
import { request } from './api';

const base = (storeId: string, tail: string) => `/stores/${encodeURIComponent(storeId)}${tail}`;

/** Exactly one of the two ids. */
export type CostInput = { unitCostPaise: number; effectiveFrom: string } & (
  { menuItemId: string } | { optionId: string }
);

/** `id` is made here, so a retried request records the expense once. */
export type ExpenseInput = Pick<
  Expense,
  'id' | 'category' | 'amountPaise' | 'incurredOn' | 'recurrence'
> & { note?: string };

export const fetchCosts = (storeId: string) => request<Costs>(base(storeId, '/costs'));

export const setCost = (storeId: string, input: CostInput) =>
  request<void>(base(storeId, '/costs'), { method: 'PUT', body: input });

export const fetchExpenses = async (storeId: string) =>
  (await request<{ expenses: Expense[] }>(base(storeId, '/expenses'))).expenses;

export const addExpense = (storeId: string, input: ExpenseInput) =>
  request<{ expense: Expense }>(base(storeId, '/expenses'), { method: 'POST', body: input });

export const deleteExpense = (storeId: string, expenseId: string) =>
  request<void>(base(storeId, `/expenses/${encodeURIComponent(expenseId)}`), { method: 'DELETE' });
