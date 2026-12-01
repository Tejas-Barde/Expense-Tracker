// Pure helpers that make adding a transaction quicker. No network, no React.
import type { Expense } from "../types";
import { evaluateAmount } from "./utils";

/**
 * Splits "67 petrol" or "250+120 lunch with team" into an amount and a note.
 * Only when the first part is a valid amount and the rest starts with a letter, so "3 x 80" stays a sum.
 */
export function splitAmountAndNote(text: string): { amount: string; note: string } | null {
  const match = /^\s*([^A-Za-zऀ-ॿ]*?\d)\s+([A-Za-zऀ-ॿ].*)$/.exec(text);
  if (!match) return null;
  const amount = match[1].trim(), note = match[2].trim();
  if (!note || /^[x×]\s*[\d.]/i.test(note) || /^[x×]$/i.test(note)) return null;
  return evaluateAmount(amount) === null ? null : { amount, note };
}

export interface QuickPick { note: string; categoryId: string; amount: number; count: number }

/**
 * The notes you use most, with the category and amount of their latest use, so a repeat purchase is one tap.
 * `expenses` must be newest first (as listExpenses returns them). `skip` drops rows that are not good templates
 * (payments between people, EMI postings, split bills).
 */
export function frequentEntries(expenses: Expense[], skip: (expense: Expense) => boolean, limit = 6): QuickPick[] {
  const groups = new Map<string, QuickPick & { order: number }>();
  expenses.forEach((expense, order) => {
    const note = expense.note.trim();
    if (!note || skip(expense)) return;
    const key = note.toLocaleLowerCase();
    const current = groups.get(key);
    if (current) current.count += 1;
    else groups.set(key, { note, categoryId: expense.categoryId, amount: expense.amount, count: 1, order });
  });
  return [...groups.values()]
    .filter((item) => item.count >= 2)
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, limit)
    .map(({ order: _order, ...pick }) => pick);
}

/** The most recent amount for each note (lower-cased), for filling in the amount when a known note is typed. */
export function lastAmountByNote(expenses: Expense[], skip: (expense: Expense) => boolean) {
  const result = new Map<string, number>();
  for (const expense of expenses) {
    const key = expense.note.trim().toLocaleLowerCase();
    if (key && !result.has(key) && !skip(expense)) result.set(key, expense.amount);
  }
  return result;
}

/** Categories ordered by how often they are used, most used first, so the likely one is closest to hand. */
export function categoriesByUse<T extends { $id: string }>(categories: T[], expenses: Expense[]): T[] {
  const counts = new Map<string, number>();
  expenses.forEach((expense) => counts.set(expense.categoryId, (counts.get(expense.categoryId) ?? 0) + 1));
  return [...categories].sort((a, b) => (counts.get(b.$id) ?? 0) - (counts.get(a.$id) ?? 0));
}
