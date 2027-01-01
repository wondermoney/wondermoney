"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { SubmitHandler, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useRouter } from "@/i18n/navigation";
import type { Budget, GoalCountingSetting } from "@/lib/api/budget/useBudgets";
import useEditBudget from "@/lib/api/budget/useEditBudget";
import { isAnswerLost, isDemoReadOnlyError } from "@/lib/api/errors";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { BUDGET_PERIOD_START_DAYS } from "@/lib/budget/period";
import { useUnansweredFields } from "@/lib/query/useUnansweredFields";
import { invalidateBudgets } from "@/lib/utils/queryInvalidation";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "../ui/sheet";

interface BudgetEditModalProps extends GoalCountingSetting {
  isOpen: boolean;
  onCloseAutoFocus?: (event: Event) => void;
  onOpenChange: (open: boolean) => void;
  budgetName: Budget["name"];
  budgetKey: Budget["budgetKey"];
  budgetDescription?: Budget["description"] | null;
  /** The budget's current setting; the API's default (on) when unknown. */
  rolloverCarriesOverspend?: boolean;
  visibility?: Budget["visibility"];
  /** The day its months start on; the API's default (1, the calendar month) when unknown. */
  periodStartDay?: number;
}

const DESCRIPTION_MAX_LENGTH = 500;

const createFormSchema = (
  nameError: string,
  dayError: string,
  descriptionError: string,
) =>
  z.object({
    name: z.string().trim().min(1, nameError).max(100, nameError),
    description: z.string().trim().max(DESCRIPTION_MAX_LENGTH, descriptionError),
    periodStartDay: z
      .number({ error: dayError })
      .int(dayError)
      .min(1, dayError)
      .max(28, dayError),
    rolloverCarriesOverspend: z.boolean(),
    countsGoals: z.boolean(),
  });

type FormSchema = z.infer<ReturnType<typeof createFormSchema>>;

/** Mount it per use: it keeps the budget as it was when the sheet opened. */
const BudgetEditModal: React.FC<BudgetEditModalProps> = ({
  isOpen,
  onCloseAutoFocus,
  onOpenChange,
  budgetName,
  budgetKey,
  budgetDescription,
  rolloverCarriesOverspend = true,
  periodStartDay = 1,
  visibility,
  countsGoals,
  countsGoalsAutomatically,
}) => {
  const t = useTranslations();
  // Only what the person changed since is sent, whatever is read again meanwhile.
  const [opened] = useState({
    name: budgetName,
    description: budgetDescription ?? "",
    periodStartDay,
    rolloverCarriesOverspend,
    countsGoals: countsGoals ?? false,
  });
  // The only household budget counts goals by itself, and a personal one never does.
  const [canChooseGoals] = useState(
    countsGoals !== undefined &&
      !countsGoalsAutomatically &&
      visibility !== "personal",
  );
  const methods = useForm({
    resolver: zodResolver(
      createFormSchema(
        t("invalid-name"),
        t("budget-period-start-day-error"),
        t("max-characters", { max: DESCRIPTION_MAX_LENGTH }),
      ),
    ),
    defaultValues: opened,
  });
  const {
    handleSubmit,
    formState: { isSubmitting },
  } = methods;
  const editBudgetMutation = useEditBudget();
  const qc = useQueryClient();
  const router = useRouter();
  const notifyIfRateLimited = useRateLimitToast();
  const unanswered = useUnansweredFields<keyof FormSchema>();
  // Its own, so that it never replaces or clears the warning of another form.
  const unconfirmedToastId = `budget-save-unconfirmed-${budgetKey}`;
  // The page behind may show an old budget. It is read again once the sheet closes: with the server
  // down it fails, and its error would take the place of the sheet and of what was typed.
  const [isPageStale, setIsPageStale] = useState(false);
  const changeOpen = (open: boolean) => {
    onOpenChange(open);
    if (open || !isPageStale) return;
    setIsPageStale(false);
    router.refresh();
  };

  const onSubmit: SubmitHandler<FormSchema> = async (data) => {
    const changes = {
      ...(data.name !== opened.name.trim() || unanswered.has("name")
        ? { name: data.name }
        : {}),
      // An empty description clears the one the budget had.
      ...(data.description !== opened.description.trim() ||
      unanswered.has("description")
        ? { description: data.description }
        : {}),
      ...(data.periodStartDay !== opened.periodStartDay ||
      unanswered.has("periodStartDay")
        ? { periodStartDay: data.periodStartDay }
        : {}),
      ...(data.rolloverCarriesOverspend !== opened.rolloverCarriesOverspend ||
      unanswered.has("rolloverCarriesOverspend")
        ? { rolloverCarriesOverspend: data.rolloverCarriesOverspend }
        : {}),
      ...(data.countsGoals !== opened.countsGoals ||
      unanswered.has("countsGoals")
        ? { countsGoals: data.countsGoals }
        : {}),
    };
    if (Object.keys(changes).length === 0) {
      onOpenChange(false);
      return;
    }
    try {
      await unanswered.watch(
        Object.keys(changes) as (keyof typeof changes)[],
        () => editBudgetMutation.mutateAsync({ budgetKey, ...changes }),
      );
    } catch (error) {
      if (isAnswerLost(error)) {
        toast.warning(t("saveUnconfirmed.title"), {
          description: t("saveUnconfirmed.repeatable"),
          id: unconfirmedToastId,
        });
        setIsPageStale(true);
        void invalidateBudgets(qc);
        return;
      }
      if (notifyIfRateLimited(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }
      toast.error(t("server-error"));
      return;
    }

    setIsPageStale(false);
    toast.dismiss(unconfirmedToastId);
    await invalidateBudgets(qc, { refresh: () => router.refresh() });
    methods.reset(data);
    onOpenChange(false);
  };

  return (
    <Sheet open={isOpen} onOpenChange={changeOpen}>
      <SheetContent
        className="flex flex-col gap-0 px-0"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader className="shrink-0 px-6">
          <SheetTitle>{t("edit-budget")}</SheetTitle>
          <SheetDescription>{t("edit-budget-description")}</SheetDescription>
        </SheetHeader>
        <Form {...methods}>
          <form
            className="min-h-0 space-y-6 overflow-y-auto overscroll-contain px-6 py-8"
            onSubmit={handleSubmit(onSubmit)}
            id="edit-budget-sheet"
          >
            <FormField
              control={methods.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>{t("name")}</FormLabel>
                  <FormControl>
                    <Input placeholder={t("budget-name")} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={methods.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("description")}</FormLabel>
                  <FormControl>
                    <Textarea rows={3} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={methods.control}
              name="periodStartDay"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("budget-period-start-day")}</FormLabel>
                  <Select
                    value={String(field.value)}
                    onValueChange={(value) => field.onChange(Number(value))}
                  >
                    <FormControl>
                      <SelectTrigger className="w-40">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {BUDGET_PERIOD_START_DAYS.map((day) => (
                        <SelectItem key={day} value={String(day)}>
                          {t("budget-period-start-day-option", { day })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    {t("budget-period-start-day-help")}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={methods.control}
              name="rolloverCarriesOverspend"
              render={({ field }) => (
                <FormItem className="flex flex-row items-start justify-between gap-4">
                  <div className="space-y-1">
                    <FormLabel>
                      {t("budget-rollover-carries-overspend")}
                    </FormLabel>
                    <FormDescription>
                      {t("budget-rollover-carries-overspend-help")}
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />
            {canChooseGoals ? (
              <FormField
                control={methods.control}
                name="countsGoals"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-start justify-between gap-4">
                    <div className="space-y-1">
                      <FormLabel>{t("budgetGoals.setting")}</FormLabel>
                      <FormDescription>
                        {t("budgetGoals.setting-help")}
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            ) : null}
          </form>
        </Form>
        <SheetFooter className="shrink-0 px-6">
          <Button
            type="submit"
            loading={isSubmitting}
            disabled={isSubmitting}
            form="edit-budget-sheet"
          >
            {t("save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
};

export default BudgetEditModal;
