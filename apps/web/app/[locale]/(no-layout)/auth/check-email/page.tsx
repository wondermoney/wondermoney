import { getLocale, getTranslations } from "next-intl/server";

import ReconnectVerificationForm from "@/components/auth/ReconnectVerificationForm";
import Logo from "@/components/layout/Logo";
import { Link } from "@/components/ui/Link";
import { getSafeNextPath, withNextParam } from "@/lib/auth/safe-next-path";
import { createMetadata } from "@/lib/utils/metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "emailVerification" });
  return createMetadata({
    description: t("reconnectTitle"),
    title: t("reconnectTitle"),
  });
}

export default async function CheckEmailPage({ searchParams }: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const [locale, t, params] = await Promise.all([getLocale(), getTranslations("emailVerification"), searchParams]);
  const next = getSafeNextPath(params.next, "http://placeholder.invalid");

  return (
    <div className="flex min-h-dvh items-center justify-center px-6 py-12">
      <div className="w-full max-w-lg">
        <Logo />
        <h1 className="text-foreground mt-8 text-2xl font-bold tracking-tight">{t("reconnectTitle")}</h1>
        <p className="text-muted-foreground mt-3 text-sm leading-6">{t("reconnectMessage")}</p>
        <div className="mt-8 space-y-6">
          <ReconnectVerificationForm locale={locale} next={next} />
          <Link href={withNextParam("/auth/login", next)} className="text-primary text-sm font-semibold underline underline-offset-2">
            {t("reconnectSignIn")}
          </Link>
        </div>
      </div>
    </div>
  );
}
