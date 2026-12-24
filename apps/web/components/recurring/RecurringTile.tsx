import { ReceiptText, Repeat } from "lucide-react";

import { CategoryTile } from "@/components/ui/CategoryTile";
import { IconTile } from "@/components/ui/IconTile";
import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";

/** The payment's category, or what kind of payment it is when it has none. */
export function RecurringTile({
  item,
}: {
  item: Pick<RecurringItem, "category" | "type">;
}) {
  return item.category ? (
    <CategoryTile category={item.category} />
  ) : (
    <IconTile icon={item.type === "bill" ? ReceiptText : Repeat} />
  );
}
