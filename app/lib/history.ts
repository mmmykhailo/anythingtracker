import { parseISO, subDays } from "date-fns";
import { formatDateString } from "./dates";

export type HistoryEntry = {
  id: string;
  trackerId: string;
  date: string;
  value: number;
  comment?: string;
  createdAt: Date;
};

export type PeriodTotal = {
  /** Sum of stored values (base units, e.g. milliliters) */
  total: number;
  entriesCount: number;
};

export type PeriodTotals = {
  week: PeriodTotal;
  month: PeriodTotal;
  year: PeriodTotal;
};

/**
 * Totals for the last 7, 30 and 365 days, each including `today`
 *
 * @param today - local date as `YYYY-MM-DD`
 */
export function calculatePeriodTotals(
  history: Pick<HistoryEntry, "date" | "value">[],
  today: string
): PeriodTotals {
  const todayDate = parseISO(today);
  const periods = {
    week: formatDateString(subDays(todayDate, 6)),
    month: formatDateString(subDays(todayDate, 29)),
    year: formatDateString(subDays(todayDate, 364)),
  };

  const totals: PeriodTotals = {
    week: { total: 0, entriesCount: 0 },
    month: { total: 0, entriesCount: 0 },
    year: { total: 0, entriesCount: 0 },
  };

  for (const entry of history) {
    if (entry.date > today) continue;
    for (const key of Object.keys(periods) as (keyof PeriodTotals)[]) {
      if (entry.date >= periods[key]) {
        totals[key].total += entry.value;
        totals[key].entriesCount++;
      }
    }
  }

  return totals;
}
