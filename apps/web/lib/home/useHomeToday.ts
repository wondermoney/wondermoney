import { addDays, startOfDay, startOfToday } from "date-fns";
import { useEffect, useState } from "react";

/**
 * Home's lists and cash flow read whole local days. Keep their query dates
 * stable across remounts, and advance them at the next local midnight.
 */
export function useHomeToday() {
  const [today, setToday] = useState(startOfToday);
  useEffect(() => {
    const tomorrow = startOfDay(addDays(today, 1));
    const timer = setTimeout(
      () => setToday(startOfToday()),
      tomorrow.getTime() - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [today]);
  return today;
}
