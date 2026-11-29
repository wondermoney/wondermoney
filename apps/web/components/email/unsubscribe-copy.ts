import { useFormatter, useTranslations } from "next-intl";

import type { EmailOptOutScope } from "@/lib/api/email-opt-out/types";

type Phase = "confirm" | "done";

/**
 * The unsubscribe page's title and sentence for what a link turns off, in the page's language:
 * the kinds it names ("budget alerts", or "budget alerts and weekly insights" for an old link),
 * every optional email, or, when the API named no kind this app knows, "these emails".
 */
export function useUnsubscribeCopy(scope: EmailOptOutScope) {
  const t = useTranslations("unsubscribe");
  const format = useFormatter();

  if (scope.scope === "all") {
    return {
      body: (phase: Phase) => t(`${phase}.bodyAll`),
      title: t("confirm.titleAll"),
    };
  }
  if (scope.categories.length === 0) {
    return {
      body: (phase: Phase) => t(`${phase}.bodyGeneric`),
      title: t("confirm.titleGeneric"),
    };
  }
  const kinds = format.list(
    scope.categories.map((category) => t(`kinds.${category}`)),
    { type: "conjunction" },
  );
  return {
    body: (phase: Phase) => t(`${phase}.body`, { kinds }),
    title: t("confirm.title", { kinds }),
  };
}
