"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { SettingsHeading } from "@/components/settings/SettingsSection";
import useCategories from "@/lib/api/category/useCategories";

import { Button } from "../ui/button";
import { DrawerDialog } from "../ui/dialog-responsive";
import { Spinner } from "../ui/Spinner";
import { Text } from "../ui/Typography";
import CategoriesTable from "./CategoriesTable";
import CategoryForm from "./CategoryForm";
import { CategoryWithUI, transformCategoryToUI } from "./types";

const UserCategoriesTable: React.FC = () => {
  const t = useTranslations();
  const [editingCategory, setEditingCategory] = useState<CategoryWithUI | null>(
    null,
  );

  const [formOpen, setFormOpen] = useState(false);

  const { data, isLoading, isFetching, refetch } = useCategories(undefined, {
    select: (data) => {
      if (data.categories.length > 0) {
        return {
          categories: data.categories
            .map((c) => transformCategoryToUI(c))
            .sort((a, b) => {
              // System categories first, custom categories at the bottom
              if (a.isSystemCategory && !b.isSystemCategory) return -1;
              if (!a.isSystemCategory && b.isSystemCategory) return 1;
              return 0;
            }),
        };
      }
      return { categories: [] };
    },
  });

  const handleEditCategory = (category: CategoryWithUI) => {
    setEditingCategory(category);
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingCategory(null);
  };

  const categories = data?.categories;
  const allCategoriesFlattened = useMemo(() => {
    if (!categories) return [];

    return categories.flatMap((c) => [
      {
        name: c.name,
        categoryKey: c.categoryKey,
        textColor: c.textColor,
        bgColor: c.bgColor,
        icon: c.icon,
        isSystemCategory: c.isSystemCategory,
        countsAsSpending: c.countsAsSpending,
        parentCategoryKey: null,
      },
      ...c.subRows.map((subCategory) => ({
        name: subCategory.name,
        categoryKey: subCategory.categoryKey,
        textColor: subCategory.textColor,
        bgColor: subCategory.bgColor,
        icon: subCategory.icon,
        isSystemCategory: subCategory.isSystemCategory,
        countsAsSpending: subCategory.countsAsSpending,
        parentCategoryKey: c.categoryKey,
      })),
    ]);
  }, [categories]);

  if (isLoading) {
    return <Spinner />;
  }
  if (!data) {
    return (
      <div className="flex flex-col items-start gap-3" role="alert">
        <Text variant="mutedText">{t("error-loading-data")}</Text>
        <Button type="button" variant="outline" loading={isFetching} onClick={() => void refetch()}>
          {t("retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SettingsHeading
        title={t("navigation.categories")}
        description={t("categories-description")}
        action={
          <Button type="button" onClick={() => setFormOpen(true)}>
            <Plus className="size-4" aria-hidden="true" />
            {t("add-category")}
          </Button>
        }
      />

      <CategoriesTable
        categories={data.categories}
        onEditCategory={handleEditCategory}
      />

      <DrawerDialog
        open={formOpen}
        onOpenChange={(open) => (open ? setFormOpen(true) : closeForm())}
        title={editingCategory ? t("edit-category") : t("add-category")}
      >
        <CategoryForm
          categories={allCategoriesFlattened}
          editingCategory={
            editingCategory
              ? {
                  name: editingCategory.name,
                  categoryKey: editingCategory.categoryKey,
                  textColor: editingCategory.textColor,
                  bgColor: editingCategory.bgColor,
                  icon: editingCategory.icon,
                  isSystemCategory: editingCategory.isSystemCategory,
                  countsAsSpending: editingCategory.countsAsSpending,
                  parentCategoryKey: editingCategory.parentCategoryKey ?? null,
                }
              : null
          }
          onFormReset={closeForm}
        />
      </DrawerDialog>
    </div>
  );
};

export default UserCategoriesTable;
