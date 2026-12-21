import * as z from "zod";

import { zLocaleNumber } from "@/lib/utils/number";

/** First-account quick add may start at zero; existing forms keep their required balance. */
export const createOfflineAccountFormSchema = (
  t: (key: string) => string,
  locale: string,
  quickAdd = false,
) =>
  z.object({
    name: z
      .string()
      .trim()
      .min(1, t("invalid-account-name"))
      .max(100, t("invalid-account-name")),
    currencyId: z.string().default("151"),
    currentBalance: z
      .union([z.string(), z.number()])
      .transform((value) =>
        quickAdd && typeof value === "string" && value.trim() === ""
          ? 0
          : value,
      )
      .pipe(
        zLocaleNumber(locale, t("invalid-current-balance")).pipe(
          z
            .number({ error: t("invalid-current-balance") })
            .max(999999999999, t("invalid-current-balance"))
            .min(-999999999999, t("invalid-current-balance"))
            .refine((value) => quickAdd || value !== 0, {
              message: t("invalid-current-balance"),
            }),
        ),
      ),
    financialInstitutionId: z.coerce.number<number>().optional(),
    accountTypeId: z.coerce.number<number>().optional(),
  });
