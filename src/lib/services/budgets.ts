import { getJSON, mutateJSON } from "./prefs";
import type { Budget } from "../../types";
export type StoredBudget = { total: number; limits: Record<string, number>; savings?: number; salary?: number };
type Stored = Record<string, StoredBudget>; // keyed by "YYYY-MM"
export async function getBudget(_uid: string, monthYear: string): Promise<Budget | null> {
  const b = (await getJSON<Stored>("budgets", {}))[monthYear];
  return b ? { id: monthYear, total: b.total, limits: b.limits, savings: b.savings, salary: b.salary } : null;
}
/** Every month's budget, for savings history. */
export const listBudgets = () => getJSON<Stored>("budgets", {});
/** `salary` is remembered with the month so later salary changes do not rewrite how that month is reported. */
export async function saveBudget(_uid: string, monthYear: string, total: number, limits: Record<string, number>, _id: string | null, savings = 0, salary?: number) {
  await mutateJSON<Stored>("budgets", (all) => ({ ...all, [monthYear]: { ...all[monthYear], total, limits, savings, ...(salary !== undefined ? { salary } : {}) } }), {});
}
/** Records a month's salary, leaving its budget as it is. */
export async function setMonthSalary(monthYear: string, salary: number) {
  await mutateJSON<Stored>("budgets", (all) => ({ ...all, [monthYear]: { ...(all[monthYear] ?? { total: 0, limits: {} }), salary } }), {});
}
/** Puts the named months back to how they were in `before`. */
export async function restoreBudgets(before: Stored, months: string[]) {
  await mutateJSON<Stored>("budgets", (all) => {
    const result = { ...all };
    for (const month of months) { if (before[month]) result[month] = before[month]; else delete result[month]; }
    return result;
  }, {});
}
/** Adds to what has been set aside this month, leaving the rest of the month's budget as it is. */
export async function addToSavings(monthYear: string, amount: number) {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter an amount greater than zero.");
  await mutateJSON<Stored>("budgets", (all) => {
    const current = all[monthYear] ?? { total: 0, limits: {} };
    return { ...all, [monthYear]: { ...current, savings: Math.round(((current.savings ?? 0) + amount) * 100) / 100 } };
  }, {});
}
/** Sets this month's savings to an exact amount (for correcting a mistake). */
export async function setMonthSavings(monthYear: string, amount: number) {
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Enter zero or more.");
  await mutateJSON<Stored>("budgets", (all) => ({ ...all, [monthYear]: { ...(all[monthYear] ?? { total: 0, limits: {} }), savings: amount } }), {});
}
