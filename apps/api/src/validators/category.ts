import { z } from 'zod';

import { positiveIntId } from '@validators/shared';

/** `#rrggbb` hex colour, matching what web/mobile send and `pickTextColorBasedOnBgColorAdvanced` expects. */
export const categoryColor = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, 'Color must be a #rrggbb hex value');

const categoryName = z.string().trim().min(1, 'Name is required').max(255);

export const createCategoryRequestSchema = z.object({
  body: z.object({
    color: categoryColor.optional(),
    /** Omitted: the parent's flag for a child category, else on. */
    countsAsSpending: z.boolean().optional(),
    icon: z.string().optional(),
    name: categoryName,
    parentCategoryKey: z
      .string()
      .optional()
      .transform((value, ctx) => {
        if (!value) return undefined;
        const id = positiveIntId.safeParse(value);
        if (id.success) return id.data;
        ctx.addIssue({ code: 'custom', message: 'Must be a positive integer' });
        return z.NEVER;
      }),
  }),
});

export const updateCategoryRequestSchema = z.object({
  body: z.object({
    color: categoryColor.optional(),
    countsAsSpending: z.boolean().optional(),
    icon: z.string().optional(),
    name: categoryName.optional(),
  }),
  params: z.object({
    categoryId: positiveIntId,
  }),
});

export const deleteCategoryRequestSchema = z.object({
  params: z.object({
    categoryId: positiveIntId,
  }),
});
