import { getTranslations } from "next-intl/server";

import { HouseholdJoinGuide } from "@/components/auth/HouseholdJoinGuide";
import {
  JoinInviteFlow,
  JoinInviteInvalid,
} from "@/components/auth/JoinInviteFlow";
import Logo from "@/components/layout/Logo";
import { getServerSession } from "@/lib/auth/server-auth";
import { getInstanceName } from "@/lib/instance-name.server";
import { createMetadata } from "@/lib/utils/metadata";

/** Browser history keeps the title, so it never names the household or who sent the invitation. */
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ joined?: string; token?: string | string[] }>;
}) {
  const { locale } = await params;
  const { joined, token } = await searchParams;
  const t = await getTranslations({ locale, namespace: "household" });
  const title = t(
    joined === "1" && !token ? "guide.title" : "join.confirmTitleGeneric",
  );
  return createMetadata({ description: title, title });
}

function JoinShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-6 py-12">
      <div className="w-full max-w-lg">
        <Logo />
        {children}
      </div>
    </div>
  );
}

/**
 * Where a household invite email lands (`/{locale}/join?token=…`). The server render does not
 * read the invite: the invitee's browser does (`JoinInviteFlow`), so the API's per-address limit
 * on the public invite lookup is each invitee's own rather than the web server's one budget.
 */
export default async function JoinPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ joined?: string; token?: string | string[] }>;
}) {
  const { locale } = await params;
  const { joined, token: rawToken } = await searchParams;
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  const [instanceName, session] = await Promise.all([
    getInstanceName(),
    getServerSession(),
  ]);

  if (!token && joined === "1" && typeof session?.user.id === "string") {
    return (
      <JoinShell>
        <HouseholdJoinGuide locale={locale} userId={session.user.id} />
      </JoinShell>
    );
  }

  if (!token) {
    return (
      <JoinShell>
        <JoinInviteInvalid instanceName={instanceName} signedIn={session !== null} />
      </JoinShell>
    );
  }

  const email = session?.user.email;
  return (
    <JoinShell>
      <JoinInviteFlow
        token={token}
        locale={locale}
        instanceName={instanceName}
        session={session ? { email: typeof email === "string" ? email : null } : null}
      />
    </JoinShell>
  );
}
