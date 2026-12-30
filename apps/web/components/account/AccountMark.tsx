"use client";

import {
  ChartLine,
  CreditCard,
  HandCoins,
  House,
  Landmark,
  type LucideIcon,
  PiggyBank,
} from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import type { Account } from "@/lib/api/account/useAccounts";
import { cn } from "@/lib/utils";

type AccountMarkProps = {
  account?: Pick<Account, "accountType" | "accountFinancialInstitutionKey">;
  logoUrl?: string | null;
  /** Names the bank (or the account) for assistive tech. */
  label: string;
  className?: string;
  /** Non-account rows and dedicated card rows supply their own fallback. */
  fallbackIcon?: LucideIcon;
};

const ACCOUNT_ICONS: Record<string, LucideIcon> = {
  CHECKING: Landmark,
  SAVINGS: PiggyBank,
  INVESTMENT: ChartLine,
  MORTGAGE: House,
  CREDIT_CARD: CreditCard,
  LOAN: HandCoins,
};

function bankInitials(name?: string | null) {
  const words = name
    ?.trim()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  if (!words?.length) return null;
  const first = Array.from(words[0]);
  return (
    words[1] ? first[0] + Array.from(words[1])[0] : first.slice(0, 2).join("")
  ).toLocaleUpperCase();
}

/** Matches native accountMark: bank logo, then bank initials, then an account-type icon. */
export function AccountMark({
  account,
  logoUrl,
  label,
  className,
  fallbackIcon,
}: AccountMarkProps) {
  const bank = account?.accountFinancialInstitutionKey;
  const logo = logoUrl ?? bank?.logoUrl;
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  if (logo && logo !== failedLogo) {
    return (
      <Image
        src={logo}
        height={36}
        width={36}
        alt={bank?.displayName ?? label}
        onError={() => setFailedLogo(logo)}
        className={cn("size-9 shrink-0 rounded-lg", className)}
      />
    );
  }

  const initials = bankInitials(bank?.displayName);
  const FallbackIcon =
    fallbackIcon ??
    ACCOUNT_ICONS[account?.accountType?.trim().toUpperCase() ?? ""] ??
    Landmark;
  return (
    <div
      aria-hidden="true"
      className={cn(
        "bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg",
        className,
      )}
    >
      {initials ? (
        <span className="font-mono text-xs font-medium">{initials}</span>
      ) : (
        <FallbackIcon className="size-4" />
      )}
    </div>
  );
}
