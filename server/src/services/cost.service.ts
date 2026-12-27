import { COST_LIMITS } from '../schemas/limits';
import type { AddExpenseInput, ExpensesQuery, SetCostInput } from '../schemas/cost.schema';
import type { RequestContext } from '../types/auth';
import { notFound, validationError } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { listManagedItems } from './menu.service';
import { listStoreModifiers } from './modifier.service';
import { getStoreById } from './store.service';

// What a store says things cost it and what it spends (P7.2). Private to costs.edit and never cached; no menu, store
// or order payload reads these tables. The writes are SQL functions that also leave the audit row and the event.

const EXPENSE_COLUMNS =
  'id, category, amount_paise, incurred_on, recurrence, note, created_at' as const;

export type ExpenseRow = Awaited<ReturnType<typeof readExpense>>;

/** Today in the store's timezone: the last day a cost may start from. */
const todayIn = (timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

/** The live items and add-ons of a store, each with the cost in effect today (a branch's falls back to its template). */
export async function listCosts(storeId: string) {
  const store = await getStoreById(storeId);
  const args = { p_store_id: storeId, p_date: todayIn(store.timezone) };
  const [items, modifiers, itemCosts, optionCosts] = await Promise.all([
    listManagedItems(storeId),
    listStoreModifiers(storeId),
    supabaseAdmin.rpc('store_item_costs', args).throwOnError(),
    supabaseAdmin.rpc('store_option_costs', args).throwOnError(),
  ]);
  return {
    timezone: store.timezone,
    items: items.filter((i) => i.archived_at === null),
    ...modifiers,
    itemCosts: new Map(itemCosts.data.map((c) => [c.menu_item_id, c])),
    optionCosts: new Map(optionCosts.data.map((c) => [c.modifier_option_id, c])),
  };
}

function dateRefused(err: unknown, field: string): never {
  if (raisedByDatabase(err, 'COST_DATE_INVALID'))
    throw validationError('Choose a day from 2020 up to today.', field);
  throw err;
}

/** Sets the cost of a dish or an add-on of this store from a day on; another store's is 404. */
export async function setCost(
  storeId: string,
  input: SetCostInput,
  ctx: RequestContext,
): Promise<void> {
  const shared = {
    p_store_id: storeId,
    p_unit_cost_paise: input.unitCostPaise,
    p_effective_from: input.effectiveFrom,
    p_actor: ctx.actor,
    p_request_id: ctx.requestId,
  };
  try {
    // The schema admits exactly one of the two ids.
    if (input.menuItemId !== undefined)
      await supabaseAdmin
        .rpc('set_item_cost', { ...shared, p_menu_item_id: input.menuItemId })
        .throwOnError();
    else
      await supabaseAdmin
        .rpc('set_option_cost', { ...shared, p_option_id: String(input.optionId) })
        .throwOnError();
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND'))
      throw notFound(input.menuItemId ? 'Item not found.' : 'Option not found.');
    dateRefused(err, 'effectiveFrom');
  }
}

/** The store's expenses that were not removed, newest first. */
export async function listExpenses(storeId: string, { from, to }: ExpensesQuery) {
  let query = supabaseAdmin
    .from('store_expenses')
    .select(EXPENSE_COLUMNS)
    .eq('store_id', storeId)
    .is('deleted_at', null);
  if (from) query = query.gte('incurred_on', from);
  if (to) query = query.lte('incurred_on', to);
  const { data } = await query
    .order('incurred_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(COST_LIMITS.expenseListMax)
    .throwOnError();
  return data;
}

async function readExpense(storeId: string, id: string) {
  const { data } = await supabaseAdmin
    .from('store_expenses')
    .select(EXPENSE_COLUMNS)
    .eq('store_id', storeId)
    .eq('id', id)
    .single()
    .throwOnError();
  return data;
}

/** Records an expense; a repeat of the same id writes nothing and answers the row as first written. */
export async function addExpense(
  storeId: string,
  input: AddExpenseInput,
  ctx: RequestContext,
): Promise<{ expense: ExpenseRow; added: boolean }> {
  let added: boolean;
  try {
    const { data } = await supabaseAdmin
      .rpc('add_expense', {
        p_store_id: storeId,
        p_id: input.id,
        p_category: input.category,
        p_amount_paise: input.amountPaise,
        p_incurred_on: input.incurredOn,
        p_recurrence: input.recurrence,
        p_note: input.note,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    added = data;
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Expense not found.');
    dateRefused(err, 'incurredOn');
  }
  return { expense: await readExpense(storeId, input.id), added };
}

/** Removes an expense (the row is kept); removing it again changes nothing. Another store's is 404. */
export async function deleteExpense(
  storeId: string,
  expenseId: string,
  ctx: RequestContext,
): Promise<void> {
  if (!isUuid(expenseId)) throw notFound('Expense not found.');
  try {
    await supabaseAdmin
      .rpc('delete_expense', {
        p_store_id: storeId,
        p_expense_id: expenseId,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Expense not found.');
    throw err;
  }
}
