"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import CategorySelect from "@/components/CategorySelect";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { Category } from "@/lib/api/category/useCategories";
import { findCategory, getCategoryLabel } from "@/lib/utils/categories";

export function ReviewCategoryPicker({
  categories,
  description,
  loading,
  onApply,
}: {
  categories: Category[];
  description: string;
  loading: boolean;
  onApply: (value: string) => void;
}) {
  const t = useTranslations();
  const [draft, setDraft] = useState<string>();
  const picker = useRef<HTMLDivElement>(null);
  const category = findCategory(categories, draft);
  return (
    // The portalled category options would also open the ledger row inspector.
    <div ref={picker} onClick={(event) => event.stopPropagation()}>
      <CategorySelect
        key={draft}
        categories={categories}
        onChange={setDraft}
        loading={loading}
        triggerProps={{
          size: "default",
          "aria-label": t("transactionsPage.insight.edit", { description }),
        }}
      />
      <AlertDialog
        open={!!category}
        onOpenChange={(open) => {
          if (!open) setDraft(undefined);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            picker.current
              ?.querySelector<HTMLButtonElement>('[role="combobox"]')
              ?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t("edit-category")}</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {category &&
                t("transactionsPage.insight.confirm", {
                  description,
                  category: getCategoryLabel(t, category),
                })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={!draft || loading}
              onClick={() => {
                if (draft) onApply(draft);
              }}
            >
              {t("save")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
