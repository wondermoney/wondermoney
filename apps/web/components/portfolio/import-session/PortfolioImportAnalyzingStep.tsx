"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

interface PortfolioImportAnalyzingStepProps {
  uploading: boolean;
  onCancel: () => void;
}

export function PortfolioImportAnalyzingStep({
  uploading,
  onCancel,
}: PortfolioImportAnalyzingStepProps) {
  const t = useTranslations();

  return (
    <section
      aria-live="polite"
      role="status"
      className="flex flex-col gap-3 rounded-lg border px-4 py-4"
    >
      <div className="flex flex-col gap-3">
        <div className="min-w-0 space-y-1">
          <h3
            data-portfolio-import-step-heading="true"
            className="text-foreground text-base font-semibold tracking-tight"
          >
            {t(uploading ? "portfolio-import-uploading" : "portfolio-import-analyzing-title")}
          </h3>
          <p className="text-muted-foreground max-w-2xl text-sm leading-6">
            {t(uploading ? "portfolio-import-before-review" : "portfolio-import-analyzing-description")}
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <Skeleton className="h-2.5 w-full" />
          <Skeleton className="h-2.5 w-11/12" />
          <Skeleton className="h-2.5 w-4/5" />
        </div>
      </div>
      <Button type="button" variant="ghost" onClick={onCancel}>{t("cancel")}</Button>
    </section>
  );
}
