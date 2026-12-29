"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import useAccounts from "@/lib/api/account/useAccounts";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";
import {
  type ExampleVisitSource,
  startExampleVisit,
} from "@/lib/example/example-visit";
import { cn } from "@/lib/utils";

/**
 * "Look around with example data": the quiet way on for someone not ready to add an account,
 * below the real ways in. Nothing on a server without a demo household, and nothing once the
 * household has an account. Pressing it is the only thing that opens the example.
 */
export function ExampleDataOption({
  source,
  className,
}: {
  source: ExampleVisitSource;
  className?: string;
}) {
  const t = useTranslations("exampleData");
  const router = useRouter();
  const available = useConfirmedFeature(
    (features) => features.exampleData === true,
  );
  const { data, isSuccess } = useAccounts();
  if (!available || !isSuccess || (data?.accounts?.length ?? 0) > 0)
    return null;

  return (
    <div
      className={cn(
        "text-muted-foreground flex flex-wrap items-center gap-x-2 text-sm",
        className,
      )}
    >
      <Button
        type="button"
        variant="link"
        className="h-auto min-h-11 p-0 text-left whitespace-normal"
        onClick={() => {
          startExampleVisit(source);
          router.push("/example");
        }}
      >
        {t("option")}
      </Button>
      <span className="text-xs leading-5">{t("option-hint")}</span>
    </div>
  );
}
