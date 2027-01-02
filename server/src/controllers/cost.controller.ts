import type { RequestHandler } from 'express';
import { currentStore, requestContext } from '../middleware/auth';
import type { AddExpenseInput, ExpensesQuery, SetCostInput } from '../schemas/cost.schema';
import * as costService from '../services/cost.service';
import type { BodyHandler } from '../types/http';
import { toCostsDto, toExpenseDto } from '../utils/insightSerializers';

// Costs and expenses (P7.2), every route after requireStore('costs.edit'). Private figures: never stored.

/** GET /api/stores/:storeId/costs */
export const listCosts: RequestHandler = async (req, res) => {
  const costs = await costService.listCosts(currentStore(req).id);
  res.set('Cache-Control', 'no-store').json(toCostsDto(costs));
};

/** PUT /api/stores/:storeId/costs */
export const setCost: BodyHandler<SetCostInput> = async (req, res) => {
  await costService.setCost(currentStore(req).id, req.body, requestContext(req));
  res.status(204).end();
};

/** GET /api/stores/:storeId/expenses?from&to */
export const listExpenses: RequestHandler = async (req, res) => {
  const rows = await costService.listExpenses(currentStore(req).id, req.query as ExpensesQuery);
  res.set('Cache-Control', 'no-store').json({ expenses: rows.map(toExpenseDto) });
};

/** POST /api/stores/:storeId/expenses: 201 for a new expense, 200 for a retry of one already recorded. */
export const addExpense: BodyHandler<AddExpenseInput> = async (req, res) => {
  const { expense, added } = await costService.addExpense(
    currentStore(req).id,
    req.body,
    requestContext(req),
  );
  res
    .status(added ? 201 : 200)
    .set('Cache-Control', 'no-store')
    .json({ expense: toExpenseDto(expense) });
};

/** DELETE /api/stores/:storeId/expenses/:expenseId */
export const deleteExpense: RequestHandler = async (req, res) => {
  await costService.deleteExpense(
    currentStore(req).id,
    String(req.params.expenseId),
    requestContext(req),
  );
  res.status(204).end();
};
