"use client";

import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { Text } from "@/components/ui/Typography";
import type { EmailOptOutScope } from "@/lib/api/email-opt-out/types";
import useConfirmEmailOptOut, {
  isRefusedEmailOptOutLink,
} from "@/lib/api/email-opt-out/useConfirmEmailOptOut";

import { useUnsubscribeCopy } from "./unsubscribe-copy";
import {
  unsubscribeLinkClassName,
  UnsubscribeLinkProblem,
} from "./UnsubscribeLinkProblem";

export interface UnsubscribeConfirmProps {
  token: string;
  scope: EmailOptOutScope;
}

/**
 * The unsubscribe page for a valid link: names what it turns off and changes nothing until the
 * button is pressed, since mail scanners open links. The press sends the one-click POST; the page
 * then says what stopped, or that nothing changed.
 */
export function UnsubscribeConfirm({ token, scope }: UnsubscribeConfirmProps) {
  const t = useTranslations("unsubscribe");
  const copy = useUnsubscribeCopy(scope);
  const confirm = useConfirmEmailOptOut();

  const settingsHint = (
    <Text variant="mutedText" className="text-sm leading-6">
      {t.rich("settingsHint", {
        link: (chunks) => (
          <Link
            href="/settings?tab=notifications"
            className={unsubscribeLinkClassName}
          >
            {chunks}
          </Link>
        ),
      })}
    </Text>
  );

  // The link expired (or was otherwise refused) between opening the page and pressing.
  if (confirm.isError && isRefusedEmailOptOutLink(confirm.error)) {
    return <UnsubscribeLinkProblem problem="invalid" />;
  }

  if (confirm.isSuccess) {
    return (
      <div className="mt-8 flex flex-col gap-6" role="status">
        <div className="flex flex-col gap-2">
          <h1 className="text-foreground text-2xl leading-9 font-bold tracking-tight">
            {t("done.title")}
          </h1>
          <Text className="text-foreground text-sm leading-6">
            {copy.body("done")}
          </Text>
        </div>
        {settingsHint}
      </div>
    );
  }

  return (
    <div className="mt-8 flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-foreground text-2xl leading-9 font-bold tracking-tight">
          {copy.title}
        </h1>
        <Text variant="mutedText" className="text-sm leading-6">
          {copy.body("confirm")}
        </Text>
      </div>

      {confirm.isError && (
        <Alert variant="destructive">
          <AlertTitle>{t("error.title")}</AlertTitle>
          <AlertDescription>{t("error.body")}</AlertDescription>
        </Alert>
      )}

      <Button
        className="w-full font-semibold"
        loading={confirm.isPending}
        disabled={confirm.isPending}
        onClick={() => confirm.mutate(token)}
      >
        {t("confirm.button")}
      </Button>

      {settingsHint}
    </div>
  );
}
