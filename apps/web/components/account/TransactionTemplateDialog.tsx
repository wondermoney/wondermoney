"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Textarea } from "@/components/ui/textarea";
import { MAX_TEMPLATE_NAME_LENGTH } from "@/lib/account/transaction-template";
import { getApiErrorMessage, isDemoReadOnlyError } from "@/lib/api/errors";
import {
  invalidateTransactionTemplates,
  useCreateTransactionTemplate,
} from "@/lib/api/transaction-template/useTransactionTemplates";
import { parseAmountInput } from "@/lib/utils/number";

/**
 * "New template" from the add form: a template with no transaction behind it. It saves only
 * the shape of the entry; using it later fills the form and never creates anything.
 */
export function TransactionTemplateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const createTemplate = useCreateTransactionTemplate();

  const [name, setName] = useState("");
  const [direction, setDirection] = useState<"in" | "out">("out");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const reset = () => {
    setName("");
    setDirection("out");
    setAmount("");
    setDescription("");
    setNotes("");
    setError(null);
  };

  const close = () => {
    reset();
    onOpenChange(false);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlight.current) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t("transactionTemplates.name-required"));
      return;
    }
    // A template made here belongs to no account yet, so its currency is not known.
    const parsedAmount =
      amount.trim() === "" ? null : parseAmountInput(amount, locale, null);
    if (
      amount.trim() !== "" &&
      (parsedAmount === null ||
        parsedAmount <= 0 ||
        parsedAmount >= 1e14 ||
        Number(parsedAmount.toFixed(4)) !== parsedAmount)
    ) {
      setError(t("transactionTemplates.amount-invalid"));
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      await createTemplate.mutateAsync({
        amount: parsedAmount,
        description: description.trim() || null,
        direction,
        name: trimmedName,
        notes: notes.trim() || null,
      });
      await invalidateTransactionTemplates(queryClient);
      toast.success(t("transactionTemplates.created"), { duration: 9000 });
      close();
    } catch (caught) {
      toast.error(
        isDemoReadOnlyError(caught)
          ? t("demo-read-only-title")
          : (getApiErrorMessage(caught) ?? t("transactionTemplates.save-failed")),
        { duration: 9000 },
      );
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) onOpenChange(true);
      else if (!inFlight.current) close();
    }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("transactionTemplates.new-template")}</DialogTitle>
          <DialogDescription>
            {t("transactionTemplates.new-template-description")}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" id="new-transaction-template-form" onSubmit={submit}>
          <div className="space-y-2">
            <Label htmlFor="template-name">
              {t("transactionTemplates.name")}
            </Label>
            <Input
              id="template-name"
              maxLength={MAX_TEMPLATE_NAME_LENGTH}
              disabled={saving}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("transactionTemplates.name-placeholder")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="template-direction">
              {t("transactionTemplates.direction")}
            </Label>
            <Select
              disabled={saving}
              value={direction}
              onValueChange={(value) =>
                setDirection(value === "in" ? "in" : "out")
              }
            >
              <SelectTrigger id="template-direction">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="out">
                  {t("transactionTemplates.direction-out")}
                </SelectItem>
                <SelectItem value="in">
                  {t("transactionTemplates.direction-in")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="template-amount">
              {t("transactionTemplates.amount")}
            </Label>
            <Input
              id="template-amount"
              inputMode="decimal"
              disabled={saving}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder={t("transactionTemplates.amount-placeholder")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="template-description">
              {t("transactionTemplates.description")}
            </Label>
            <Input
              id="template-description"
              maxLength={500}
              disabled={saving}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="template-notes">
              {t("transactionTemplates.notes")}
            </Label>
            <Textarea
              id="template-notes"
              maxLength={1000}
              disabled={saving}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          {error ? (
            <p className="text-destructive-text text-sm" role="alert">
              {error}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={saving} onClick={close}>
            {t("cancel")}
          </Button>
          <Button
            type="submit"
            form="new-transaction-template-form"
            loading={saving}
          >
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
