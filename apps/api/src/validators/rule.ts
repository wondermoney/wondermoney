import { z } from 'zod';

import { ruleActionsSchema, ruleConditionsSchema, ruleMatchSchema } from '@service/rules/rule-schema';
import { normalizeMerchantName } from '@service/transaction/merchant-normalization';
import { positiveIntId } from '@validators/shared';

const ruleName = z.string().trim().min(1, 'Name is required').max(100);
const ruleIdParams = z.object({ ruleId: positiveIntId });

/**
 * The actions of a rule being saved. A merchant named by name needs something left once
 * normalized to name it by, as a hand-typed transaction's does; the run skips such a name. Only
 * here, not in `ruleActionsSchema`: stored rules are read with that, and a stricter check there
 * would drop a stored rule's other actions with it.
 */
const savedRuleActions = ruleActionsSchema.superRefine((actions, ctx) => {
  actions.forEach((action, index) => {
    if (action.type === 'set_merchant' && action.merchantName !== undefined && !normalizeMerchantName(action.merchantName)) {
      ctx.addIssue({ code: 'custom', message: 'merchantName has no letters, digits or symbols, only spaces and accents', path: [index, 'merchantName'] });
    }
  });
});

export const createRuleRequestSchema = z.object({
  body: z.object({
    actions: savedRuleActions,
    active: z.boolean().default(true),
    conditions: ruleConditionsSchema,
    match: ruleMatchSchema.default('all'),
    name: ruleName,
    stopProcessing: z.boolean().default(false),
  }),
});

export const updateRuleRequestSchema = z.object({
  body: z.object({
    actions: savedRuleActions.optional(),
    active: z.boolean().optional(),
    conditions: ruleConditionsSchema.optional(),
    match: ruleMatchSchema.optional(),
    name: ruleName.optional(),
    stopProcessing: z.boolean().optional(),
  }),
  params: ruleIdParams,
});

/** An unsaved rule to preview: what it matches and does. Other fields (name, active) are ignored. */
export const previewRuleRequestSchema = z.object({
  body: z.object({
    actions: ruleActionsSchema,
    conditions: ruleConditionsSchema,
    limit: z.number().int().min(1).max(100).optional(),
    match: ruleMatchSchema.default('all'),
  }),
});

/**
 * Applying rules to existing transactions. `dryRun` (the default) only counts what would change;
 * `false` starts the run.
 */
const applyRulesBody = z.object({ dryRun: z.boolean().default(true) });

export const applyRuleRequestSchema = z.object({ body: applyRulesBody, params: ruleIdParams });

export const applyAllRulesRequestSchema = z.object({ body: applyRulesBody });

export const deleteRuleRequestSchema = z.object({ params: ruleIdParams });

/** `POST /v1/rule/suggestions/dismiss`: the suggestion's `fingerprint`, as the update response gave it. */
export const dismissRuleSuggestionRequestSchema = z.object({
  body: z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/, 'Not a rule suggestion fingerprint') }),
});

/**
 * `POST /v1/rule/import`: the uploaded file (already parsed, or its JSON text), the mode, and
 * whether this is a dry run. `confirm` acknowledges that replace mode removes the household's
 * existing rules; `createCategories` acknowledges creating the custom categories the file names.
 */
export const importRulesRequestSchema = z.object({
  body: z.object({
    confirm: z.boolean().default(false),
    createCategories: z.boolean().default(false),
    dryRun: z.boolean().default(true),
    file: z.union([z.string(), z.record(z.string(), z.unknown())]),
    mode: z.enum(['append', 'replace']).default('append'),
  }),
});

/** The household's full rule list, in the new run order, each rule once. */
export const reorderRulesRequestSchema = z.object({
  body: z.object({
    ruleIds: z
      .array(positiveIntId)
      .max(1000)
      .refine((keys) => new Set(keys).size === keys.length, { message: 'Each rule may appear only once' }),
  }),
});

export type CreateRuleInput = z.output<typeof createRuleRequestSchema>['body'];
export type UpdateRuleInput = z.output<typeof updateRuleRequestSchema>['body'];
