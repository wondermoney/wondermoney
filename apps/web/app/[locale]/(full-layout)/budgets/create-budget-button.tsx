"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { useRouter } from "@/i18n/navigation";
import { useHouseholdWriteAccess } from "@/lib/household/useHouseholdWriteAccess";

export function CreateBudgetButton() {
  const router = useRouter();
  const { canWrite } = useHouseholdWriteAccess();
  const t = useTranslations();

  if (!canWrite) return null;
  return (
    <ToolbarAction
      label={t("create-budget")}
      icon={<Plus className="size-4" />}
      onClick={() => router.push("/budgets/wizard")}
    />
  );
}
