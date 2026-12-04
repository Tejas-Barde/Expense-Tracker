import { describe, expect, it } from "vitest";
import { fundedMonth, periodDate, periodKey } from "./period";

const at = (text: string) => new Date(text);
const credits = [{ month: "2026-12", amount: 50000, timestamp: at("2026-11-30T10:00:00").toISOString() }];

describe("salary periods", () => {
  it("late-month salary pays for the next month, early-month salary for the same one", () => {
    expect(fundedMonth(at("2026-11-30T10:00:00"))).toBe("2026-12");
    expect(fundedMonth(at("2026-12-31T10:00:00"))).toBe("2027-01");
    expect(fundedMonth(at("2026-12-01T10:00:00"))).toBe("2026-12");
  });
  it("next month starts at the moment of the credit", () => {
    expect(periodKey(at("2026-11-30T09:59:00"), credits)).toBe("2026-11");
    expect(periodKey(at("2026-11-30T10:00:00"), credits)).toBe("2026-12");
    expect(periodKey(at("2026-12-01T00:00:00"), credits)).toBe("2026-12");
    expect(periodKey(at("2026-11-30T23:00:00"))).toBe("2026-11");
  });
  it("places an early payment on the 1st of the new month", () => {
    expect(periodDate(at("2026-11-30T18:00:00"), credits).getDate()).toBe(1);
    expect(periodDate(at("2026-11-29T18:00:00"), credits).getDate()).toBe(29);
  });
});
