import type { NextFunction, Request, Response } from 'express';

import { aiDailyLimit, type AllowanceFeature } from '@service/ai/ai-allowance.service';
import { type AiNotUsedReason, isAiAllowedFor } from '@service/ai/ai-availability';
import { aiRequiresVerifiedEmail } from '@service/auth/email-verification-policy';
import { ERROR_CODE, ForbiddenError } from '@utils/errors';

/** Whether this request's account may use the AI features (see `requireVerifiedEmailForAi`). */
function canUseAi(req: Request): boolean {
  return !aiRequiresVerifiedEmail() || req.authUser?.user.emailVerified === true;
}

/**
 * Whether a route that also answers without a model may ask it for this request. `notUsedReason` says
 * what the person can do about a no; there is none when the instance has no provider for `feature`,
 * its daily limit is 0 or the person hid AI, since neither is a model that would otherwise have been asked.
 */
export function modelAccess(req: Request, feature: AllowanceFeature): { allowed: boolean; notUsedReason?: AiNotUsedReason } {
  if (!isAiAllowedFor(req.user, feature) || aiDailyLimit(feature) === 0) return { allowed: false };
  if (!canUseAi(req)) return { allowed: false, notUsedReason: ERROR_CODE.EMAIL_VERIFICATION_REQUIRED };
  return { allowed: true };
}

/**
 * Guards a route that spends money on a model call. When the server requires it
 * (`AI_REQUIRES_VERIFIED_EMAIL`), an account whose email is not verified gets 403
 * `email_verification_required`, which the apps answer with a "verify your email" prompt.
 */
export function requireVerifiedEmailForAi(req: Request, _res: Response, next: NextFunction): void {
  if (canUseAi(req)) {
    next();
    return;
  }
  throw new ForbiddenError('Verify your email address to use this feature.', ERROR_CODE.EMAIL_VERIFICATION_REQUIRED);
}
