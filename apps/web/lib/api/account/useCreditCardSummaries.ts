import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import type { MemberFilter } from "@/lib/household/member-attribution";

import api from "../api";
import { creditCardSummariesRootKey } from "./creditCardSummariesKeys";

/** The statement counting charges today. */
export interface OpenStatementSummary {
  /** What the statement owes so far: its charges less the payments allocated to it, oldest first. */
  balance: number;
  charges: number;
  dueDate: string;
  /** Payments and refunds dated in the statement's period. */
  payments: number;
  periodEnd: string;
  periodStart: string;
}

/** What the card's closed statements still owe, while anything is. */
export interface UnpaidSummary {
  /** Every closed statement's balance still to pay, summed. */
  balance: number;
  /** The earliest due date among them. */
  dueDate: string;
  statementCount: number;
  /** `overdue` once `dueDate` has passed. */
  status: "closed" | "overdue";
}

/** One card on Home (`GET /v1/account/credit-cards`). */
export interface CreditCardSummary {
  accountKey: number;
  accountName: string | null;
  currency: string;
  /** The installments scheduled in the open statement, paid or not. */
  installments: { amount: number; count: number };
  openStatement: OpenStatementSummary;
  unpaid: UnpaidSummary | null;
}

export interface GetCreditCardSummariesResponse {
  creditCards: CreditCardSummary[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isOpenStatement = (value: unknown) =>
  isObject(value) &&
  typeof value.balance === "number" &&
  typeof value.charges === "number" &&
  typeof value.payments === "number" &&
  typeof value.dueDate === "string" &&
  typeof value.periodEnd === "string" &&
  typeof value.periodStart === "string";

const isUnpaid = (value: unknown) =>
  isObject(value) &&
  typeof value.balance === "number" &&
  typeof value.dueDate === "string" &&
  typeof value.statementCount === "number" &&
  (value.status === "closed" || value.status === "overdue");

function isSummary(value: unknown): value is CreditCardSummary {
  if (!isObject(value)) return false;
  const { installments, openStatement, unpaid } = value;
  return (
    typeof value.accountKey === "number" &&
    (value.accountName === null || typeof value.accountName === "string") &&
    typeof value.currency === "string" &&
    isObject(installments) &&
    typeof installments.amount === "number" &&
    typeof installments.count === "number" &&
    isOpenStatement(openStatement) &&
    (unpaid === null || isUnpaid(unpaid))
  );
}

/**
 * @param member - The cards one member (or Shared) holds a part of, as net worth counts them;
 *   null for every card the viewer sees.
 */
export async function getCreditCardSummaries(
  apiClient: AxiosInstance = api,
  member: MemberFilter = null,
): Promise<GetCreditCardSummariesResponse> {
  const { data } = await apiClient.get<unknown>(
    "/v1/account/credit-cards",
    member === null ? undefined : { params: { member: String(member) } },
  );
  const creditCards = isObject(data) ? data.creditCards : undefined;
  if (!Array.isArray(creditCards) || !creditCards.every(isSummary)) {
    throw new Error("Invalid credit cards response");
  }
  return { creditCards };
}

/** Every visible card with its open statement, for Home's Credit cards section. */
export default function useCreditCardSummaries(
  member: MemberFilter = null,
  options?: Omit<
    UseQueryOptions<GetCreditCardSummariesResponse, Error>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: [...creditCardSummariesRootKey, member],
    queryFn: () => getCreditCardSummaries(undefined, member),
    ...options,
  });
}
