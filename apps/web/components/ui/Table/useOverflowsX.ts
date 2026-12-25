import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * Whether a horizontal scroller holds more than it shows, and whether there is
 * more to its right, kept current as it is scrolled or it or its content
 * resizes. Both false while not `enabled`.
 */
export function useOverflowsX(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const [state, setState] = useState({ overflows: false, moreToRight: false });

  useLayoutEffect(() => {
    const scroller = ref.current;
    if (!enabled || !scroller) return;

    const measure = () => {
      const hidden = scroller.scrollWidth - scroller.clientWidth;
      const overflows = hidden > 0;
      // A fractional width can leave the last pixel unreachable.
      const moreToRight = hidden - scroller.scrollLeft > 1;
      setState((previous) =>
        previous.overflows === overflows && previous.moreToRight === moreToRight
          ? previous
          : { overflows, moreToRight },
      );
    };

    measure();
    scroller.addEventListener("scroll", measure, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    observer?.observe(scroller);
    // Its own box stays put when a longer amount widens the table inside it.
    const table = scroller.querySelector("table");
    if (table) observer?.observe(table);

    return () => {
      scroller.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [ref, enabled]);

  return enabled ? state : { overflows: false, moreToRight: false };
}
