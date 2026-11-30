import { Clock } from "@phosphor-icons/react";
import { useMemo } from "react";
import { HistoryDateGroup } from "./HistoryDateGroup";
import { trackerTypesLabels, type Tracker } from "~/lib/trackers";
import { calculatePeriodTotals, type HistoryEntry } from "~/lib/history";
import { formatStoredValue } from "~/lib/number-conversions";
import { useToday } from "~/lib/hooks/useToday";

type TrackerHistoryProps = {
  history: HistoryEntry[];
  tracker: Tracker;
  onDeleteEntry: (entryId: string) => Promise<void>;
  deletingEntryId: string | null;
  entryLoading: boolean;
  withoutStats?: boolean;
};

export function TrackerHistory(props: TrackerHistoryProps) {
  const {
    history,
    tracker,
    onDeleteEntry,
    deletingEntryId,
    entryLoading,
    withoutStats,
  } = props;
  const groupEntriesByDate = (entries: HistoryEntry[]) => {
    const grouped: Record<string, HistoryEntry[]> = {};

    entries.forEach((entry) => {
      if (!grouped[entry.date]) {
        grouped[entry.date] = [];
      }
      grouped[entry.date].push(entry);
    });

    // Sort dates in descending order
    const sortedDates = Object.keys(grouped).sort(
      (a, b) => new Date(b).getTime() - new Date(a).getTime()
    );

    return sortedDates.map((date) => ({
      date,
      entries: grouped[date].sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      ),
    }));
  };

  // Changes at midnight, so the periods move on while the page stays open
  const today = useToday();

  const periodTotals = useMemo(() => {
    const totals = calculatePeriodTotals(history, today);
    const format = ({ total, entriesCount }: (typeof totals)["week"]) => ({
      total: formatStoredValue(total, tracker.type),
      entriesCount,
    });
    return {
      week: format(totals.week),
      month: format(totals.month),
      year: format(totals.year),
    };
  }, [history, tracker.type, today]);

  const unit = trackerTypesLabels[tracker.type].shortest;

  return history.length === 0 ? (
    <div className="text-center py-8">
      <Clock className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
      <p className="text-muted-foreground text-sm">
        No entries yet. Start tracking to see your history here.
      </p>
    </div>
  ) : (
    <div className="space-y-4">
      {/* Period Totals */}
      {!withoutStats && (
        <div className="grid grid-cols-3 gap-3 p-4 bg-muted/40 ring-1 ring-foreground/10 rounded-none">
          <div className="text-center space-y-1">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground/70 font-medium">
              7 days
            </p>
            <p className="text-lg font-bold tabular-nums">
              {periodTotals.week.total}
              <span className="text-xs font-normal text-muted-foreground ml-0.5">
                {unit}
              </span>
            </p>
            <p className="text-[10px] text-muted-foreground/60">
              {periodTotals.week.entriesCount}{" "}
              {periodTotals.week.entriesCount === 1 ? "entry" : "entries"}
            </p>
          </div>
          <div className="text-center space-y-1 border-x border-border/30">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground/70 font-medium">
              30 days
            </p>
            <p className="text-lg font-bold tabular-nums">
              {periodTotals.month.total}
              <span className="text-xs font-normal text-muted-foreground ml-0.5">
                {unit}
              </span>
            </p>
            <p className="text-[10px] text-muted-foreground/60">
              {periodTotals.month.entriesCount}{" "}
              {periodTotals.month.entriesCount === 1 ? "entry" : "entries"}
            </p>
          </div>
          <div className="text-center space-y-1">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground/70 font-medium">
              365 days
            </p>
            <p className="text-lg font-bold tabular-nums">
              {periodTotals.year.total}
              <span className="text-xs font-normal text-muted-foreground ml-0.5">
                {unit}
              </span>
            </p>
            <p className="text-[10px] text-muted-foreground/60">
              {periodTotals.year.entriesCount}{" "}
              {periodTotals.year.entriesCount === 1 ? "entry" : "entries"}
            </p>
          </div>
        </div>
      )}

      {groupEntriesByDate(history).map(({ date, entries }) => (
        <HistoryDateGroup
          key={date}
          date={date}
          entries={entries}
          tracker={tracker}
          onDeleteEntry={onDeleteEntry}
          deletingEntryId={deletingEntryId}
          entryLoading={entryLoading}
        />
      ))}
    </div>
  );
}
