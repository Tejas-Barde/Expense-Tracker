// Savings maths. Pure: no network, no React.
//
//   Savings this month  = money you set aside this month. It leaves your salary straight away, because it is
//                         moved to another account.
//   Month-end leftover  = salary - account outflow - set aside, once the month is over. Whatever was not spent
//                         joins your savings. It is negative if you spent more than your salary (savings were used).
//   Total savings       = opening balance + every completed month (set aside + leftover) + this month's set aside.
//
// A completed month therefore adds exactly (salary - outflow) to the total: everything that was not spent.

export interface SavingsSettings {
  /** Savings you already had when you started tracking. */
  opening: number;
  /** yyyy-mm: the first month included in the total. */
  startMonth: string;
}
export interface BudgetSnapshot { savings?: number; salary?: number }

export interface MonthSavings {
  month: string;
  salary: number;
  /** Money that left the account (from the summary: expenses, lending, repayments, minus money received). */
  outflow: number;
  setAside: number;
  /** salary - outflow - setAside. For the current month this is a projection, not yet part of the total. */
  leftover: number;
  completed: boolean;
}
export interface SavingsSummary {
  months: MonthSavings[];
  /** Opening + completed months + this month's set aside. */
  total: number;
  /** Total as it stood before this month began. */
  totalBeforeThisMonth: number;
  thisMonth: MonthSavings;
  /** What the total becomes at month end if nothing else is spent. */
  projectedTotal: number;
}

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);
const rupees = (paise: number) => paise / 100;

/** Every month from `start` to `end`, inclusive, as yyyy-mm. Empty if start is after end. */
export function monthsBetween(start: string, end: string): string[] {
  const result: string[] = [];
  let [y, m] = start.split("-").map(Number);
  const [endY, endM] = end.split("-").map(Number);
  if (!y || !m || !endY || !endM) return result;
  while (y < endY || (y === endY && m <= endM)) {
    result.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return result;
}

export function summarizeSavings(input: {
  settings: SavingsSettings;
  currentMonth: string;
  budgets: Record<string, BudgetSnapshot>;
  /** Salary now, used for months that have no salary of their own recorded. */
  currentSalary: number;
  outflowFor: (month: string) => number;
}): SavingsSummary {
  const { settings, currentMonth, budgets, currentSalary, outflowFor } = input;
  const start = settings.startMonth && settings.startMonth <= currentMonth ? settings.startMonth : currentMonth;
  // A month's salary is the one saved with its budget; otherwise the most recent earlier one; otherwise today's.
  const earliestSnapshot = Object.keys(budgets).filter((month) => (budgets[month]?.salary ?? 0) > 0).sort()[0];
  let lastSalary = earliestSnapshot && earliestSnapshot > start ? budgets[earliestSnapshot].salary! : currentSalary;
  const months: MonthSavings[] = monthsBetween(start, currentMonth).map((month) => {
    const own = budgets[month]?.salary;
    if (own && own > 0) lastSalary = own;
    const salary = month === currentMonth ? (own && own > 0 ? own : currentSalary || lastSalary) : lastSalary;
    const outflow = outflowFor(month);
    const setAside = Math.max(0, budgets[month]?.savings ?? 0);
    // Without a salary there is nothing to say about leftovers, so only what was set aside counts.
    const leftover = salary > 0 ? rupees(cents(salary) - cents(outflow) - cents(setAside)) : 0;
    return { month, salary, outflow, setAside, leftover, completed: month < currentMonth };
  });
  const thisMonth = months[months.length - 1];
  const closed = months.filter((entry) => entry.completed);
  const closedPaise = closed.reduce((sum, entry) => sum + cents(entry.setAside) + cents(entry.leftover), 0);
  const totalBeforeThisMonth = rupees(cents(settings.opening) + closedPaise);
  return {
    months,
    total: rupees(cents(totalBeforeThisMonth) + cents(thisMonth.setAside)),
    totalBeforeThisMonth,
    thisMonth,
    projectedTotal: rupees(cents(totalBeforeThisMonth) + cents(thisMonth.setAside) + cents(thisMonth.leftover)),
  };
}
