"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

/** The address's own name for it: `merchantKeys` belongs to a report's scope, which it narrows. */
const MERCHANT_FILTER_PARAM = "merchant";
/** The longest search the API takes. */
export const MERCHANT_FILTER_MAX_LENGTH = 200;
/** One request per pause in the typing, as in the phone app. */
const APPLY_DELAY_MS = 350;

export interface MerchantFilter {
  /** Part of a merchant's name; empty for no filter. */
  value: string;
  onChange: (value: string) => void;
}

const cleaned = (value: string) =>
  value.trim().slice(0, MERCHANT_FILTER_MAX_LENGTH).trim();

/**
 * A transaction list's merchant filter, kept in the URL (`?merchant=<part of the name>`), so a
 * filtered list survives a reload and travels in a link. The server does the search, over every
 * row and not only the loaded ones.
 */
export function useMerchantFilter(): MerchantFilter {
  const value = cleaned(useSearchParams()?.get(MERCHANT_FILTER_PARAM) ?? "");
  const onChange = useCallback((next: string) => {
    // The address changes at once, before `useSearchParams` catches up on the next render.
    const url = new URL(window.location.href);
    const search = cleaned(next);
    if (search) url.searchParams.set(MERCHANT_FILTER_PARAM, search);
    else url.searchParams.delete(MERCHANT_FILTER_PARAM);
    if (url.href !== window.location.href)
      window.history.replaceState(null, "", url);
  }, []);
  return { value, onChange };
}

/**
 * The filter's text field: what is typed shows at once and is applied after a pause. When the
 * filter changes from elsewhere (a link, the browser's Back), the field follows it.
 */
export function useMerchantFilterText(filter: MerchantFilter | undefined) {
  const value = filter?.value ?? "";
  const onChange = filter?.onChange;
  const [text, setText] = useState(value);
  // What the field last asked for, to tell its own change from someone else's.
  const [applied, setApplied] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== applied) {
      setApplied(value);
      setText(value);
    }
  }

  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const apply = useCallback(
    (next: string) => {
      setApplied(cleaned(next));
      onChange?.(next);
    },
    [onChange],
  );
  const type = useCallback(
    (next: string) => {
      setText(next);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => apply(next), APPLY_DELAY_MS);
    },
    [apply],
  );
  const clear = useCallback(() => {
    window.clearTimeout(timer.current);
    setText("");
    apply("");
  }, [apply]);

  return { text, type, clear };
}
