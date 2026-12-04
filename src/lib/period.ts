// Which month a moment belongs to. Pure: no network, no React.
//
// A month normally runs from the 1st to the last day. When next month's salary arrives early (on the last working day),
// the next month starts at the moment it was credited: everything from then on is paid out of the new salary.
import type { SalaryCredit } from "../types";
import { monthKey } from "./utils";

/** Salary credited on or after this day of the month pays for the following month. */
export const EARLY_SALARY_DAY = 20;

export function shiftMonth(month: string, by: number) {
  const [year, number] = month.split("-").map(Number);
  return monthKey(new Date(year, number - 1 + by, 1));
}

/** The month a salary credited at this moment pays for. */
export const fundedMonth = (when: Date) => (when.getDate() >= EARLY_SALARY_DAY ? shiftMonth(monthKey(when), 1) : monthKey(when));

/** The month (yyyy-mm) that a moment counts in. */
export function periodKey(when: Date | string, credits?: SalaryCredit[]): string {
  const date = typeof when === "string" ? new Date(when) : when;
  const calendar = monthKey(date);
  if (!credits?.length) return calendar;
  const next = shiftMonth(calendar, 1);
  const credit = credits.find((item) => item.month === next);
  return credit && date.getTime() >= new Date(credit.timestamp).getTime() ? next : calendar;
}

/**
 * The same moment placed inside the month it counts in, for day-by-day maths: a payment made after an early salary
 * counts as the 1st of the new month.
 */
export function periodDate(date: Date, credits?: SalaryCredit[]): Date {
  const period = periodKey(date, credits);
  if (period === monthKey(date)) return date;
  const [year, month] = period.split("-").map(Number);
  return new Date(year, month - 1, 1);
}
