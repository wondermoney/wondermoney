"use client";

import type { AnswerReport } from "@wondermoney/shared/first-answer";
import { type RefObject, useEffect, useState } from "react";

import useUserPreferences from "@/lib/api/user-preferences/useUserPreferences";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";

import { FirstAnswer } from "./FirstAnswer";

/** Reports renders several charts below the fold. Loading one is not a view. */
export function ReportAnswer({
  report,
  list,
}: {
  report: AnswerReport;
  list: RefObject<HTMLElement | null>;
}) {
  const { data } = useUserPreferences();
  const { hidden } = usePrivacyMode();
  const eligible = !hidden && !!data?.previewFeatures;
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (
      !eligible ||
      !list.current ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(!!entry?.isIntersecting),
    );
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [eligible, list]);
  return eligible && visible ? <FirstAnswer report={report} /> : null;
}
