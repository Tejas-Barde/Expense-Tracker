// What is left of this month's salary, and whether a payment fits in it. Pure: no network, no React.
import type { Expense, FinanceData, Trip } from "../types";
import { periodKey } from "./period";
import { actualCashOut } from "./services/finance";
import { summarizeMonth } from "./summary";
import { money, round2 } from "./utils";

interface Data { expenses: Expense[]; finance: FinanceData; trips: Trip[]; setAside: number }

/**
 * An explanation if paying `cash` at `timestamp` would take more than is left of the current month's salary, else null.
 * Only the current month is limited: older entries record things that already happened. With no salary set there is
 * nothing to compare against. `editing` is the transaction being changed; lowering or keeping its cost is always allowed.
 */
export function overBalance(data: Data, cash: number, timestamp: string, editing?: Expense, now = new Date()): string | null {
  const { expenses, finance, trips, setAside } = data;
  const credits = finance.salaryCredits;
  const current = periodKey(now, credits);
  if (!(finance.salary > 0) || !(cash > 0) || periodKey(timestamp, credits) !== current) return null;
  const already = editing && periodKey(editing.timestamp, credits) === current ? actualCashOut(editing.$id, editing.amount, finance) : 0;
  if (cash <= already + 0.005) return null;
  const left = round2(finance.salary - summarizeMonth(expenses, finance, trips, current).cashSpent - Math.max(setAside, 0) + already);
  return cash > left + 0.005 ? `Only ${money(Math.max(left, 0))} is left of this month's salary.` : null;
}
