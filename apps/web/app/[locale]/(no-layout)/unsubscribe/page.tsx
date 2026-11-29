import { getTranslations, setRequestLocale } from "next-intl/server";

import { UnsubscribeConfirm } from "@/components/email/UnsubscribeConfirm";
import { UnsubscribeLinkProblem } from "@/components/email/UnsubscribeLinkProblem";
import Logo from "@/components/layout/Logo";
import { inspectEmailOptOut } from "@/lib/api/email-opt-out/inspectEmailOptOut";
import { createMetadata } from "@/lib/utils/metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "unsubscribe" });
  return {
    ...(await createMetadata({
      description: t("metaTitle"),
      title: t("metaTitle"),
    })),
    // The address carries the unsubscribe token: keep it out of Referer headers and search indexes.
    referrer: "no-referrer",
    robots: { follow: false, index: false },
  };
}

/**
 * Where a notification email's footer link lands, in the email's language, signed in or not
 * (`/{locale}/unsubscribe?token=…`). Opening it only reads the link; the button on the page
 * redeems it. A mail app's own unsubscribe button skips this page and posts to the API directly.
 */
export default async function UnsubscribePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { token: rawToken } = await searchParams;
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  const link = token ? await inspectEmailOptOut(token) : null;

  return (
    <div className="flex min-h-dvh items-center justify-center px-6 py-12">
      <div className="w-full max-w-lg">
        <Logo />
        {link?.status === "valid" ? (
          <UnsubscribeConfirm token={token} scope={link} />
        ) : (
          <UnsubscribeLinkProblem
            problem={link?.status === "unavailable" ? "unavailable" : "invalid"}
            token={token}
          />
        )}
      </div>
    </div>
  );
}
