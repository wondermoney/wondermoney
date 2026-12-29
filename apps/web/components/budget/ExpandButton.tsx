import { ChevronDown, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";

import type { Category } from "@/lib/api/category/useCategories";
import { getCategoryLabel } from "@/lib/utils/categories";

import { Button } from "../ui/button";

interface ExpandButtonProps
  extends Pick<ComponentProps<typeof Button>, "onClick" | "size"> {
  /** The category it opens and closes; left out, it is the header's button for all of them. */
  category?: Pick<Category, "isSystemCategory" | "name">;
  expanded: boolean;
}

/** Opens and closes a category's rows in the budget tables. */
export function ExpandButton({
  category,
  expanded,
  ...button
}: ExpandButtonProps) {
  const t = useTranslations();
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const label = category
    ? t(expanded ? "collapse-category" : "expand-category", {
        name: getCategoryLabel(t, category),
      })
    : t(expanded ? "collapse-all-categories" : "expand-all-categories");
  return (
    <Button
      variant="ghost"
      aria-expanded={expanded}
      aria-label={label}
      {...button}
    >
      <Chevron className="size-4" aria-hidden />
    </Button>
  );
}
