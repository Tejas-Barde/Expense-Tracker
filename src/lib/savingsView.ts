import type { Expense, FinanceData, Trip } from "../types";
import { summarizeSavings, type BudgetSnapshot, type SavingsSettings } from "./savings";
import { summarizeMonth } from "./summary";

/** Savings for the app's real data: each month's outflow comes from the same summary the dashboard uses. */
export function buildSavings(data: { expenses: Expense[]; finance: FinanceData; trips: Trip[]; budgets: Record<string, BudgetSnapshot>; settings: SavingsSettings; currentMonth: string }) {
  return summarizeSavings({
    settings: data.settings, currentMonth: data.currentMonth, budgets: data.budgets, currentSalary: data.finance.salary,
    outflowFor: (month) => summarizeMonth(data.expenses, data.finance, data.trips, month).cashSpent,
  });
}
