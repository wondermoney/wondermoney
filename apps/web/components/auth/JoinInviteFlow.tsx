"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { ReCaptchaProvider } from "@/components/auth/ReCaptchaProvider";
import SignupForm from "@/components/auth/SignupForm";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { Text } from "@/components/ui/Typography";
import { useInviteLink } from "@/lib/api/household/validateInvite";
import { signInToAcceptHref } from "@/lib/household/join-links";

import { JoinInviteConfirm } from "./JoinInviteConfirm";

export const joinLinkClassName =
  "text-primary font-semibold underline underline-offset-2 hover:decoration-2";

export interface JoinInviteFlowProps {
  token: string;
  locale: string;
  instanceName: string;
  /** Whether the visitor is signed in, and with which email (null when it is unknown). */
  session: { email: null | string } | null;
}

/** /join for a link it cannot use: unknown, used, revoked or expired. */
export function JoinInviteInvalid({
  instanceName,
  signedIn,
}: {
  instanceName: string;
  signedIn: boolean;
}) {
  const t = useTranslations("household");
  return (
    <>
      <h1 className="text-foreground mt-8 text-2xl leading-9 font-bold tracking-tight">
        {t("join.invalidTitle")}
      </h1>
      <Text variant="mutedText" className="mt-2 text-sm leading-6">
        {t("join.invalidBody")}
      </Text>
      <Link
        href={signedIn ? "/" : "/auth/login"}
        className={`${joinLinkClassName} mt-6 inline-block text-sm`}
      >
        {t("join.backToApp", { instanceName })}
      </Link>
    </>
  );
}

/**
 * The /join page once it has a token: the invitee's browser reads the invite (a GET that changes
 * nothing), then shows the signup form, or the Join confirmation to someone signed in. The read
 * happens here rather than in the server render so that the API's per-address limit applies to
 * each invitee, not to the web server: a burst of opens, or a mail scanner following invite
 * links, then spends only its own budget.
 */
export function JoinInviteFlow({
  token,
  locale,
  instanceName,
  session,
}: JoinInviteFlowProps) {
  const t = useTranslations("household");
  const link = useInviteLink(token);

  if (!link.data || link.isFetching) {
    return (
      <div className="mt-8 flex items-center gap-2" role="status">
        <Loader2
          aria-hidden
          className="text-muted-foreground size-4 animate-spin motion-reduce:animate-none"
        />
        <Text variant="mutedText" className="text-sm leading-6">
          {t("join.checking")}
        </Text>
      </div>
    );
  }

  if (link.data.status === "invalid") {
    return (
      <JoinInviteInvalid instanceName={instanceName} signedIn={session !== null} />
    );
  }

  if (link.data.status === "unavailable") {
    return (
      <div className="mt-8 flex flex-col items-start gap-2">
        <h1 className="text-foreground text-2xl leading-9 font-bold tracking-tight">
          {t("join.unavailableTitle")}
        </h1>
        <Text variant="mutedText" className="text-sm leading-6">
          {t("join.unavailableBody")}
        </Text>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => void link.refetch()}
        >
          {t("join.retry")}
        </Button>
      </div>
    );
  }

  const { invite } = link.data;

  // Signed in: an existing account joins only by confirming here.
  if (session) {
    return (
      <JoinInviteConfirm
        token={token}
        locale={locale}
        instanceName={instanceName}
        invitedEmail={invite.email}
        signedInEmail={session.email}
        householdName={invite.householdName}
        inviterName={invite.inviterName}
        role={invite.role}
      />
    );
  }

  const greeting = invite.inviterName
    ? t("join.greetingNamed", { instanceName, name: invite.inviterName })
    : t("join.greetingGeneric", { instanceName });

  return (
    <>
      <h1 className="text-foreground mt-8 text-2xl leading-9 font-bold tracking-tight">
        {greeting}
      </h1>
      <Text variant="mutedText" className="mt-2 text-sm leading-6">
        {t("join.subtitle")}
      </Text>
      <Text variant="mutedText" className="mt-1 text-xs leading-6">
        {t("join.emailLockedHint", { email: invite.email })}
      </Text>
      <Text variant="mutedText" className="mt-1 text-sm leading-6">
        {t.rich("join.signInToAccept", {
          link: (chunks) => (
            <Link
              href={signInToAcceptHref(locale, token)}
              className={joinLinkClassName}
            >
              {chunks}
            </Link>
          ),
        })}
      </Text>
      <ReCaptchaProvider>
        <SignupForm inviteToken={token} lockedEmail={invite.email} />
      </ReCaptchaProvider>
    </>
  );
}
