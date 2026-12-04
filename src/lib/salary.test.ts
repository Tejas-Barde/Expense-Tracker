import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ prefs: {} as Record<string, string> }));
vi.mock("./appwrite/client", () => ({
  ID: { unique: () => "id" }, Query: {}, DB: "db", TABLE: { expenses: "expenses" }, ownerPerms: () => [], tablesDB: {},
  account: { getPrefs: async () => ({ ...store.prefs }), updatePrefs: async (prefs: Record<string, string>) => { store.prefs = { ...prefs }; } },
}));

import { overBalance } from "./balance";
import { listBudgets } from "./services/budgets";
import { friendsByUse, getFinance, saveSalary } from "./services/finance";
import { recordSalary, undoSalary } from "./services/salary";
import { buildSavings } from "./savingsView";
import { summarizeMonth } from "./summary";
import type { Expense, FinanceData } from "../types";

const iso = (text: string) => new Date(text).toISOString();
const tx = (id: string, amount: number, when: string): Expense => ({ $id: id, userId: "u", amount, categoryId: "c", note: "x", timestamp: iso(when) });
const NOW = new Date("2026-11-30T20:00:00");
const expenses = [tx("a", 30000, "2026-11-10T10:00:00"), tx("b", 4000, "2026-11-30T15:00:00")];

beforeEach(() => { store.prefs = {}; });

describe("recording an early salary", () => {
  it("moves later payments into the new month and the old leftover into savings", async () => {
    await saveSalary(50000);
    await recordSalary(60000, iso("2026-11-30T12:00:00"), NOW);
    const finance = await getFinance(), budgets = await listBudgets();
    expect(finance.salary).toBe(60000);
    expect(budgets["2026-11"].salary).toBe(50000);
    expect(summarizeMonth(expenses, finance, [], "2026-11").cashSpent).toBe(30000);
    expect(summarizeMonth(expenses, finance, [], "2026-12").cashSpent).toBe(4000);
    const savings = buildSavings({ expenses, finance, trips: [], budgets, settings: { opening: 0, startMonth: "2026-11" }, currentMonth: "2026-12" });
    expect(savings.total).toBe(20000);
    expect(savings.thisMonth.leftover).toBe(56000);
  });
  it("can be undone", async () => {
    await saveSalary(50000);
    const undo = await recordSalary(60000, iso("2026-11-30T12:00:00"), NOW);
    await undoSalary(undo);
    expect((await getFinance()).salary).toBe(50000);
    expect((await getFinance()).salaryCredits).toEqual([]);
    expect(await listBudgets()).toEqual({});
  });
  it("rejects a salary dated in the future", async () => {
    await expect(recordSalary(1, iso("2026-12-05T12:00:00"), NOW)).rejects.toThrow(/arrived/);
  });
});

describe("overBalance", () => {
  const finance: FinanceData = { salary: 50000, loans: [], friendPaidExpenses: [] };
  const data = { expenses, finance, trips: [], setAside: 10000 };
  const when = iso("2026-11-30T19:00:00");
  it("blocks more than what is left of the salary", () => {
    expect(overBalance(data, 6000, when, undefined, NOW)).toBeNull();
    expect(overBalance(data, 6001, when, undefined, NOW)).toMatch(/Only/);
  });
  it("lets an edit keep or lower its cost, and counts its old amount as available", () => {
    expect(overBalance(data, 10000, when, expenses[1], NOW)).toBeNull();
    expect(overBalance(data, 10001, when, expenses[1], NOW)).toMatch(/Only/);
  });
  it("does not limit past months, free entries or an unset salary", () => {
    expect(overBalance(data, 1e9, iso("2026-10-01T10:00:00"), undefined, NOW)).toBeNull();
    expect(overBalance(data, 0, when, undefined, NOW)).toBeNull();
    expect(overBalance({ ...data, finance: { ...finance, salary: 0 } }, 1e9, when, undefined, NOW)).toBeNull();
  });
});

describe("friendsByUse", () => {
  it("lists the people dealt with most first", () => {
    const loan = (friend: string, day: number) => ({ id: friend + day, friend, amount: 1, repaid: 0, note: "", timestamp: iso(`2026-11-0${day}T10:00:00`) });
    const finance: FinanceData = { salary: 0, loans: [loan("Amit", 1), loan("zoya", 2), loan("Zoya", 3), loan("Ravi", 4)], friendPaidExpenses: [] };
    expect(friendsByUse(finance)).toEqual(["Zoya", "Ravi", "Amit"]);
  });
});
