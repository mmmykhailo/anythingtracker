import { describe, test, expect } from "bun:test";
import { calculatePeriodTotals } from "./history";
import { formatStoredValue } from "./number-conversions";
import { msUntilNextDay } from "./hooks/useToday";

const e = (date: string, value = 1000) => ({ date, value });

describe("calculatePeriodTotals", () => {
  test("each period includes today and the days before it", () => {
    const totals = calculatePeriodTotals(
      [
        e("2026-11-30", 1), // today
        e("2026-11-24", 10), // 7th day
        e("2026-11-23", 100), // 8th day
        e("2026-11-01", 1000), // 30th day
        e("2026-10-31", 10_000), // 31st day
        e("2025-12-01", 100_000), // 365th day
        e("2025-11-30", 1_000_000), // 366th day
      ],
      "2026-11-30"
    );

    expect(totals.week).toEqual({ total: 11, entriesCount: 2 });
    expect(totals.month).toEqual({ total: 1111, entriesCount: 4 });
    expect(totals.year).toEqual({ total: 111_111, entriesCount: 6 });
  });

  test("ignores entries dated after today", () => {
    const totals = calculatePeriodTotals(
      [e("2026-11-30"), e("2026-12-01")],
      "2026-11-30"
    );

    expect(totals.week).toEqual({ total: 1000, entriesCount: 1 });
    expect(totals.year.entriesCount).toBe(1);
  });

  test("periods move with the day", () => {
    const history = [e("2026-11-24")];

    expect(calculatePeriodTotals(history, "2026-11-30").week.entriesCount).toBe(1);
    expect(calculatePeriodTotals(history, "2026-12-01").week.entriesCount).toBe(0);
  });

  test("counts across year boundary and leap day", () => {
    const totals = calculatePeriodTotals(
      [e("2028-02-29"), e("2028-02-24"), e("2028-02-23"), e("2027-12-31")],
      "2028-03-01"
    );

    // 7 days: 2028-02-24..2028-03-01 (leap year)
    expect(totals.week.entriesCount).toBe(2);
    expect(totals.month.entriesCount).toBe(3);
    expect(totals.year.entriesCount).toBe(4);
  });

  test("counts negative correction entries", () => {
    const totals = calculatePeriodTotals(
      [e("2026-11-30", 1000), e("2026-11-30", -250)],
      "2026-11-30"
    );

    expect(totals.week).toEqual({ total: 750, entriesCount: 2 });
  });

  test("empty history", () => {
    expect(calculatePeriodTotals([], "2026-11-30")).toEqual({
      week: { total: 0, entriesCount: 0 },
      month: { total: 0, entriesCount: 0 },
      year: { total: 0, entriesCount: 0 },
    });
  });
});

describe("Period total formatting", () => {
  test("hours don't show long fractions", () => {
    // 50 minutes
    expect(formatStoredValue(50, "hours")).toBe("0.833");
    expect(formatStoredValue(90, "hours")).toBe("1.5");
  });

  test("liters, none and steps", () => {
    expect(formatStoredValue(75321, "liters")).toBe("75.321");
    expect(formatStoredValue(2_025_000, "none")).toBe("2025");
    expect(formatStoredValue(14432, "steps")).toBe("14432");
  });
});

describe("msUntilNextDay", () => {
  test("time left until local midnight", () => {
    expect(msUntilNextDay(new Date(2026, 10, 30, 23, 59, 0))).toBe(60_000);
    expect(msUntilNextDay(new Date(2026, 10, 30, 0, 0, 0))).toBe(
      24 * 60 * 60 * 1000
    );
  });

  test("crosses month and year ends", () => {
    expect(msUntilNextDay(new Date(2026, 11, 31, 23, 0, 0))).toBe(3_600_000);
    const now = new Date(2026, 11, 31, 23, 0, 0);
    expect(new Date(now.getTime() + msUntilNextDay(now))).toEqual(
      new Date(2027, 0, 1)
    );
  });
});
