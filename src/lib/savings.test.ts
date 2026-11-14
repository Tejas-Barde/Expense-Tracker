import { describe, expect, it } from "vitest";
import { monthsBetween, summarizeSavings, type BudgetSnapshot } from "./savings";

const run = (extra: Partial<Parameters<typeof summarizeSavings>[0]> & { outflows?: Record<string, number> }) => {
  const { outflows = {}, ...rest } = extra;
  return summarizeSavings({
    settings: { opening: 0, startMonth: "2026-11" }, currentMonth: "2026-11", budgets: {}, currentSalary: 58000,
    outflowFor: (month) => outflows[month] ?? 0, ...rest,
  });
};

describe("monthsBetween", () => {
  it("lists months inclusively across a year end", () => expect(monthsBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]));
  it("is a single month when start equals end, and empty when start is after end", () => {
    expect(monthsBetween("2026-11", "2026-11")).toEqual(["2026-11"]);
    expect(monthsBetween("2026-12", "2026-11")).toEqual([]);
  });
});

describe("the current month", () => {
  it("savings set aside count straight away; the unspent rest is only a projection until month end", () => {
    const s = run({ budgets: { "2026-11": { savings: 10000 } }, outflows: { "2026-11": 45430 } });
    expect(s.thisMonth).toMatchObject({ setAside: 10000, outflow: 45430, leftover: 2570, completed: false });
    expect(s.total).toBe(10000);               // leftover is not savings yet
    expect(s.projectedTotal).toBe(12570);      // ...but will be, if nothing more is spent
  });
  it("salary remaining and the projected leftover are the same number", () => {
    const s = run({ budgets: { "2026-11": { savings: 10000 } }, outflows: { "2026-11": 45430 } });
    expect(s.thisMonth.leftover).toBe(58000 - 45430 - 10000);
  });
});

describe("month end: whatever salary is left joins the savings", () => {
  const budgets: Record<string, BudgetSnapshot> = { "2026-10": { savings: 5000, salary: 50000 }, "2026-11": { savings: 8000, salary: 58000 } };
  it("a completed month adds what was set aside plus the leftover, which is salary minus outflow", () => {
    const s = run({ settings: { opening: 20000, startMonth: "2026-10" }, budgets, outflows: { "2026-10": 38000, "2026-11": 41000 } });
    const october = s.months[0];
    expect(october).toMatchObject({ month: "2026-10", completed: true, setAside: 5000, leftover: 7000 });
    expect(s.totalBeforeThisMonth).toBe(20000 + 5000 + 7000);
    expect(s.total).toBe(32000 + 8000);        // plus November's set aside so far
    expect(s.projectedTotal).toBe(40000 + (58000 - 41000 - 8000));
  });
  it("uses each month's own salary, and carries the last known salary forward", () => {
    const s = run({ settings: { opening: 0, startMonth: "2026-09" }, currentMonth: "2026-11", budgets: { "2026-10": { salary: 50000 } }, currentSalary: 58000, outflows: { "2026-09": 1000, "2026-10": 1000, "2026-11": 1000 } });
    expect(s.months.map((m) => m.salary)).toEqual([50000, 50000, 58000]);
  });
  it("an overspent month draws the savings down instead of being ignored", () => {
    const s = run({ settings: { opening: 10000, startMonth: "2026-10" }, budgets: { "2026-10": { salary: 50000, savings: 0 } }, outflows: { "2026-10": 53000 } });
    expect(s.months[0].leftover).toBe(-3000);
    expect(s.totalBeforeThisMonth).toBe(7000);
  });
  it("exactly the same result whichever way the maths is added up", () => {
    const s = run({ settings: { opening: 1234.56, startMonth: "2026-08" }, budgets: { "2026-08": { salary: 40000.1, savings: 333.33 }, "2026-09": { savings: 100 } }, outflows: { "2026-08": 12345.67, "2026-09": 0.1 + 0.2, "2026-10": 999.99 } });
    const direct = 1234.56 + (40000.1 - 12345.67) + (40000.1 - 0.3) + (40000.1 - 999.99);
    expect(s.totalBeforeThisMonth).toBeCloseTo(direct, 2);
  });
});

describe("edge cases", () => {
  it("with no salary set there are no leftovers, only what was set aside", () => {
    const s = run({ currentSalary: 0, settings: { opening: 500, startMonth: "2026-10" }, budgets: { "2026-10": { savings: 1000 }, "2026-11": { savings: 200 } }, outflows: { "2026-10": 9999, "2026-11": 9999 } });
    expect(s.totalBeforeThisMonth).toBe(1500);
    expect(s.total).toBe(1700);
    expect(s.thisMonth.leftover).toBe(0);
  });
  it("a start month in the future is treated as the current month", () => {
    const s = run({ settings: { opening: 100, startMonth: "2027-05" }, budgets: { "2026-11": { savings: 50 } } });
    expect(s.months).toHaveLength(1);
    expect(s.total).toBe(150);
  });
  it("negative set-aside amounts are ignored", () => expect(run({ budgets: { "2026-11": { savings: -500 } } }).thisMonth.setAside).toBe(0));
  it("starting fresh: total is just the opening balance plus this month", () => {
    expect(run({ settings: { opening: 25000, startMonth: "2026-11" } }).total).toBe(25000);
  });
});
