"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { distance } from "fastest-levenshtein";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useEffectEvent, useMemo } from "react";
import { HexColorPicker } from "react-colorful";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/Form";
import { Colon } from "@/components/ui/Marks";
import { Category as CategoryType } from "@/lib/api/category/useCategories";
import useCreateCategory from "@/lib/api/category/useCreateCategory";
import useEditCategory from "@/lib/api/category/useEditCategory";
import { isSaveUnconfirmedError } from "@/lib/api/errors";
import {
  countsAsSpending as categoryCountsAsSpending,
  getCategoryTranslationKey,
  isIncomeCategory,
} from "@/lib/utils/categories";
import { invalidateCategories } from "@/lib/utils/queryInvalidation";
import { changesFrom, useSavedValue } from "@/lib/utils/useSavedValue";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/Select";
import { Switch } from "../ui/switch";
import CategoryIconPicker from "./CategoryIconPicker";

const CATEGORY_NAME_MAX = 255;

const categoryFormSchema = (t: ReturnType<typeof useTranslations>) =>
  z.object({
    name: z
      .string()
      .trim()
      .min(1, t("category-name-required"))
      .max(CATEGORY_NAME_MAX, t("category-name-too-long", { max: CATEGORY_NAME_MAX })),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, t("invalid-color-format")),
    icon: z.string().optional(),
    parentCategoryKey: z.string().nullable(),
    countsAsSpending: z.boolean(),
  });

type CategoryFormData = z.infer<ReturnType<typeof categoryFormSchema>>;

// Generate a random hex color
const generateRandomColor = (): string => {
  const letters = "0123456789ABCDEF";
  let color = "#";
  for (let i = 0; i < 6; i++) {
    color += letters[Math.floor(Math.random() * 16)];
  }
  return color;
};

/** What an edit can change. */
type SavedCategory = Pick<
  CategoryFormData,
  "color" | "countsAsSpending" | "icon" | "name"
>;
const savedCategory = (category: CategoryType): SavedCategory => ({
  name: category.name,
  color: category.bgColor,
  icon: category.icon || "",
  countsAsSpending: category.countsAsSpending !== false,
});

/** A category as the form sees it: flattened, with its parent's key. */
type FormCategory = CategoryType & { parentCategoryKey?: number | null };

interface CategoryFormProps {
  categories: FormCategory[];
  editingCategory?: FormCategory | null;
  onFormReset?: () => void;
}

const CategoryForm: React.FC<CategoryFormProps> = ({
  categories,
  editingCategory,
  onFormReset,
}) => {
  const queryClient = useQueryClient();
  const t = useTranslations();
  const useCreateCategoryMutation = useCreateCategory();
  const useEditCategoryMutation = useEditCategory();

  const isEditing = !!editingCategory;

  const methods = useForm({
    resolver: zodResolver(categoryFormSchema(t)),
    defaultValues: {
      color: generateRandomColor(),
      name: "",
      icon: "",
      parentCategoryKey: null,
      countsAsSpending: true,
    },
  });

  const {
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
    setError,
  } = methods;

  // Watch for changes to detect duplicates
  const watchedName = useWatch({ control: methods.control, name: "name" });
  const watchedColor = useWatch({ control: methods.control, name: "color" });
  const watchedParentKey = useWatch({
    control: methods.control,
    name: "parentCategoryKey",
  });

  // A category under a parent that doesn't count as spending never counts
  // either, so its own switch is shown off and locked.
  const parentCategory = useMemo(() => {
    const parentKey = isEditing
      ? editingCategory?.parentCategoryKey
      : watchedParentKey
        ? Number(watchedParentKey)
        : null;
    if (parentKey == null) return null;
    return categories.find((c) => c.categoryKey === parentKey) ?? null;
  }, [categories, editingCategory, isEditing, watchedParentKey]);
  const parentExcludesSpending = !categoryCountsAsSpending(parentCategory);
  // Income always counts in the cash flow, so it has no switch.
  const isIncome = isIncomeCategory(
    isEditing ? editingCategory : null,
    parentCategory,
  );

  // Categories are already flattened, so we can use them directly
  const allCategories = categories;

  // Check for existing category with same or similar name
  const nameCheck = useMemo(() => {
    if (!watchedName || watchedName.trim() === "")
      return { isDuplicate: false, isSimilar: false };

    const trimmedName = watchedName.trim();
    let isDuplicate = false;
    let isSimilar = false;

    allCategories.forEach((category) => {
      if (isEditing && category.categoryKey === editingCategory?.categoryKey) {
        return; // Don't consider the category being edited as a duplicate
      }

      // Exact match
      if (category.name === trimmedName) {
        isDuplicate = true;
        return;
      }

      // Fuzzy match (similar names with small edit distance)
      const editDistance = distance(
        category.name.toLowerCase(),
        trimmedName.toLowerCase(),
      );
      const similarity =
        editDistance / Math.max(category.name.length, trimmedName.length);

      // Consider it similar if edit distance is <= 2 and similarity ratio < 0.3
      if (editDistance <= 2 && similarity < 0.3 && category.name.length > 2) {
        isSimilar = true;
      }
    });

    return { isDuplicate, isSimilar };
  }, [allCategories, watchedName, isEditing, editingCategory]);

  // Check for existing category with same color
  const isDuplicateColor = useMemo(() => {
    if (!watchedColor) return false;

    return allCategories.some((category) => {
      if (isEditing && category.categoryKey === editingCategory?.categoryKey) {
        return false; // Don't consider the category being edited as a duplicate
      }
      return category.bgColor === watchedColor;
    });
  }, [allCategories, watchedColor, isEditing, editingCategory]);

  const saved = useSavedValue<SavedCategory | null>(null);
  const openSaved = useEffectEvent(saved.open);
  // Update form when editing category changes
  useEffect(() => {
    openSaved(editingCategory ? savedCategory(editingCategory) : null);
    if (editingCategory) {
      reset({
        ...savedCategory(editingCategory),
        parentCategoryKey: null, // Category edits cannot change the parent.
      });
    } else {
      reset({
        color: generateRandomColor(),
        name: "",
        icon: "",
        parentCategoryKey: null,
        countsAsSpending: true,
      });
    }
  }, [editingCategory, reset]);

  const onSubmit = useCallback(
    async (data: CategoryFormData) => {
      try {
        if (isEditing && editingCategory) {
          const next: SavedCategory = {
            name: data.name,
            color: data.color,
            icon: data.icon ?? "",
            countsAsSpending: data.countsAsSpending,
          };
          // Only what the person changed is sent (`useSavedValue`).
          const { countsAsSpending, ...changes } = changesFrom(saved.known, next);
          const body = {
            ...changes,
            ...(countsAsSpending !== undefined &&
              !parentExcludesSpending && { countsAsSpending }),
          };
          if (Object.keys(body).length > 0) {
            await saved.save(next, () =>
              useEditCategoryMutation.mutateAsync({
                categoryKey: editingCategory.categoryKey,
                ...body,
              }),
            );
            toast.success(t("toast-update-category-success"));
          }
        } else {
          await useCreateCategoryMutation.mutateAsync({
            name: data.name,
            color: data.color,
            icon: data.icon,
            parentCategoryKey: data.parentCategoryKey ?? undefined,
            countsAsSpending: parentExcludesSpending
              ? false
              : data.countsAsSpending,
          });
          toast.success(t("toast-create-category-success"));
        }

        await invalidateCategories(queryClient);

        reset({
          color: generateRandomColor(),
          name: "",
          icon: "",
          parentCategoryKey: null,
          countsAsSpending: true,
        });

        onFormReset?.();
      } catch (error) {
        if (isSaveUnconfirmedError(error)) return;
        setError("root.server", {
          message: t(isEditing ? "toast-update-category-error" : "toast-create-category-error"),
        });
      }
    },
    [
      isEditing,
      editingCategory,
      useEditCategoryMutation,
      useCreateCategoryMutation,
      queryClient,
      reset,
      setError,
      onFormReset,
      parentExcludesSpending,
      saved,
      t,
    ],
  );

  const handleCancel = useCallback(() => {
    reset({
      color: generateRandomColor(),
      name: "",
      icon: "",
      parentCategoryKey: null,
      countsAsSpending: true,
    });
    onFormReset?.();
  }, [reset, onFormReset]);

  return (
    <div className="space-y-4">
      {isEditing && (
        <div className="rounded-md p-3">
          <p className="text-info-text text-sm">
            {t("editing-category")}<Colon /> <strong>{editingCategory.name}</strong>
          </p>
        </div>
      )}

      <Form {...methods}>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <FormField
              control={methods.control}
              name="color"
              render={({ field: { onChange, value } }) => (
                <FormItem>
                  <FormLabel className="font-semibold" required>
                    {t("color")}
                  </FormLabel>
                  <FormControl>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="input"
                          className="w-full justify-start"
                          type="button"
                        >
                          <div
                            className="size-4 rounded-full border"
                            style={{ backgroundColor: value }}
                          />
                          {value}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-64">
                        <HexColorPicker
                          color={value || ""}
                          onChange={onChange}
                        />
                        <div className="mt-2">
                          <Input
                            value={value || ""}
                            onChange={(e) => onChange(e.target.value)}
                            placeholder="#000000"
                            className="text-center"
                          />
                        </div>
                      </PopoverContent>
                    </Popover>
                  </FormControl>
                  {isDuplicateColor && (
                    <div className="text-warning-text flex items-center gap-1 text-sm">
                      <TriangleAlert className="size-4" />
                      {t("color-already-in-use")}
                    </div>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={methods.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="font-semibold" required>
                    {t("name")}
                  </FormLabel>
                  <FormControl>
                    <Input type="text" maxLength={CATEGORY_NAME_MAX} placeholder={t("name")} {...field} />
                  </FormControl>
                  {nameCheck.isDuplicate && (
                    <div className="text-warning-text flex items-center gap-1 text-sm">
                      <TriangleAlert className="size-4" />
                      {t("name-already-in-use")}
                    </div>
                  )}
                  {!nameCheck.isDuplicate && nameCheck.isSimilar && (
                    <div className="text-warning-text flex items-center gap-1 text-sm">
                      <TriangleAlert className="size-4" />
                      {t("similar-name-exists")}
                    </div>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={methods.control}
              name="icon"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="font-semibold" required>
                    {t("icon")}
                  </FormLabel>
                  <FormControl>
                    <CategoryIconPicker
                      selectedIcon={field.value}
                      onIconSelect={field.onChange}
                      color={watchedColor}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {!isEditing && <FormField
              control={methods.control}
              name="parentCategoryKey"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="font-semibold">
                    {t("parent-category")}
                  </FormLabel>
                  <Select
                    value={field.value ?? "none"}
                    onValueChange={(value) =>
                      field.onChange(value === "none" ? null : value)
                    }
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder={t("none")} />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="none">{t("none")}</SelectItem>
                      {categories
                        .filter((c) => c.parentCategoryKey == null)
                        .map((c) => (
                          <SelectItem
                            key={c.categoryKey}
                            value={c.categoryKey.toString()}
                          >
                            <div className="flex items-center gap-2">
                              <div
                                className="size-3 rounded-full"
                                style={{ backgroundColor: c.bgColor }}
                              />
                              {c.isSystemCategory
                                ? t(getCategoryTranslationKey(c.name))
                                : c.name}
                            </div>
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />}
          </div>

          {!isIncome && (
            <FormField
              control={methods.control}
              name="countsAsSpending"
              render={({ field }) => (
                <FormItem className="flex flex-row items-start gap-3">
                  <FormControl>
                    <Switch
                      checked={parentExcludesSpending ? false : field.value}
                      onCheckedChange={field.onChange}
                      disabled={parentExcludesSpending}
                    />
                  </FormControl>
                  <div className="space-y-1">
                    <FormLabel className="font-semibold">
                      {t("counts-as-spending")}
                    </FormLabel>
                    <p className="text-muted-foreground text-sm">
                      {parentExcludesSpending
                        ? t("counts-as-spending-parent-off")
                        : t("counts-as-spending-description")}
                    </p>
                  </div>
                </FormItem>
              )}
            />
          )}

          {errors.root?.server?.message ? (
            <p role="alert" className="text-destructive-text text-sm">
              {errors.root.server.message}
            </p>
          ) : null}
          <div className="flex gap-2 pt-2">
            <Button
              type="submit"
              loading={isSubmitting}
              disabled={isSubmitting}
              className="flex-1 md:flex-none"
            >
              {isEditing ? t("update") : t("create")}
            </Button>

            {isEditing && (
              <Button
                type="button"
                variant="outline"
                onClick={handleCancel}
                className="flex-1 md:flex-none"
              >
                {t("cancel")}
              </Button>
            )}
          </div>
        </form>
      </Form>
    </div>
  );
};

export default CategoryForm;
