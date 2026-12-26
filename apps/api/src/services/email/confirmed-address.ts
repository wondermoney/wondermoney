import { aiRequiresVerifiedEmail } from '@service/auth/email-verification-policy';

/**
 * SQL: on a server that asks people to confirm their address (`aiRequiresVerifiedEmail`), the login
 * behind the person `a` has confirmed it. Empty on any other server.
 */
export const confirmedAddressSql = (env: NodeJS.ProcessEnv): string => aiRequiresVerifiedEmail(env)
  ? 'and exists (select 1 from "better_auth"."user" "u" where "u"."id" = "a"."external_user_id" and "u"."emailVerified" = true)'
  : '';
