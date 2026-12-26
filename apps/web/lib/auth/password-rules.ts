import type { useTranslations } from "next-intl";
import { z } from "zod";

/** The shortest password the API takes for an account. */
const PASSWORD_MIN = 8;

/** A new password, checked in the reader's language. */
export const newPasswordSchema = (t: ReturnType<typeof useTranslations>) =>
  z.string().min(PASSWORD_MIN, t("password-too-short", { min: PASSWORD_MIN }));
