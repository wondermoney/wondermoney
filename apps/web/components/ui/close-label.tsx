"use client";

import { useTranslations } from "next-intl";

/** What a screen reader says for the X in the corner of a dialog or a sheet. */
export function CloseLabel() {
  const t = useTranslations();
  return <span className="sr-only">{t("close")}</span>;
}
