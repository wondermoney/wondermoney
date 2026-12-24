import { z } from 'zod'

/**
 * Why the server left an import's columns unmatched although AI would have been asked. Both the
 * statement preview and the portfolio column suggestion carry it, and a reason this app does not
 * know reads as none.
 */
export const aiNotUsedReasonSchema = z.enum(['email_verification_required', 'ai_allowance_exhausted']).optional().catch(undefined)

export type AiNotUsedReason = NonNullable<z.infer<typeof aiNotUsedReasonSchema>>
