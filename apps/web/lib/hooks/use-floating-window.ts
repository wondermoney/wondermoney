"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

/**
 * Document Picture-in-Picture: a small window of this page's own that stays on top of every other
 * window, Enable Banking's tab included. Chromium only (desktop Chrome and Edge, 116+); not in
 * TypeScript's DOM types yet.
 */
interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

function documentPictureInPicture(): DocumentPictureInPicture | null {
  if (typeof window === "undefined") return null;
  return (
    (window as Window & { documentPictureInPicture?: DocumentPictureInPicture })
      .documentPictureInPicture ?? null
  );
}

const noSubscription = () => () => {};

/**
 * The floating window's document gets this page's styles and theme, so what React renders into it
 * looks as it does here. A stylesheet whose rules can't be read (another origin) is linked instead.
 */
function mirrorDocument(source: Document, target: Document) {
  for (const sheet of Array.from(source.styleSheets)) {
    try {
      const style = target.createElement("style");
      style.textContent = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join("\n");
      target.head.appendChild(style);
    } catch {
      if (!sheet.href) continue;
      const link = target.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      target.head.appendChild(link);
    }
  }
  target.documentElement.className = source.documentElement.className;
  target.documentElement.lang = source.documentElement.lang;
  target.documentElement.style.colorScheme =
    source.documentElement.style.colorScheme;
  target.body.className = source.body.className;
  target.title = source.title;
}

/**
 * A floating window to render part of the page into (with `createPortal` into its `document.body`),
 * where the browser has Document Picture-in-Picture. `supported` is false everywhere else, and
 * on the server. Opening needs a click: the browser refuses it otherwise. The window closes with the
 * component, and `window` goes back to null when the person closes it.
 */
export function useFloatingWindow() {
  const supported = useSyncExternalStore(
    noSubscription,
    () => documentPictureInPicture() !== null,
    () => false,
  );
  const [floating, setFloating] = useState<Window | null>(null);

  useEffect(() => {
    if (!floating) return;
    const onClosed = () => setFloating(null);
    floating.addEventListener("pagehide", onClosed);
    return () => {
      floating.removeEventListener("pagehide", onClosed);
      floating.close();
    };
  }, [floating]);

  const open = useCallback(
    async (size: { width: number; height: number }): Promise<boolean> => {
      const api = documentPictureInPicture();
      if (!api) return false;
      try {
        const opened = await api.requestWindow(size);
        mirrorDocument(document, opened.document);
        setFloating(opened);
        return true;
      } catch {
        // Refused (no click to answer, or another one is open): the steps stay where they were.
        return false;
      }
    },
    [],
  );

  const close = useCallback(() => setFloating(null), []);

  return { supported, window: floating, open, close };
}
