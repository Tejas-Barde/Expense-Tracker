import { describe, expect, it } from "vitest";
import { categoriesByUse, frequentEntries, lastAmountByNote, splitAmountAndNote } from "./quickEntry";
import { toCsv } from "./csv";
import type { Expense } from "../types";

const tx = (id: string, note: string, amount: number, categoryId = "c1"): Expense => ({ $id: id, userId: "u", amount, categoryId, note, timestamp: "2026-12-01T10:00:00.000Z" });

describe("splitAmountAndNote", () => {
  it("splits an amount from the note after it", () => {
    expect(splitAmountAndNote("67 petrol")).toEqual({ amount: "67", note: "petrol" });
    expect(splitAmountAndNote("250+120 lunch with team")).toEqual({ amount: "250+120", note: "lunch with team" });
    expect(splitAmountAndNote("1,200 rent")).toEqual({ amount: "1,200", note: "rent" });
  });
  it("leaves plain amounts and sums alone", () => {
    expect(splitAmountAndNote("67")).toBeNull();
    expect(splitAmountAndNote("250+120")).toBeNull();
    expect(splitAmountAndNote("3 x 80")).toBeNull();
    expect(splitAmountAndNote("3 × 80")).toBeNull();
    expect(splitAmountAndNote("petrol 67")).toBeNull();
    expect(splitAmountAndNote("5 5")).toBeNull();
  });
});

describe("frequentEntries", () => {
  const list = [tx("1", "Petrol", 300), tx("2", "chai", 20), tx("3", "petrol", 250), tx("4", "Petrol", 200), tx("5", "chai", 15), tx("6", "gift", 500)];
  it("ranks repeated notes by use and takes the latest amount; one-offs are left out", () => {
    const picks = frequentEntries(list, () => false);
    expect(picks.map((p) => p.note)).toEqual(["Petrol", "chai"]);
    expect(picks[0]).toMatchObject({ amount: 300, count: 3 });
  });
  it("skips rows the caller does not want as templates", () => {
    expect(frequentEntries(list, (e) => e.note.toLowerCase() === "petrol").map((p) => p.note)).toEqual(["chai"]);
  });
  it("remembers the last amount per note", () => expect(lastAmountByNote(list, () => false).get("petrol")).toBe(300));
});

describe("categoriesByUse", () => {
  it("puts the most used first", () => {
    const cats = [{ $id: "a" }, { $id: "b" }, { $id: "c" }];
    expect(categoriesByUse(cats, [tx("1", "x", 1, "b"), tx("2", "x", 1, "b"), tx("3", "x", 1, "c")]).map((c) => c.$id)).toEqual(["b", "c", "a"]);
  });
});

describe("toCsv", () => {
  it("quotes commas and quotes, and defuses spreadsheet formulas", () => {
    const csv = toCsv([{ date: "2026-12-01", time: "10:00", category: "Food", note: 'say "hi", ok', amount: 50, yourShare: 25 }, { date: "2026-12-01", time: "11:00", category: "Other", note: "=SUM(A1)", amount: 5, yourShare: 5 }]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("Date,Time,Category,Note,Amount,Your share");
    expect(lines[1]).toBe('2026-12-01,10:00,Food,"say ""hi"", ok",50,25');
    expect(lines[2]).toContain("'=SUM(A1)");
  });
});
