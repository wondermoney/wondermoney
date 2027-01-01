import { API_ERROR_CODE, getApiErrorCode, getApiErrorDetails } from "@/lib/api/errors";

export type AddedEntryAnswer = "delete" | "keep" | "update";

/** What a PATCH of the payment carries to answer the question. */
export interface AddedEntryReply {
  pairedEntry: AddedEntryAnswer;
  /** With `update` in another currency, what arrived. */
  pairedEntryAmount?: number;
  pairedEntryQuestion: string;
}

type Money = { amount: number; currency: string };

/**
 * The payment of a transfer gets an amount that the entry added with it can't take over by itself: why,
 * and what the person may answer. Nothing was saved.
 */
export interface AddedEntryQuestion {
  answers: AddedEntryAnswer[];
  entry: Money;
  payment: Money;
  /** Names the question; the server asks again when something about it has changed. */
  question: string;
  reason: string;
  /** For another currency, what arrived at the day's rate; null without a rate. */
  suggested: number | null;
}

/** Whether the server asks what becomes of the entry added with a transfer: `null` on undo, which has only keep or delete. */
export function addedEntryQuestion(
  error: unknown,
): AddedEntryQuestion | null | undefined {
  if (getApiErrorCode(error) !== API_ERROR_CODE.TRANSFER_DECISION_REQUIRED)
    return undefined;
  // Every detail is a text.
  const details = getApiErrorDetails(error);
  if (typeof details?.question !== "string" || !details.question) return null;
  const all: AddedEntryAnswer[] = ["update", "keep", "delete"];
  const offered = typeof details.answers === "string" ? details.answers.split(",") : [];
  const money = (side: "entry" | "payment"): Money => ({
    amount: Math.abs(Number(details[`${side}Amount`])),
    currency: String(details[`${side}Currency`] ?? ""),
  });
  return {
    answers: all.filter((answer) => offered.includes(answer)),
    entry: money("entry"),
    payment: money("payment"),
    question: details.question,
    reason: typeof details.reason === "string" ? details.reason : "",
    suggested: details.suggestedAmount ? Number(details.suggestedAmount) : null,
  };
}

const STAYS = {
  account_closed: "closed",
  account_connected: "connected",
  linked: "linked",
  read_only: "readOnly",
} as const;

/** The question's words, under `transferEdit.changed`. */
export function addedEntryTexts({ answers, reason }: AddedEntryQuestion) {
  if (reason === "transfer_ends" && answers.includes("delete"))
    return { title: "pairTitle", description: "changed.ends" } as const;
  if (reason === "transfer_ends")
    return { title: "changed.staysTitle", description: "changed.endsKept" } as const;
  if (answers.includes("update"))
    return {
      title: "changed.updateTitle",
      description: reason === "currency" ? "changed.received" : "changed.differs",
    } as const;
  // A reason this version doesn't know is left unsaid.
  const stays = reason in STAYS ? STAYS[reason as keyof typeof STAYS] : "stays";
  return { title: "changed.staysTitle", description: `changed.${stays}` } as const;
}
