"use client";

import { Download, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { useStatementImportAvailable } from "@/components/account/StatementImportFlow";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The two ways to put transactions into an account by hand, side by side in an empty
 * transactions section: add one, or import a statement. Adding is the section's one primary
 * action; the import follows in outline, and only when the server takes statement files
 * (`useStatementImportAvailable`), as everywhere else the import is offered.
 */
export function FirstTransactionsActions({
  onAdd,
  onImport,
  addLabel,
  className,
}: {
  onAdd?: () => void;
  onImport: () => void;
  /** The add button's own wording, where the section words it differently. */
  addLabel?: string;
  className?: string;
}) {
  const t = useTranslations();
  const importAvailable = useStatementImportAvailable();

  if (!onAdd && !importAvailable) return null;

  return (
    <div className={cn("flex flex-wrap justify-center gap-2", className)}>
      {onAdd ? (
        <Button className="max-sm:min-h-11" onClick={onAdd}>
          <Plus className="size-4" aria-hidden />
          {addLabel ?? t("add-transaction")}
        </Button>
      ) : null}
      {importAvailable ? (
        <Button variant="outline" className="max-sm:min-h-11" onClick={onImport}>
          <Download className="size-4" aria-hidden />
          {t("import-statement-action")}
        </Button>
      ) : null}
    </div>
  );
}
