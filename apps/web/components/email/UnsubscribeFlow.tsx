"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Text } from "@/components/ui/Typography";
import { useEmailOptOutLink } from "@/lib/api/email-opt-out/inspectEmailOptOut";

import { UnsubscribeConfirm } from "./UnsubscribeConfirm";
import { UnsubscribeLinkProblem } from "./UnsubscribeLinkProblem";

/**
 * The unsubscribe page once it has a token: the browser reads the link (a GET that changes
 * nothing), then asks before redeeming it. The read happens here rather than in the server
 * render so that the API's per-address limit applies to each visitor, not to the web server.
 */
export function UnsubscribeFlow({ token }: { token: string }) {
  const t = useTranslations("unsubscribe");
  const link = useEmailOptOutLink(token);

  if (!link.data) {
    return (
      <div className="mt-8 flex items-center gap-2" role="status">
        <Loader2 aria-hidden className="text-muted-foreground size-4 animate-spin motion-reduce:animate-none" />
        <Text variant="mutedText" className="text-sm leading-6">
          {t("checking")}
        </Text>
      </div>
    );
  }

  if (link.data.status !== "valid") {
    return <UnsubscribeLinkProblem problem={link.data.status} token={token} />;
  }

  return <UnsubscribeConfirm token={token} scope={link.data} />;
}
