import { useTranslations } from "next-intl";
import { useCallback, useMemo } from "react";

import useCategories from "@/lib/api/category/useCategories";
import { getCategoryTranslationKey } from "@/lib/utils/categories";

/** The key the reports API gives spending that has no category. */
export const UNCATEGORIZED_KEY = "-1";

/**
 * Names and draws the category behind a report row, the same on every report.
 *
 * The API sends the stored name, which for a system category is its enum key,
 * so it is looked up by `categoryKey`: a category of the person's own that
 * shares a system category's name is never mistranslated.
 */
export function useReportCategories() {
  const t = useTranslations();
  const { data } = useCategories();

  const byKey = useMemo(
    () =>
      new Map(
        (data?.categories ?? []).flatMap((parent) => [
          [parent.categoryKey.toString(), parent] as const,
          // A subcategory without an icon of its own borrows its parent's.
          ...(parent.childCategory ?? []).map(
            (child) =>
              [
                child.categoryKey.toString(),
                { ...child, icon: child.icon ?? parent.icon },
              ] as const,
          ),
        ]),
      ),
    [data],
  );

  const nameOf = useCallback(
    (row: { categoryKey: string; name: string }) => {
      if (row.categoryKey === UNCATEGORIZED_KEY) return t("uncategorized");
      const category = byKey.get(row.categoryKey);
      return category?.isSystemCategory
        ? t(getCategoryTranslationKey(category.name))
        : row.name;
    },
    [byKey, t],
  );

  /** What `CategoryTile` draws; null for spending with no category. */
  const tileOf = useCallback(
    (row: { categoryKey: string; name: string; color?: string | null }) => {
      if (row.categoryKey === UNCATEGORIZED_KEY) return null;
      const category = byKey.get(row.categoryKey);
      return {
        name: category?.name ?? row.name,
        icon: category?.icon ?? "folder",
        bgColor: category?.bgColor ?? row.color,
        textColor: category?.textColor,
      };
    },
    [byKey],
  );

  return { nameOf, tileOf };
}
