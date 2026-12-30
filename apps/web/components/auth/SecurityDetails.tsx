"use client";

import { ChevronRight, Landmark, Link,Lock, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useInstanceName } from "@/components/instance/InstanceNameProvider";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { cn } from "@/lib/utils";

const details = [
  ["access", ShieldCheck],
  ["approval", Lock],
  ["encryption", Link],
  ["disconnect", Landmark],
] as const;

export function SecurityDetails({
  className,
  welcome = false,
}: {
  className?: string;
  welcome?: boolean;
}) {
  const t = useTranslations("signupJourney.security");
  const instanceName = useInstanceName();
  const common = useTranslations();
  const [open, setOpen] = useState(false);

  return (
    <DrawerDialog
      title={t("title")}
      description={t("description")}
      contentClassName="md:max-w-lg"
      open={open}
      onOpenChange={setOpen}
      footer={
        <Button onClick={() => setOpen(false)}>{common("got-it")}</Button>
      }
      trigger={
        <Button
          variant="link"
          className={cn(
            "h-auto min-h-11 self-start px-0 text-left whitespace-normal lg:h-auto",
            className,
          )}
        >
          <ShieldCheck aria-hidden />
          <span>
            {welcome ? t("reassurance", { instanceName }) : t("title")}
          </span>
          <ChevronRight aria-hidden />
        </Button>
      }
    >
      <ul className="space-y-5">
        {details.map(([topic, Icon]) => (
          <li key={topic} className="flex items-start gap-3 text-sm">
            <Icon className="icon-action text-primary shrink-0" aria-hidden />
            <div>
              <p className="font-medium">{t(`${topic}.title`)}</p>
              <p className="text-muted-foreground mt-1 leading-relaxed">
                {t(`${topic}.body`, { instanceName })}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </DrawerDialog>
  );
}
