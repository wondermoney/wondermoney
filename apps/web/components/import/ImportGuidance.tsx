"use client";

import { useTranslations } from "next-intl";

import { Button, buttonVariants } from "@/components/ui/button";
import { track } from "@/lib/analytics/track";
import { useTrackNudgeShown } from "@/lib/analytics/use-track-nudge-shown";
import { useSupportEmail } from "@/lib/api/instance/useInstance";

function recordClick() {
  track("in_app_nudge_interacted", { action: "clicked", nudge: "import_guidance" });
}

/** Only fixed format labels go to the mail composer. Never interpolate a file, URL or error. */
export function ImportGuidance({
  format,
  onSwitch,
}: {
  format: "statement" | "pdf" | "broker" | "positions";
  onSwitch?: () => void;
}) {
  const t = useTranslations("importRecovery");
  const support = useSupportEmail();
  useTrackNudgeShown("import_guidance", true);
  const subject = encodeURIComponent(t("subject", { format: t(format) }));

  return (
    <div className="flex flex-col gap-1">
      <p className="text-muted-foreground text-sm">
        {t(
          format === "broker"
            ? "tradesGuide"
            : format === "positions"
              ? "positionsGuide"
              : "bankGuide",
        )}
      </p>
      <div className="flex flex-wrap gap-x-4">
        {onSwitch && (
          <Button
            type="button"
            variant="link"
            className="min-h-11 px-0"
            onClick={() => {
              recordClick();
              onSwitch();
            }}
          >
            {t(format === "pdf" ? "useCsv" : "usePdf")}
          </Button>
        )}
        {support && (
          <a
            className={buttonVariants({
              variant: "link",
              className: "min-h-11 px-0",
            })}
            href={`mailto:${support}?subject=${subject}`}
            onClick={recordClick}
          >
            {t("feedback")}
          </a>
        )}
      </div>
    </div>
  );
}
