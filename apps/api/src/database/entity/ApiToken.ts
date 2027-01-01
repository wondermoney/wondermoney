import type { Rel } from '@mikro-orm/core';
import { Entity, Filter, Index, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';

import { TENANT_FILTER, tenantScopedCond } from '../filters/tenant-filter';

import { Appuser } from './Appuser';
import { Base } from './BaseEntity';
import { Tenant } from './Tenant';

/**
 * The scopes a personal API token can carry.
 *
 * `read` allows GET/HEAD on the data routes in `@middleware/api-token-policy`.
 * `write` allows create/update on transactions, accounts, categories, budgets and goals,
 * and implies `read` on those same routes: a script that writes a transaction almost always
 * needs to read it back. Neither scope can delete anything.
 * `calendar:read` reaches only the read-only ICS feed (`GET /v1/calendar/bills.ics`), where the
 * token travels in the query because calendar apps cannot send an Authorization header. It is
 * issued by the calendar-link endpoints, never picked by hand, and grants nothing on the bearer
 * routes.
 * `mcp:read` reaches only the read-only MCP server (`POST /v1/mcp`), where an MCP client sends
 * the token as a bearer. It grants nothing on the ordinary data routes, and `read` grants
 * nothing on `/v1/mcp`: the two surfaces are separate credentials on purpose.
 * `mcp:propose` reaches the MCP server's `propose_*` tools, which draft a change (a category, the
 * reviewed flag, a note) for the person to confirm in the app. It cannot apply one: no token can.
 * Without `mcp:read` it reads nothing either: a proposal comes back without its preview.
 */
export const API_TOKEN_SCOPES = ['read', 'write', 'calendar:read', 'mcp:read', 'mcp:propose'] as const;
export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

/** The scopes a person may choose when creating a general-purpose token. */
export const API_TOKEN_CREATABLE_SCOPES = ['read', 'write', 'mcp:read', 'mcp:propose'] as const;

/**
 * A personal access token for scripts, spreadsheets, dashboards and AI tools.
 *
 * Only the SHA-256 hash of the token is stored. The plain token is returned once, at
 * creation, and never persisted or logged. `prefix` is the display fragment
 * (`wm_pat_` plus the first eight random characters) shown in the settings list.
 */
@Entity()
@Filter({ args: false, cond: tenantScopedCond, default: true, name: TENANT_FILTER })
@Index({ properties: ['appuserKey'] })
@Index({ properties: ['tenantKey'] })
export class ApiToken extends Base {
  @PrimaryKey()
  apiTokenKey!: number;

  @ManyToOne({ cascade: [], entity: () => Appuser, fieldName: 'appuser_key' })
  appuserKey!: Rel<Appuser>;

  @Property({ length: 80 })
  name!: string;

  @ManyToOne({ cascade: [], entity: () => Tenant, fieldName: 'tenant_key' })
  tenantKey!: Rel<Tenant>;

  /** `wm_pat_` plus the first eight characters of the random part, for the settings list. */
  @Property({ length: 32 })
  prefix!: string;

  /** SHA-256 hex digest of the full token. The plain token is never stored. */
  @Property({ columnType: 'timestamptz' })
  expiresAt!: Date;

  @Property({ columnType: 'timestamptz', nullable: true })
  lastUsedAt?: Date;

  @Property({ length: 64, nullable: true })
  lastUsedIp?: string;

  @Property({ columnType: 'timestamptz', nullable: true })
  revokedAt?: Date;

  @Property({ columnType: 'jsonb', type: 'json' })
  scopes: ApiTokenScope[] = [];

  @Property({ length: 64 })
  @Unique()
  secretHash!: string;

  /** Set once the provider accepted the seven-day expiry reminder, or may have, so the daily job does not repeat it. */
  @Property({ columnType: 'timestamptz', nullable: true })
  reminderSentAt?: Date;

  /** Set when the provider permanently rejected the reminder (a bad address, say): it is not retried. */
  @Property({ columnType: 'timestamptz', nullable: true })
  reminderRejectedAt?: Date;
}
