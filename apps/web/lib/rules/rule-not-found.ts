import {
  getRuleReferencePath,
  isRuleReferenceNotFoundError,
} from "@/lib/api/errors";
import type { RuleFormState } from "@/lib/rules/rule-draft";

/** Something the rule names was not found, as a message under `rules.errors`. */
export interface RuleNotFound {
  key: "action-not-found" | "condition-not-found" | "rule-not-found";
  /** What to choose again, for the message. */
  field: string;
  /** The row that names it; none when the API does not say which. */
  rowId?: string;
}

const ACTION_FIELDS: Partial<Record<string, string>> = {
  add_tags: "tags",
  set_category: "category",
  set_merchant: "merchant",
};

/**
 * What to change when the API answers that something in the rule was not found,
 * or null for any other error. `form` is the one that was sent: the API names
 * a row by its position in it.
 */
export function ruleNotFound(
  error: unknown,
  form: Pick<RuleFormState, "actions" | "conditions">,
): RuleNotFound | null {
  if (!isRuleReferenceNotFoundError(error)) return null;
  const [, list, index] =
    /^body\.(actions|conditions)\[(\d+)\]/.exec(
      getRuleReferencePath(error) ?? "",
    ) ?? [];
  if (list === "conditions") {
    const row = form.conditions[Number(index)];
    if (row)
      return { key: "condition-not-found", field: row.field, rowId: row.id };
  }
  if (list === "actions") {
    const row = form.actions[Number(index)];
    if (row)
      return {
        key: "action-not-found",
        field: ACTION_FIELDS[row.type] ?? "other",
        rowId: row.id,
      };
  }
  return { key: "rule-not-found", field: "other" };
}
