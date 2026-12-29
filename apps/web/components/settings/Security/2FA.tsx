"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { Colon } from "@/components/ui/Marks";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Text } from "@/components/ui/Typography";
import { authClient } from "@/lib/auth/client";

import TwoFactorAuthEnableDialog from "./2FAEnableDialog";

const createDisableFormSchema = (t: (key: string) => string) =>
  z.object({ password: z.string().min(1, t("invalid-password")) });
type DisableFormSchemaType = z.infer<
  ReturnType<typeof createDisableFormSchema>
>;

// better-auth requires the account password to disable 2FA. This small
// dialog collects it — everything else (toasts, enabled/disabled UI) is driven by
// `authClient.useSession()` below, which better-auth refreshes automatically
// after any `/two-factor/*` call.
function TwoFactorAuthDisableDialog() {
  const t = useTranslations();
  const [open, setOpen] = useState(false);

  const form = useForm({
    resolver: zodResolver(createDisableFormSchema(t)),
    defaultValues: { password: "" },
  });

  const onOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      form.reset({ password: "" });
    }
  };

  const onSubmit = async ({ password }: DisableFormSchemaType) => {
    const { error } = await authClient.twoFactor.disable({ password });
    if (error) {
      form.setError("password", { message: t("invalid-password") });
      form.setFocus("password");
      form.resetField("password");
      toast.error(t("toast-disable-2fa-error"));
      return;
    }

    setOpen(false);
    toast.success(t("toast-disable-2fa-success"));
  };

  return (
    <DrawerDialog
      title={t("disable-2fa")}
      description={t("enter-password-to-continue")}
      trigger={<Button variant="destructive">{t("disable-2fa")}</Button>}
      footer={
        <Button
          type="submit"
          form="2fa-disable-form"
          variant="destructive"
          loading={form.formState.isSubmitting}
          disabled={form.formState.isSubmitting}
        >
          {t("disable-2fa")}
        </Button>
      }
      open={open}
      onOpenChange={onOpenChange}
    >
      <Form {...form}>
        <form
          method="post"
          onSubmit={form.handleSubmit(onSubmit)}
          className="space-y-6"
          id="2fa-disable-form"
        >
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("password")}</FormLabel>
                <FormControl>
                  <PasswordInput
                    placeholder={t("password")}
                    autoComplete="current-password"
                    autoFocus
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </form>
      </Form>
    </DrawerDialog>
  );
}

/**
 * Why two-factor can't be turned on here, shown in place of the button (as in the mobile app):
 * `no-password` can set one from the sign-in page; on a server that takes no passwords
 * (`no-password-sso`) nobody can; the shared demo account is read-only.
 */
export type TwoFactorBlocked = "no-password" | "no-password-sso" | "demo";

function TwoFactorBlockedReason({ reason }: { reason: TwoFactorBlocked }) {
  const t = useTranslations();
  return (
    <Text variant="mutedText">
      {reason === "demo"
        ? t("mfa-demo-read-only")
        : reason === "no-password-sso"
          ? t("mfa-no-password-on-server")
          : t("mfa-no-password", {
              continueLabel: t("sign-in-steps.continue"),
              forgotLabel: t("forgot-pw"),
            })}
    </Text>
  );
}

/** `blocked` replaces only the way in: an account that has two-factor on keeps its button. */
export default function TwoFactorAuth({
  blocked = null,
}: {
  blocked?: TwoFactorBlocked | null;
}) {
  const t = useTranslations();
  const { data } = authClient.useSession();
  const hasFactor = data?.user.twoFactorEnabled ?? false;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Text>{t("status")}<Colon /></Text>
        <Badge variant={hasFactor ? "success" : "destructive"}>
          {hasFactor ? t("enabled") : t("disabled")}
        </Badge>
      </div>
      {hasFactor ? (
        <TwoFactorAuthDisableDialog />
      ) : blocked ? (
        <TwoFactorBlockedReason reason={blocked} />
      ) : (
        <TwoFactorAuthEnableDialog />
      )}
    </div>
  );
}
