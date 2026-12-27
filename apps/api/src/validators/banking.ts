import { z } from 'zod';

import { EnableBankingReturnTo } from '@app/types/enable-banking-return-to';
import { canonicalUuidV4, positiveIntId } from '@validators/shared';

export const startBankConnectionRequestSchema = z.object({
  /**
   * Absent from mobile builds released before the field existed, and from the deprecated GET. Sent
   * by every current client: the connection the person pressed Reconnect on, or null for a new
   * connection.
   */
  body: z.object({
    reconnectConnectionId: positiveIntId.nullable().optional(),
  }).optional(),
  params: z.object({
    bankId: z.string(),
  }),
  query: z.object({
    /** Ignored. Sent by older mobile builds. */
    redirectPage: z.string().optional().default('accounts'),
    /** The client to send the browser back to after consent; anything else means the web app. */
    returnTo: z.enum(EnableBankingReturnTo).optional().catch(undefined),
  }),
});

export const bankListByCountryRequestSchema = z.object({
  query: z.object({
    country: z.string().optional(),
  }),
});

export const bankSyncStatusRequestSchema = z.object({
  params: z.object({
    incidentId: canonicalUuidV4,
  }),
});

export const bankConnectionSyncsRequestSchema = z.object({
  params: z.object({
    connectionId: positiveIntId,
  }),
});

export const completeLegacyBankMigrationRequestSchema = bankConnectionSyncsRequestSchema.extend({
  body: z.object({
    decisions: z.array(z.discriminatedUnion('action', [
      z.object({ accountKey: z.number().int().positive(), action: z.literal('link'), candidate: z.number().int().nonnegative(), historyThrough: z.iso.date().nullable() }),
      z.object({ action: z.literal('add'), candidate: z.number().int().nonnegative() }),
      z.object({ action: z.literal('skip'), candidate: z.number().int().nonnegative() }),
    ])).min(1),
  }),
});

export const unlinkRequisitionRequestSchema = z.object({
  params: z.object({
    requisitionId: positiveIntId,
  }),
  query: z.object({
    // Opt-in: released mobile apps reject a JSON body from this route.
    reportConsent: z.literal('true').optional(),
  }).optional(),
});

/**
 * A SimpleFIN setup token: base64 of a claim URL. Bounded so a pasted novel is refused before
 * any decoding; the content is checked by the SimpleFIN URL guard.
 */
export const connectSimplefinRequestSchema = z.object({
  body: z.object({
    setupToken: z.string().trim().min(1).max(4096),
  }),
});

export const simplefinConnectionRequestSchema = z.object({
  params: z.object({
    connectionId: positiveIntId,
  }),
});

/**
 * The person's answer to a Reconnect's question about a card it could not match: the same card as one
 * of the look-alikes it listed (`accountKey`), a different card, added as a new account, or dismissed,
 * adding nothing.
 */
export const answerReconnectCardQuestionRequestSchema = z.object({
  body: z.discriminatedUnion('choice', [
    z.object({ accountKey: positiveIntId, choice: z.literal('same_card') }),
    z.object({ choice: z.literal('different') }),
    z.object({ choice: z.literal('dismiss') }),
  ]),
  params: z.object({
    questionId: positiveIntId,
  }),
});

/**
 * The person's choice for an account their bank link found already in the household: use the
 * existing account, or add their own copy of it.
 */
export const decideExistingAccountOfferRequestSchema = z.object({
  body: z.object({
    choice: z.enum(['use_existing', 'add_separate']),
  }),
  params: z.object({
    offerId: positiveIntId,
  }),
});
