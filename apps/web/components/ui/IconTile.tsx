import type { LucideIcon } from "lucide-react";

/**
 * What kind of thing a row is, when it has no category: the same tile as
 * `CategoryTile`, in the app's own tint. Decorative: the kind is written
 * beside it.
 */
export function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span
      aria-hidden="true"
      className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg"
    >
      <Icon className="icon-action" />
    </span>
  );
}
