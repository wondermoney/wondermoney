import { CircleQuestionMark } from "lucide-react";
import type { CSSProperties } from "react";

import CategoryIcon from "@/components/ui/CategoryIcon";
import { cn } from "@/lib/utils";
import { resolveCategoryColor } from "@/lib/utils/categoryColor";

/**
 * A category's icon on its own colour: the one way a category is drawn beside
 * its name, on every list and table. A row with no category keeps the space
 * with a dashed tile, so it reads as something still to fill in.
 *
 * Decorative: the category's name is always written beside it.
 */
export function CategoryTile({
  category,
  size = "default",
  index = 0,
  className,
}: {
  category?: {
    name: string;
    icon?: string | null;
    bgColor?: string | null;
    textColor?: string | null;
  } | null;
  /** `sm` sits inside a line of text or a chip. */
  size?: "default" | "sm";
  /** The row's place in its list, for a category with no colour of its own. */
  index?: number;
  className?: string;
}) {
  const box = cn(
    "flex shrink-0 items-center justify-center",
    size === "sm" ? "size-6 rounded-md" : "size-9 rounded-lg",
    className,
  );
  const glyph = size === "sm" ? "14px" : "18px";

  if (!category) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          box,
          "border-input text-muted-foreground border border-dashed",
        )}
      >
        <CircleQuestionMark width={glyph} height={glyph} strokeWidth={2} />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn(box, "category-tile")}
      style={
        {
          "--category": resolveCategoryColor(category.bgColor, index),
          "--category-ink": category.textColor || "var(--foreground)",
        } as CSSProperties
      }
    >
      <CategoryIcon
        icon={category.icon ?? undefined}
        category={!category.icon ? category.name : undefined}
        width={glyph}
        height={glyph}
        className="text-current"
      />
    </span>
  );
}
