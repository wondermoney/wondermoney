import { useTranslations } from "next-intl";

import { Link } from "@/components/ui/Link";
import { Text } from "@/components/ui/Typography";

export const unsubscribeLinkClassName =
  "text-primary font-semibold underline underline-offset-2 hover:decoration-2";

/**
 * The unsubscribe page for a link it cannot act on: `invalid` (expired, altered or incomplete),
 * which points to the notification settings instead, or `unavailable` (the API did not answer),
 * which offers to try again. Neither has changed anything.
 */
export function UnsubscribeLinkProblem({
  problem,
  token,
}: {
  problem: "invalid" | "unavailable";
  token?: string;
}) {
  const t = useTranslations("unsubscribe");

  return (
    <div className="mt-8 flex flex-col gap-2">
      <h1 className="text-foreground text-2xl leading-9 font-bold tracking-tight">
        {t(`${problem}.title`)}
      </h1>
      <Text variant="mutedText" className="text-sm leading-6">
        {t(`${problem}.body`)}
      </Text>
      {problem === "unavailable" && token ? (
        <Link
          href={{ pathname: "/unsubscribe", query: { token } }}
          className={`${unsubscribeLinkClassName} mt-4 text-sm`}
        >
          {t("unavailable.retry")}
        </Link>
      ) : (
        <Link
          href="/settings?tab=notifications"
          className={`${unsubscribeLinkClassName} mt-4 text-sm`}
        >
          {t("invalid.settingsLink")}
        </Link>
      )}
    </div>
  );
}
