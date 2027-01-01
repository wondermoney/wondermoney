"use client";

import { CreditCard } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import {
  type ReconnectCardAnswer,
  type ReconnectCardQuestion,
  useAnswerReconnectCardQuestion,
  useReconnectCardQuestions,
} from "@/lib/api/banking/useReconnectCardQuestions";
import {
  isReconnectCardConnectionEndedError,
  isReconnectCardUnavailableError,
} from "@/lib/api/errors";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";

/**
 * The cards a Reconnect of the person's could not match for sure to an
 * account they already have, each asking whether it is the same card as one
 * of its look-alikes (their own accounts) or a different one. A household
 * viewer, who may not change anything, sees no choice. Renders nothing while
 * loading, on error, or with nothing to answer.
 */
export default function ReconnectCardQuestions({
  className,
}: {
  className?: string;
}) {
  const t = useTranslations("reconnect-card-questions");
  const { data } = useReconnectCardQuestions();
  const { canWrite } = useHouseholdWriteAccess();
  const questions = data?.questions ?? [];
  if (questions.length === 0) return null;

  return (
    <Alert role="status" className={className}>
      <CreditCard className="size-4" aria-hidden="true" />
      <AlertTitle className="text-foreground">
        {t("title", { count: questions.length })}
      </AlertTitle>
      <AlertDescription className="text-muted-foreground flex flex-col gap-4 text-sm">
        <p>{t("description")}</p>
        <ul className="divide-border flex flex-col divide-y">
          {questions.map((question) => (
            <QuestionRow
              key={question.questionId}
              question={question}
              canWrite={canWrite}
            />
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

/** Which button is waiting: an account's key, or the other answers. */
type Pending = number | "different" | "dismiss" | null;

function QuestionRow({
  question,
  canWrite,
}: {
  question: ReconnectCardQuestion;
  canWrite: boolean;
}) {
  const t = useTranslations("reconnect-card-questions");
  const answerQuestion = useAnswerReconnectCardQuestion();
  const [pending, setPending] = useState<Pending>(null);

  const card = question.sessionAccountName?.trim() || question.institutionName;
  const hasLookAlikes = question.lookAlikes.length > 0;
  const answer = (value: ReconnectCardAnswer) => {
    setPending(value.choice === "same_card" ? value.accountKey : value.choice);
    answerQuestion.mutate(
      { questionId: question.questionId, answer: value },
      { onSettled: () => setPending(null) },
    );
  };

  return (
    <li className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
      <p className="text-foreground">
        {hasLookAlikes
          ? t("question", { card, bank: question.institutionName })
          : t("question-none-left", { card, bank: question.institutionName })}
      </p>
      {!canWrite ? null : (
        <>
          <div className="flex flex-wrap gap-2">
            {question.lookAlikes.map((lookAlike) => (
              <Button
                key={lookAlike.accountKey}
                className="min-h-11"
                loading={pending === lookAlike.accountKey}
                disabled={pending !== null}
                onClick={() =>
                  answer({
                    choice: "same_card",
                    accountKey: lookAlike.accountKey,
                  })
                }
              >
                {t("same-card", {
                  account:
                    lookAlike.accountName?.trim() || t("unnamed-account"),
                })}
              </Button>
            ))}
            <Button
              variant="secondary"
              className="min-h-11"
              loading={pending === "different"}
              disabled={pending !== null}
              onClick={() => answer({ choice: "different" })}
            >
              {hasLookAlikes ? t("different") : t("add-new")}
            </Button>
            {hasLookAlikes ? null : (
              <Button
                variant="ghost"
                className="min-h-11"
                loading={pending === "dismiss"}
                disabled={pending !== null}
                onClick={() => answer({ choice: "dismiss" })}
              >
                {t("dismiss")}
              </Button>
            )}
          </div>
          <p className="text-muted-foreground text-xs">{t("choice-hint")}</p>
        </>
      )}
      {answerQuestion.isError ? (
        <p role="alert" className="text-destructive-text text-sm">
          {isReconnectCardUnavailableError(answerQuestion.error)
            ? t("unavailable")
            : isReconnectCardConnectionEndedError(answerQuestion.error)
              ? t("connection-ended")
              : t("failed")}
        </p>
      ) : null}
    </li>
  );
}
