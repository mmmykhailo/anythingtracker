import { useEffect, useState } from "react";
import { formatDateString } from "../dates";

/** Milliseconds from `now` until the next local midnight */
export function msUntilNextDay(now: Date): number {
  const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return nextDay.getTime() - now.getTime();
}

/**
 * Today's local date as `YYYY-MM-DD`, updated when the day changes
 * while the page stays open.
 */
export function useToday(): string {
  const [today, setToday] = useState(() => formatDateString(new Date()));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const refresh = () => {
      // Same string doesn't re-render
      setToday(formatDateString(new Date()));
      clearTimeout(timer);
      // Small margin so the timer doesn't fire right before midnight
      timer = setTimeout(refresh, msUntilNextDay(new Date()) + 50);
    };

    // Timers don't run while the app is in background (e.g. PWA on a phone),
    // so check again when it comes back
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };

    refresh();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", refresh);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return today;
}
