"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * For a view that shows several pages in turn, such as a setup's steps: when `page` changes,
 * `contentRef`'s scroll goes back to the top and focus moves to the title at `titleRef` (give it
 * `tabIndex={-1}`), so a screen reader hears the new page's name. The first page, and one shown
 * after none (`page` undefined, as while closed), is left as it opens.
 */
export function usePageStart(page: string | undefined) {
  const contentRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shownPage = useRef(page);

  // Before paint, so the new page is never seen at the old position.
  useLayoutEffect(() => {
    const previous = shownPage.current;
    shownPage.current = page;
    if (!page || !previous || page === previous) return;
    if (contentRef.current) contentRef.current.scrollTop = 0;
    titleRef.current?.focus({ preventScroll: true });
  }, [page]);

  return { contentRef, titleRef };
}
