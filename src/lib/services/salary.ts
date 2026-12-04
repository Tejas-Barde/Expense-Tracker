import { getFinance, restoreFinanceData } from "./finance";
import { listBudgets, restoreBudgets, setMonthSalary } from "./budgets";
import { fundedMonth, periodKey, shiftMonth } from "../period";
import type { SalaryCredit } from "../../types";

export interface SalaryUndo { salary: number; month: string; credit?: SalaryCredit; budgets: Awaited<ReturnType<typeof listBudgets>>; months: string[] }

/**
 * Records that a salary arrived. It pays for `fundedMonth(timestamp)`; if that is next month, next month starts now, and
 * whatever was left of the old salary joins savings. Recording the same month again replaces the earlier entry.
 */
export async function recordSalary(amount: number, timestamp: string, now = new Date()): Promise<SalaryUndo> {
  const when = new Date(timestamp);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter a salary greater than zero.");
  if (!Number.isFinite(when.getTime())) throw new Error("Enter a valid date and time.");
  if (when.getTime() > now.getTime() + 60_000) throw new Error("Record the salary once it has arrived.");
  const month = fundedMonth(when), previous = shiftMonth(month, -1);
  const finance = await getFinance();
  const budgets = await listBudgets();
  const credits = finance.salaryCredits ?? [];
  const next = [...credits.filter((item) => item.month !== month), { month, amount, timestamp: when.toISOString() }];
  // The month that is ending keeps the salary it was paid with.
  if (!(budgets[previous]?.salary) && finance.salary > 0) await setMonthSalary(previous, finance.salary);
  await setMonthSalary(month, amount);
  const isLatest = month >= periodKey(now, next);
  await restoreFinanceData({ ...finance, salary: isLatest ? amount : finance.salary, salaryCredits: next });
  return { salary: finance.salary, month, credit: credits.find((item) => item.month === month), budgets, months: [previous, month] };
}

export async function undoSalary(undo: SalaryUndo) {
  const finance = await getFinance();
  const others = (finance.salaryCredits ?? []).filter((item) => item.month !== undo.month);
  await restoreBudgets(undo.budgets, undo.months);
  await restoreFinanceData({ ...finance, salary: undo.salary, salaryCredits: undo.credit ? [...others, undo.credit] : others });
}

/** Removes a salary entry recorded by mistake. Month boundaries go back to the 1st. */
export async function removeSalaryCredit(month: string) {
  const finance = await getFinance();
  await restoreFinanceData({ ...finance, salaryCredits: (finance.salaryCredits ?? []).filter((item) => item.month !== month) });
}
