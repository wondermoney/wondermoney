"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useFormContext } from "react-hook-form";

import { Button } from "@/components/ui/button";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";

import { Input } from "../ui/input";

/** An optional note on money for a goal, closed until asked for so that an amount alone stays quick. */
export function GoalNoteField() {
  const t = useTranslations("goals");
  const { control } = useFormContext<{ amount: number | string; note: string }>();
  const [isOpen, setIsOpen] = useState(false);

  if (!isOpen)
    return (
      <Button
        type="button"
        variant="link"
        className="min-h-11 px-0"
        onClick={() => setIsOpen(true)}
      >
        {t("add-note")}
      </Button>
    );
  return (
    <FormField
      control={control}
      name="note"
      render={({ field }) => (
        <FormItem>
          <FormLabel>{t("note")}</FormLabel>
          <FormControl>
            <Input {...field} autoComplete="off" autoFocus maxLength={200} />
          </FormControl>
          <FormDescription>{t("note-readers")}</FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
