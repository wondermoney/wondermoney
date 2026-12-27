"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import AiAllowanceNotice from "@/components/assistant/AiAllowanceNotice";
import EmailVerificationNotice from "@/components/auth/EmailVerificationNotice";
import {
  Form,
  FormContent,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { Label } from "@/components/ui/Label";
import { Text } from "@/components/ui/Typography";
import useCreateTransactionOcr, {
  OCR_UPLOAD_MAX_BYTES,
  type TransactionOCRInfo,
} from "@/lib/api/account/useCreateTransactionOcr";
import {
  isAiAllowanceExhaustedError,
  isEmailVerificationRequiredError,
} from "@/lib/api/errors";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { cn } from "@/lib/utils";

import { Checkbox } from "../ui/checkbox";
import { FileUploader } from "../ui/FileUploader";
import { Spinner } from "../ui/Spinner";

interface AccountTransactionAddModalProps {
  termsAndConditionsAccept: boolean | undefined;
  /** Called when the receipt is read, even if this step has been closed by then. */
  onOcrComplete: (
    transactionOcrImportId: number,
    transactionInfo: TransactionOCRInfo,
  ) => void;
}

const createFormSchema = (t: (key: string) => string) =>
  z.object({
    files: z.array(z.instanceof(File)).min(1, t("invalid-file-required")),
    termsAndConditionsAccepted: z.boolean().refine((val) => val === true, {
      message: t("invalid-terms-conditions-required"),
    }),
    savePreferences: z.boolean(),
  });

type FormSchema = z.infer<ReturnType<typeof createFormSchema>>;

const AccountTransactionOcrContent: React.FC<
  AccountTransactionAddModalProps
> = ({ termsAndConditionsAccept, onOcrComplete }) => {
  const t = useTranslations();
  const notifyIfRateLimited = useRateLimitToast();
  const formSchema = useMemo(() => createFormSchema(t), [t]);
  const methods = useForm<FormSchema>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      files: [],
      termsAndConditionsAccepted: termsAndConditionsAccept || false,
      savePreferences: !!termsAndConditionsAccept,
    },
  });
  const {
    control,
    handleSubmit,
    setValue,
    formState: { errors },
  } = methods;

  const [isSubmitLoading, setIsSubmitLoading] = useState(false);
  const [blockedBy, setBlockedBy] = useState<"allowance" | "verification" | null>(null);

  const createTransactionOcrMutation = useCreateTransactionOcr();

  const onSubmit = async (data: FormSchema) => {
    setIsSubmitLoading(true);

    if (data.savePreferences) {
      localStorage.setItem(
        "terms_and_conditions_accept",
        data.termsAndConditionsAccepted ? "1" : "0",
      );
    } else {
      localStorage.removeItem("terms_and_conditions_accept");
    }

    try {
      const { data: read } = await createTransactionOcrMutation.mutateAsync({
        file: data.files[0],
      });
      onOcrComplete(read.transactionOcrImportId, read.transactionInfo);
    } catch (error) {
      setIsSubmitLoading(false);
      if (notifyIfRateLimited(error)) return;
      if (isEmailVerificationRequiredError(error)) {
        setBlockedBy("verification");
        return;
      }
      if (isAiAllowanceExhaustedError(error)) {
        setBlockedBy("allowance");
        return;
      }
      toast.error(t("toast-ocr-transaction-error"), { duration: 9000 });
    }
  };

  if (isSubmitLoading) {
    return (
      <div className="flex size-full min-h-80 cursor-pointer flex-col items-center justify-center gap-4 overflow-auto p-4 text-center md:px-px">
        <div className="bg-secondary rounded-full p-6">
          <Spinner size="large" />
        </div>
        <Text>{t("ocr-process-ongoing")}</Text>
      </div>
    );
  }

  return (
    <Form {...methods}>
      <FormContent
        className="w-full flex-row flex-wrap gap-4 px-4 md:px-px"
        onSubmit={handleSubmit(onSubmit)}
        id="add-account-transaction-form"
      >
        {blockedBy ? (
          <div className="basis-full">
            {blockedBy === "verification" ? <EmailVerificationNotice /> : <AiAllowanceNotice />}
          </div>
        ) : null}
        <FormField
          control={control}
          name="files"
          render={({ field }) => (
            <FormItem className="basis-full">
              <FileUploader
                value={field.value}
                onValueChange={(files) => {
                  setValue(field.name, files);
                }}
                accept={{
                  "image/*": [],
                  "application/pdf": [".pdf"],
                }}
                maxFileCount={1}
                maxSize={OCR_UPLOAD_MAX_BYTES}
              />
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={control}
          name="termsAndConditionsAccepted"
          render={({ field }) => (
            <FormItem className="w-full">
              <div className="align-center flex flex-row gap-3">
                <FormControl>
                  <Checkbox
                    id="terms-and-conditions-ocr"
                    defaultChecked={false}
                    checked={field.value}
                    className={cn({
                      "border-destructive-text":
                        errors.termsAndConditionsAccepted,
                    })}
                    onCheckedChange={(value: boolean) =>
                      setValue(field.name, value)
                    }
                  />
                </FormControl>
                <FormLabel>{t("terms-conditions")}</FormLabel>
              </div>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={control}
          name="savePreferences"
          render={({ field }) => (
            <FormItem className="w-full flex-row gap-3">
              <FormControl>
                <Checkbox
                  id="save-preferences-ocr"
                  defaultChecked={false}
                  checked={field.value}
                  className={cn({
                    "border-destructive-text": errors.savePreferences,
                  })}
                  onCheckedChange={(value: boolean) =>
                    setValue(field.name, value)
                  }
                />
              </FormControl>
              <Label htmlFor="save-preferences-ocr">
                {t("save-preferences")}
              </Label>
            </FormItem>
          )}
        />
      </FormContent>
    </Form>
  );
};

export default AccountTransactionOcrContent;
