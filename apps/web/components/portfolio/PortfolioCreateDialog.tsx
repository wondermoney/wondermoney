"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import {
  Form,
  FormContent,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { LearningTip } from "@/components/ui/learning-tip";
import useAccounts from "@/lib/api/account/useAccounts";
import useConfigs from "@/lib/api/configs/useConfigs";
import { isDemoReadOnlyError, isSaveUnconfirmedError } from "@/lib/api/errors";
import useCreatePortfolio from "@/lib/api/portfolio/useCreatePortfolio";
import usePortfolios from "@/lib/api/portfolio/usePortfolios";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import {
  draftFromLink,
  hasUnlinkedInvestmentAccount,
  linkInputFromDraft,
} from "@/lib/portfolio/account-link";
import { getCurrencySymbol } from "@/lib/utils/currencySymbol";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";

import { Button } from "../ui/button";
import { DrawerDialog } from "../ui/dialog-responsive";
import { Input } from "../ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/Select";
import { Text } from "../ui/Typography";
import { PortfolioAccountLinkFields } from "./PortfolioAccountLinkFields";
import { getDefaultPortfolioCurrencyId } from "./PortfolioCreateDialog.helpers";

const LINK_SUGGESTION_DISMISSAL_MS = 365 * 24 * 60 * 60 * 1000;

interface PortfolioCreateDialogProps {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  showTrigger?: boolean;
  onPortfolioCreated?: (portfolioKey: number) => void;
}

interface FormProps {
  currencyId: string;
  name: string;
}

const PortfolioCreateDialog: React.FC<PortfolioCreateDialogProps> = ({
  isOpen,
  setOpen,
  showTrigger = true,
  onPortfolioCreated,
}) => {
  const t = useTranslations();
  const notifyIfRateLimited = useRateLimitToast();
  const formSchema = z.object({
    name: z.string().min(1, t("portfolio-name-required")),
    currencyId: z.string().min(1, t("invalid-currency")),
  });

  const methods = useForm<FormProps>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      currencyId: "",
    },
  });
  const {
    handleSubmit,
    formState: { isSubmitting },
    reset,
    setValue,
    getFieldState,
  } = methods;

  const { data: configsData } = useConfigs();
  const { data: accountsData } = useAccounts();
  const { data: portfoliosData } = usePortfolios();

  // Default currency to the viewer's own, which the accounts list names; never the first
  // account's, which may be a partner's.
  useEffect(() => {
    if (getFieldState("currencyId").isDirty) return;
    const userCurrencyCode = accountsData?.currencyCode;
    const defaultCurrencyId = getDefaultPortfolioCurrencyId(
      configsData?.currencies,
      userCurrencyCode,
    );

    if (defaultCurrencyId) {
      setValue("currencyId", defaultCurrencyId);
    }
  }, [accountsData, configsData, getFieldState, setValue]);

  useEffect(() => () => reset(), [reset]);

  const mutation = useCreatePortfolio();

  // "Is this the same money?": with an investment account no portfolio is linked to yet, offer to
  // link the new portfolio to the account that holds it. No amounts are compared.
  const [link, setLink] = useState(draftFromLink(null));
  const linkSuggestion = useDismissibleActivation(
    "portfolio-create-link-suggestion",
    LINK_SUGGESTION_DISMISSAL_MS,
  );
  const accounts = accountsData?.accounts ?? [];
  const showLinkSuggestion =
    !linkSuggestion.isDismissed &&
    portfoliosData !== undefined &&
    hasUnlinkedInvestmentAccount(accounts, portfoliosData.portfolios);

  const onSubmit = async (data: FormProps) => {
    const accountLink = showLinkSuggestion ? linkInputFromDraft(link) : null;
    let createdPortfolioKey: number;
    try {
      const res = await mutation.mutateAsync({ ...data, accountLink });
      createdPortfolioKey = res.data.portfolio.portfolioKey;
    } catch (error) {
      if (isSaveUnconfirmedError(error)) return;
      if (notifyIfRateLimited(error)) return;
      if (isDemoReadOnlyError(error)) {
        toast.error(t("demo-read-only-title"), {
          description: t("demo-read-only-description"),
          duration: 9000,
        });
        return;
      }

      toast.error(t("toast-create-portfolio-error"), { duration: 9000 });
      return;
    }
    // Here rather than in `mutateAsync`'s callbacks: the refreshed list can
    // swap the page's empty state for the main layout and unmount this dialog,
    // and the mutation skips a caller's callbacks once its observer is gone.
    // `useCreatePortfolio` has refreshed the list by now.
    reset();
    setLink(draftFromLink(null));
    onPortfolioCreated?.(createdPortfolioKey);
    setOpen(false);
  };

  return (
    <DrawerDialog
      mobileForm="single-action"
      open={isOpen}
      onOpenChange={setOpen}
      trigger={
        showTrigger ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("create-portfolio")}
          >
            <Plus className="size-4" />
          </Button>
        ) : undefined
      }
      title={t("create-portfolio")}
      footer={
        <Button
          type="submit"
          loading={isSubmitting}
          disabled={isSubmitting}
          form="create-portfolio-form"
        >
          {t("create")}
        </Button>
      }
    >
      <Form {...methods}>
        <FormContent
          onSubmit={handleSubmit(onSubmit)}
          id="create-portfolio-form"
        >
          <FormField
            control={methods.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("name")}</FormLabel>
                <FormControl>
                  <Input
                    placeholder={t("portfolio-name-placeholder")}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={methods.control}
            name="currencyId"
            render={({ field }) => (
              <FormItem className="flex flex-col">
                <FormLabel required>{t("currency")}</FormLabel>
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={field.disabled}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t("select-currency")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {configsData?.currencies.map((currency) => (
                        <SelectItem
                          key={currency.currencyKey}
                          value={currency.currencyKey.toString()}
                        >
                          {getCurrencySymbol(currency.code)}{" "}
                          <Text
                            variant="smallText"
                            className="text-muted-foreground"
                          >
                            {currency.description}
                          </Text>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          {showLinkSuggestion ? (
            <section
              aria-labelledby="create-portfolio-link-suggestion"
              className="border-border flex flex-col gap-3 rounded-md border p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <h3
                  id="create-portfolio-link-suggestion"
                  className="text-sm font-semibold"
                >
                  {t("portfolioAccountLink.suggestion-title")}
                </h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={linkSuggestion.dismiss}
                >
                  {t("portfolioAccountLink.dismiss")}
                </Button>
              </div>
              <p className="text-muted-foreground text-sm">
                {t("portfolioAccountLink.suggestion-body-create")}
              </p>
              <PortfolioAccountLinkFields
                accounts={accounts}
                value={link}
                onChange={setLink}
              />
            </section>
          ) : null}
        </FormContent>
      </Form>
    </DrawerDialog>
  );
};

export default PortfolioCreateDialog;
