import {
  getRuleReferencePath,
  isRuleReferenceNotFoundError,
} from "@/lib/api/errors";
import {
  type ActionType,
  isListField,
  type RuleFormState,
} from "@/lib/rules/rule-draft";

/** Something the rule names was not found, as a message under `rules.errors`. */
export interface RuleNotFound {
  key: "action-not-found" | "condition-not-found" | "rule-not-found";
  /** What to choose again, for the message. */
  field: string;
  /** The row that names it; none when the API does not say which. */
  rowId?: string;
}

/** The action a property of the API's path belongs to, and what the message calls it. */
const ACTION_FIELDS: Partial<
  Record<string, { field: string; type: ActionType }>
> = {
  categoryId: { field: "category", type: "set_category" },
  merchantId: { field: "merchant", type: "set_merchant" },
  tagIds: { field: "tags", type: "add_tags" },
};

/**
 * What to change when the API answers that something in the rule was not found,
 * or null for any other error. `form` is the one that was sent: the API names
 * a row by its position in it. A path that does not fit its row names none.
 */
export function ruleNotFound(
  error: unknown,
  form: Pick<RuleFormState, "actions" | "conditions">,
): RuleNotFound | null {
  if (!isRuleReferenceNotFoundError(error)) return null;
  const [, list, index, property = ""] =
    /^body\.(actions|conditions)\[(\d+)\]\.(\w+)$/.exec(
      getRuleReferencePath(error) ?? "",
    ) ?? [];
  if (list === "conditions") {
    const row = form.conditions[Number(index)];
    if (row && property === "values" && isListField(row.field))
      return { key: "condition-not-found", field: row.field, rowId: row.id };
  }
  if (list === "actions") {
    const row = form.actions[Number(index)];
    const named = ACTION_FIELDS[property];
    if (row && named?.type === row.type)
      return { key: "action-not-found", field: named.field, rowId: row.id };
  }
  return { key: "rule-not-found", field: "other" };
}
