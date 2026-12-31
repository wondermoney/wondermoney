import NextLink from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ReCaptchaProvider } from "@/components/auth/ReCaptchaProvider";
import SignupForm from "@/components/auth/SignupForm";
import { buttonVariants } from "@/components/ui/button";
import { Text } from "@/components/ui/Typography";
import { getSafeNextPath, withNextParam } from "@/lib/auth/safe-next-path";
import { legalLinkSuffix } from "@/lib/docs-links";
import { instanceConfig } from "@/lib/instance";
import { getInstanceSetup } from "@/lib/instance-setup.server";
import { cn } from "@/lib/utils";
import { createMetadata } from "@/lib/utils/metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "navigation" });
  return createMetadata({
    description: t("signup"),
    title: t("signup"),
  });
}

export default async function SignupPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ next?: string | string[] }>;
}) {
  const { locale } = await params;
  // The first account on a new server is made on the setup page, which says it will be the admin.
  if ((await getInstanceSetup()).setupRequired) redirect(`/${locale}/setup`);
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const rawNext = Array.isArray(resolvedSearchParams?.next)
    ? resolvedSearchParams.next[0]
    : resolvedSearchParams?.next;
  const safeNext = getSafeNextPath(rawNext, "http://placeholder.invalid");
  const loginHref = withNextParam("/auth/login", safeNext);
  const { privacyUrl, termsUrl } = instanceConfig;
  const t = await getTranslations();
  const inEnglish = t("legal-page-in-english");
  const termsSuffix = legalLinkSuffix(termsUrl, locale, inEnglish);
  const privacySuffix = legalLinkSuffix(privacyUrl, locale, inEnglish);
  // Only an instance that publishes terms and a privacy policy asks to agree to them.
  const agreement =
    termsUrl && privacyUrl ? (
      <Text
        variant="mutedText"
        className="mt-3 text-center text-xs text-balance"
      >
        {t.rich("sign-up-agreement", {
          termsLink: (chunks) => (
            <NextLink
              href={termsUrl}
              target="_blank"
              aria-label={t("download-terms-service") + termsSuffix}
              className={cn(
                buttonVariants({ variant: "link" }),
                "h-auto p-0 text-xs",
              )}
            >
              {chunks}
              {termsSuffix}
            </NextLink>
          ),
          privacyLink: (chunks) => (
            <NextLink
              href={privacyUrl}
              target="_blank"
              aria-label={t("download-privacy-policy") + privacySuffix}
              className={cn(
                buttonVariants({ variant: "link" }),
                "h-auto p-0 text-xs",
              )}
            >
              {chunks}
              {privacySuffix}
            </NextLink>
          ),
        })}
      </Text>
    ) : null;
  return (
    <ReCaptchaProvider>
      <SignupForm journey={{ loginHref, agreement }} />
    </ReCaptchaProvider>
  );
}
