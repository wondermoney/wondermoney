"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import api from "@/lib/api/api";
import useProfile from "@/lib/api/user/useProfile";

const path = "/v1/user/me/weekly-reminder";
type State = { available: boolean; enabled: boolean; weeklyEmail: boolean };

export function WeeklyReminder() {
  const { data } = useProfile({ fetch: false });
  if (!data?.reviewScope || data.demo) return null;
  return <ReminderControl key={data.reviewScope} scope={data.reviewScope} />;
}

function ReminderControl({ scope }: { scope: string }) {
  const t = useTranslations("weeklyReminder");
  const names = useTranslations();
  const client = useQueryClient();
  const key = ["reports", "weekly-reviews", scope, "reminder"];
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      (await api.get<State>(path, { signal })).data,
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: "always",
  });
  const change = useMutation({
    mutationFn: async () =>
      (await api.put<State>(path, { action: "disable" })).data,
    onMutate: async () => {
      await client.cancelQueries({ queryKey: key });
    },
    onSuccess: (state) => client.setQueryData(key, state),
    onError: () => {
      void client.invalidateQueries({ queryKey: key });
    },
    retry: false,
    networkMode: "always",
  });
  const state = query.data;
  if (!state?.available) return null;
  return (
    <div className="mt-4 flex flex-col gap-2 border-t pt-4 text-sm">
      <h4 className="font-medium">{t("title")}</h4>
      <p className="text-muted-foreground">
        {t("when")} {t(state.weeklyEmail ? "emailOn" : "emailOff")}
      </p>
      <p aria-live="polite">
        {state.enabled
          ? t("other")
          : t("phone", {
              settings: names("navigation.settings"),
              appearance: names("navigation.appearance"),
              previewFeatures: names("previewFeatures.title"),
            })}
      </p>
      <div className="flex flex-wrap gap-2">
        {state.enabled && (
          <Button
            variant="outline"
            disabled={change.isPending}
            onClick={() => change.mutate()}
          >
            {t("disable")}
          </Button>
        )}
        {state.weeklyEmail && (
          <Button asChild variant="link">
            <Link href="/settings?tab=notifications">{t("manage")}</Link>
          </Button>
        )}
      </div>
      {(change.isError || query.isError) && <p role="alert">{t("error")}</p>}
    </div>
  );
}
