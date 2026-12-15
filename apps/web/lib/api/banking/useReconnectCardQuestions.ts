import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import api from "@/lib/api/api";
import { BANK_CONNECTIONS_QUERY_KEY } from "@/lib/api/banking/useBankConnections";
import {
  invalidateAccounts,
  invalidateNetWorth,
  invalidateRequisitions,
} from "@/lib/utils/queryInvalidation";

/**
 * `GET /v1/banking/reconnect-card-questions` (apps/api
 * `services/enable-banking/reconnect-card-question.service.ts`): cards a
 * Reconnect of the person's could not match for sure to an account of the
 * connection it renewed, while that connection holds look-alikes. The link
 * added nothing for them and asks: is it the same card as one of these?
 * The look-alikes are the person's own accounts.
 */
export interface ReconnectCardQuestion {
  questionId: number;
  connectionId: number;
  institutionName: string;
  /** The card as the bank named it. */
  sessionAccountName: string | null;
  currency: string | null;
  /** Empty once every look-alike was taken, moved or removed. */
  lookAlikes: { accountKey: number; accountName: string | null }[];
}

export interface ReconnectCardQuestionsResponse {
  questions: ReconnectCardQuestion[];
}

/**
 * `same_card`: the chosen account becomes this card, with its history kept.
 * `different`: the card is added as a new account.
 * `dismiss`: nothing is added (offered once no look-alike is left).
 */
export type ReconnectCardAnswer =
  | { choice: "same_card"; accountKey: number }
  | { choice: "different" }
  | { choice: "dismiss" };

export const RECONNECT_CARD_QUESTIONS_QUERY_KEY = [
  "banking",
  "reconnect-card-questions",
] as const;

export async function getReconnectCardQuestions(
  apiClient: Pick<AxiosInstance, "get"> = api,
): Promise<ReconnectCardQuestionsResponse> {
  const { data } = await apiClient.get<ReconnectCardQuestionsResponse>(
    "/v1/banking/reconnect-card-questions",
  );
  return data;
}

export async function answerReconnectCardQuestion(
  input: { questionId: number; answer: ReconnectCardAnswer },
  apiClient: Pick<AxiosInstance, "post"> = api,
): Promise<{
  accountKey: number | null;
  choice: ReconnectCardAnswer["choice"];
}> {
  const { data } = await apiClient.post<{
    accountKey: number | null;
    choice: ReconnectCardAnswer["choice"];
  }>(`/v1/banking/reconnect-card-questions/${input.questionId}`, input.answer);
  return data;
}

export function useReconnectCardQuestions(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: RECONNECT_CARD_QUESTIONS_QUERY_KEY,
    queryFn: () => getReconnectCardQuestions(),
    enabled: options?.enabled ?? true,
  });
}

/**
 * Carries out the answer. Either way an account changes (one moves onto the
 * new connection, or a new one is added), and an old connection left with
 * nothing is removed.
 */
export function useAnswerReconnectCardQuestion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { questionId: number; answer: ReconnectCardAnswer }) =>
      answerReconnectCardQuestion(input),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: RECONNECT_CARD_QUESTIONS_QUERY_KEY,
        }),
        queryClient.invalidateQueries({ queryKey: BANK_CONNECTIONS_QUERY_KEY }),
        invalidateRequisitions(queryClient),
        invalidateAccounts(queryClient),
        invalidateNetWorth(queryClient),
      ]);
    },
  });
}
