import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import type { MemberFilter } from "@/lib/household/member-attribution";

import api from "../api";
import { creditCardSummariesRootKey } from "./creditCardSummariesKeys";

/** The statement counting charges today. */
export interface OpenStatementSummary {
  /** What the statement owes so far: its charges less the payments counted against it. */
  balance: number;
  charges: number;
  dueDate: string;
  payments: number;
  periodEnd: string;
  periodStart: string;
}

/** The last closed statement, while something on it is still to pay. */
export interface UnpaidStatementSummary {
  balance: number;
  dueDate: string;
  periodEnd: string;
  periodStart: string;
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
  unpaidStatement: UnpaidStatementSummary | null;
}

export interface GetCreditCardSummariesResponse {
  creditCards: CreditCardSummary[];
}


const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isStatement = (value: unknown) =>
  isObject(value) &&
  typeof value.balance === "number" &&
  typeof value.dueDate === "string" &&
  typeof value.periodEnd === "string" &&
  typeof value.periodStart === "string";

function isSummary(value: unknown): value is CreditCardSummary {
  if (!isObject(value)) return false;
  const { installments, openStatement, unpaidStatement } = value;
  return (
    typeof value.accountKey === "number" &&
    (value.accountName === null || typeof value.accountName === "string") &&
    typeof value.currency === "string" &&
    isObject(installments) &&
    typeof installments.amount === "number" &&
    typeof installments.count === "number" &&
    isStatement(openStatement) &&
    typeof (openStatement as Record<string, unknown>).charges === "number" &&
    (unpaidStatement === null ||
      (isStatement(unpaidStatement) &&
        ((unpaidStatement as Record<string, unknown>).status === "closed" ||
          (unpaidStatement as Record<string, unknown>).status === "overdue")))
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
