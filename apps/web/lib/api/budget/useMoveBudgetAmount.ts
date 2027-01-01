import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BudgetMoveRequest } from "@wondermoney/shared/budget-recurrence";
import { useRef } from "react";

import { useRouter } from "@/i18n/navigation";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";

import api from "../api";
import { isAnswerLost } from "../errors";
import {
  getBudgetTemplateByYearAndMonth,
  type TemplateBudget,
} from "./useBudgetTemplateByYearAndMonth";

type Month = Pick<TemplateBudget, "budgetKey" | "month" | "year">;

export interface BudgetMove {
  request: BudgetMoveRequest;
  /** The two plans once the move is saved (`previewBudgetMove`). */
  sourcePlan: number;
  targetPlan: number;
}

/** `stale`: the figures are neither the ones before the move nor the ones after it. */
export type BudgetMoveOutcome = "moved" | "notMoved" | "stale";

export function moveBudgetAmount(
  { budgetKey, month, year }: Month,
  body: BudgetMoveRequest,
) {
  return api.post(`/v1/budget/${budgetKey}/${year}/${month}/move`, body);
}

/** Reads the month again to tell whether a move whose answer was lost had been saved. */
async function readMoveOutcome(
  month: Month,
  { request, sourcePlan, targetPlan }: BudgetMove,
): Promise<BudgetMoveOutcome> {
  const { budget } = await getBudgetTemplateByYearAndMonth(month);
  const planned = (categoryKey: number) =>
    budget.categories.find(
      (line) =>
        line.child_category_name !== null && line.category_key === categoryKey,
    )?.category_budgeted_amount;
  const source = planned(request.source.categoryKey);
  const target = planned(request.target.categoryKey);
  if (source === sourcePlan && target === targetPlan) return "moved";
  return source === request.source.planned && target === request.target.planned
    ? "notMoved"
    : "stale";
}

const isSameMove = (a: BudgetMoveRequest, b: BudgetMoveRequest) =>
  a.amount === b.amount &&
  a.source.categoryKey === b.source.categoryKey &&
  a.target.categoryKey === b.target.categoryKey;

/**
 * Moves money between two plans, once. The API refuses a repeat only while it names the old plans,
 * and the page reads the new ones after every move. So when an answer is lost, the month is read
 * to find out what happened, and read again before the next move from the same form: the lost one
 * can still arrive in between. It rejects when that read fails too, and then sends nothing more.
 */
export function useMoveBudgetAmount(month: Month) {
  const client = useQueryClient();
  const router = useRouter();
  const unanswered = useRef<BudgetMove | null>(null);

  return useMutation({
    mutationFn: async (move: BudgetMove): Promise<BudgetMoveOutcome> => {
      const earlier = unanswered.current;
      if (earlier) {
        const outcome = await readMoveOutcome(month, earlier);
        if (outcome !== "notMoved") {
          unanswered.current = null;
          // Changed since: the earlier move is not the one asked for now.
          return isSameMove(earlier.request, move.request) ? outcome : "stale";
        }
      }
      try {
        await moveBudgetAmount(month, move.request);
      } catch (error) {
        if (!isAnswerLost(error)) throw error;
        unanswered.current = move;
        const outcome = await readMoveOutcome(month, move);
        if (outcome !== "notMoved") unanswered.current = null;
        return outcome;
      }
      unanswered.current = null;
      return "moved";
    },
    retry: false,
    // A conflict needs the same fresh month as a successful move. The answer never waits for
    // it: with the server down the refresh keeps retrying.
    onSettled: () => {
      void invalidateBudgets(client, { refresh: () => router.refresh() });
    },
  });
}
