"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { buildLocalizedLoginPath } from "@/lib/auth/auth-error-redirect";
import { getSafeNextPath, withNextParam } from "@/lib/auth/safe-next-path";
import { useResendVerificationEmail } from "@/lib/auth/useResendVerificationEmail";

export default function ReconnectVerificationForm({ locale, next }: {
  locale: string;
  next: string | null;
}) {
  const t = useTranslations();
  const { resend, state } = useResendVerificationEmail();

  if (state === "sent") {
    return <p role="status" className="text-muted-foreground text-sm">{t("emailVerification.reconnectResendRequested")}</p>;
  }

  return (
    <form
      className="flex flex-col items-start gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (state === "sending") return;
        const email = new FormData(event.currentTarget).get("email");
        if (typeof email !== "string") return;
        const origin = window.location.origin;
        const login = new URL(buildLocalizedLoginPath(locale), origin);
        void resend({ callbackURL: withNextParam(login.toString(), getSafeNextPath(next, origin)), email: email.trim() });
      }}
    >
      <label htmlFor="reconnect-verification-email" className="text-sm font-medium">{t("email")}</label>
      <Input id="reconnect-verification-email" name="email" type="email" autoComplete="email" required />
      <Button type="submit" variant="secondary" disabled={state === "sending"}>
        {t("emailVerification.resend")}
      </Button>
      {state === "failed" ? <p role="alert" className="text-sm">{t("emailVerification.failed")}</p> : null}
    </form>
  );
}
