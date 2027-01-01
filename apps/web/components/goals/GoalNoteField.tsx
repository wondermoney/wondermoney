"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useFormContext } from "react-hook-form";
import { z } from "zod";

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

/** What the API takes, once the spaces around the note are gone. */
export const GOAL_NOTE_MAX_LENGTH = 200;

/** A note that is too long is kept as typed and refused, never cut: a pasted one would lose its end unseen. */
export const useGoalNoteSchema = () => {
  const t = useTranslations("goals");
  return z
    .string()
    .trim()
    .max(GOAL_NOTE_MAX_LENGTH, {
      error: ({ input }) =>
        t("note-too-long", {
          count: String(input).length,
          max: GOAL_NOTE_MAX_LENGTH,
        }),
    });
};

/** An optional note on money for a goal, closed until asked for so that an amount alone stays quick. */
export function GoalNoteField() {
  const t = useTranslations("goals");
  const { control, trigger } = useFormContext<{ amount: number | string; note: string }>();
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
            <Input
              {...field}
              autoComplete="off"
              autoFocus
              onChange={(event) => {
                field.onChange(event);
                void trigger("note");
              }}
            />
          </FormControl>
          <FormDescription>{t("note-readers")}</FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
