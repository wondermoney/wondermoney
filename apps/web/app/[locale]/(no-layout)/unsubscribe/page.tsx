import { getTranslations, setRequestLocale } from "next-intl/server";

import { UnsubscribeFlow } from "@/components/email/UnsubscribeFlow";
import { UnsubscribeLinkProblem } from "@/components/email/UnsubscribeLinkProblem";
import Logo from "@/components/layout/Logo";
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
 * (`/{locale}/unsubscribe?token=…`). The server render makes no API call: the visitor's browser
 * reads the link (`UnsubscribeFlow`), so the API's per-address limit is each visitor's own, and
 * the button on the page redeems it. A mail app's own unsubscribe button skips this page and
 * posts to the API directly.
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

  return (
    <div className="flex min-h-dvh items-center justify-center px-6 py-12">
      <div className="w-full max-w-lg">
        <Logo />
        {token ? (
          <UnsubscribeFlow token={token} />
        ) : (
          <UnsubscribeLinkProblem problem="invalid" />
        )}
      </div>
    </div>
  );
}
