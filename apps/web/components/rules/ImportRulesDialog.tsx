"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Colon } from "@/components/ui/Marks";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import { Text } from "@/components/ui/Typography";
import {
  getReachedRuleLimit,
  isDemoReadOnlyError,
  isHouseholdReadOnlyError,
} from "@/lib/api/errors";
import {
  importRules,
  MAX_RULES_PER_HOUSEHOLD,
  type RuleImportMode,
  useImportRules,
} from "@/lib/api/rule/useRules";
import { rulesImportRefusal } from "@/lib/rules/rules-import-refusal";

/** Mirrors the API's limit, so an oversized file is refused before it is sent. */
export const MAX_RULES_FILE_BYTES = 1024 * 1024;

/** `File.text()` is not available in every browser/jsdom build; `FileReader` is. */
function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsText(file);
  });
}

/**
 * Import a `wondermoney-rules` file: choose it, see what the dry run would do
 * (creations, duplicates and unresolved references), then confirm. Nothing is
 * written until the confirm button; replace mode says how many rules it removes.
 */
export function ImportRulesDialog({
  open,
  onOpenChange,
  onImported,
  ruleCount,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
  /** How many rules the household has, so the review can tell when a file takes it past its limit. */
  ruleCount: number;
}) {
  const t = useTranslations("rules.import");
  const tRoot = useTranslations();
  const commit = useImportRules();
  const fileRead = useRef(0);
  const commitInFlight = useRef(false);

  const [file, setFile] = useState<{ name: string; value: unknown } | null>(
    null,
  );
  const [fileError, setFileError] = useState<string | null>(null);
  const [mode, setMode] = useState<RuleImportMode>("append");
  const [createCategories, setCreateCategories] = useState(false);
  const [committing, setCommitting] = useState(false);

  // The dry run is a read: keyed on the file and the choices, it re-runs when
  // either changes, and nothing is written.
  const dryRun = useQuery({
    queryKey: [
      "rules",
      "import-dry-run",
      file?.value ?? null,
      mode,
      createCategories,
    ],
    queryFn: () => {
      if (!file) throw new Error("No rules file chosen");
      return importRules({
        createCategories,
        dryRun: true,
        file: file.value,
        mode,
      });
    },
    enabled: open && file !== null && !committing,
    gcTime: 0,
    retry: false,
  });

  const plan = dryRun.isSuccess ? dryRun.data : null;
  const planning = dryRun.isFetching;
  const refusalText = (cause: unknown) => {
    const refusal = rulesImportRefusal(cause);
    return refusal ? t(refusal.key, refusal.values) : undefined;
  };
  const reviewErrorText = (cause: unknown) => {
    if (isDemoReadOnlyError(cause)) return tRoot("demo-read-only-description");
    if (isHouseholdReadOnlyError(cause))
      return tRoot("household.readOnly.description");
    return refusalText(cause) ?? t("review-error");
  };
  // Replacing drops the rules already here, so deleting some would not help.
  const limitText = (max: number) =>
    t(mode === "replace" ? "limit-reached-replace" : "limit-reached", { max });
  const pastLimit =
    plan !== null &&
    plan.creates.length > 0 &&
    (mode === "replace" ? 0 : ruleCount) + plan.creates.length >
      MAX_RULES_PER_HOUSEHOLD;
  const error =
    fileError ??
    (dryRun.error
      ? reviewErrorText(dryRun.error)
      : pastLimit
        ? limitText(MAX_RULES_PER_HOUSEHOLD)
        : null);

  const reset = () => {
    fileRead.current += 1;
    setFile(null);
    setFileError(null);
    setMode("append");
    setCreateCategories(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (commitInFlight.current) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const onFile = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    if (commitInFlight.current) return;
    const selected = event.target.files?.[0];
    const read = ++fileRead.current;
    setFile(null);
    setFileError(null);
    setCreateCategories(false);
    if (!selected) return;

    if (selected.size > MAX_RULES_FILE_BYTES) {
      setFileError(t("file-too-large"));
      return;
    }
    try {
      const value: unknown = JSON.parse(await readFileText(selected));
      if (read !== fileRead.current) return;
      if (value !== null && typeof value === "object" && !Array.isArray(value))
        setFile({ name: selected.name, value });
      else setFileError(t("file-invalid"));
    } catch {
      if (read === fileRead.current) setFileError(t("file-invalid"));
    }
  };

  const canConfirm =
    open &&
    plan !== null &&
    !planning &&
    plan.creates.length > 0 &&
    !pastLimit &&
    !committing;

  const onConfirm = async (): Promise<void> => {
    if (!file || !canConfirm || commitInFlight.current) return;
    commitInFlight.current = true;
    setCommitting(true);
    try {
      const result = await commit.mutateAsync({
        confirm: mode === "replace",
        createCategories,
        dryRun: false,
        file: file.value,
        mode,
      });
      toast.success(t("done", { count: result.imported }));
      onImported();
      reset();
      onOpenChange(false);
    } catch (cause) {
      if (isDemoReadOnlyError(cause)) {
        toast.error(tRoot("demo-read-only-title"), {
          description: tRoot("demo-read-only-description"),
        });
        return;
      }
      // `HouseholdReadOnlyNotifier` explains it.
      if (isHouseholdReadOnlyError(cause)) return;
      const max = getReachedRuleLimit(cause);
      toast.error(t("error"), {
        description: max ? limitText(max) : refusalText(cause),
      });
    } finally {
      commitInFlight.current = false;
      setCommitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="rules-import-file">{t("file-label")}</Label>
            <Input
              id="rules-import-file"
              type="file"
              accept=".json,application/json"
              disabled={committing}
              onChange={(event) => void onFile(event)}
            />
            <Text variant="mutedText" className="text-xs">
              {t("file-hint")}
            </Text>
          </div>

          <div className="space-y-2">
            <Label htmlFor="rules-import-mode">{t("mode-label")}</Label>
            <Select
              value={mode}
              disabled={committing}
              onValueChange={(value) => setMode(value as RuleImportMode)}
            >
              <SelectTrigger id="rules-import-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="append">{t("mode-append")}</SelectItem>
                <SelectItem value="replace">{t("mode-replace")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {mode === "replace" && plan ? (
            <Text
              as="p"
              role="alert"
              className="text-warning-text text-sm"
            >
              {t("replace-warning", { count: plan.removed })}
            </Text>
          ) : null}

          {planning ? (
            <p className="flex items-center gap-2 text-sm">
              <Spinner />
              {t("reviewing")}
            </p>
          ) : null}

          {error ? (
            <Text
              as="p"
              role="alert"
              className="text-destructive-text text-sm"
            >
              {error}
            </Text>
          ) : null}

          {plan && !planning ? (
            <div className="space-y-2">
              <Text className="text-sm font-medium">{t("summary-title")}</Text>
              <ul className="space-y-1 text-sm">
                <li>{t("creates", { count: plan.creates.length })}</li>
                {plan.duplicates.length > 0 ? (
                  <li className="text-muted-foreground">
                    {t("duplicates", { count: plan.duplicates.length })}
                  </li>
                ) : null}
                {plan.unresolved.length > 0 ? (
                  <li>
                    {t("unresolved", { count: plan.unresolved.length })}
                    <ul className="text-muted-foreground mt-1 max-h-40 space-y-0.5 overflow-y-auto text-xs">
                      {plan.unresolved.map((item, index) => (
                        <li
                          key={`${item.ruleName}-${item.kind}-${item.reference}-${index}`}
                        >
                          {t(`kind.${item.kind}`)}<Colon /> {item.reference} —{" "}
                          {item.ruleName}
                        </li>
                      ))}
                    </ul>
                  </li>
                ) : null}
              </ul>
              {plan.unresolved.length > 0 ? (
                <Text variant="mutedText" className="text-xs">
                  {t("unresolved-hint")}
                </Text>
              ) : null}
              {plan.categoriesToCreate.length > 0 ? (
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="rules-import-create-categories"
                    checked={createCategories}
                  disabled={committing}
                    onCheckedChange={(checked) =>
                      setCreateCategories(checked === true)
                    }
                  />
                  <Label
                    htmlFor="rules-import-create-categories"
                    className="text-sm font-normal"
                  >
                    {t("create-categories", {
                      names: plan.categoriesToCreate.join(", "),
                    })}
                  </Label>
                </div>
              ) : null}
              {plan.creates.length === 0 &&
              plan.duplicates.length === 0 &&
              plan.unresolved.length === 0 ? (
                <Text variant="mutedText" className="text-sm">
                  {t("nothing")}
                </Text>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            disabled={committing}
            onClick={() => handleOpenChange(false)}
          >
            {tRoot("cancel")}
          </Button>
          <Button
            type="button"
            loading={committing}
            disabled={!canConfirm}
            onClick={() => void onConfirm()}
          >
            {mode === "replace"
              ? t("replace", { count: plan?.creates.length ?? 0 })
              : t("confirm", { count: plan?.creates.length ?? 0 })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
