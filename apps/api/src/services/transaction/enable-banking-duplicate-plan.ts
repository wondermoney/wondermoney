import { counterpartyFromText, namedInText, namesAgree } from './pending-posted-match.service';

/**
 * Which stored Enable Banking rows are copies of one transaction: the plan of the duplicate repair
 * (`enable-banking-duplicate-repair.service.ts`). Pure: it reads the rows of one account and decides.
 *
 * Before the sync keyed rows on `entry_reference` or their content (never on `transaction_id`, which
 * Enable Banking says may change between fetches), each new `transaction_id` stored the transaction
 * again. Three shapes were left behind on an account:
 *
 * - a pending stored once per `transaction_id`, beside its booked version (`pending_per_transaction_id`);
 * - a booked row stored twice under two ids (`booked_twice`);
 * - a booked row beside its pending, which was never promoted into it (`booked_beside_pending`).
 *
 * Rows are compared only within one account and among its live PENDING and BOOKED rows (an EXPIRED row
 * counts nowhere). Copies have the same settlement currency and the same signed amount the bank sent
 * (a person's edit aside), and name the same merchant or description (`namesAgree`), or a pending stored
 * under the bank's text names the booked row's merchant in it (`counterpartyFromText`), as the sync's
 * pending↔booked match reads them.
 *
 * Two rows of one status are copies only when they are dated the same day and nothing says they are two
 * purchases: both keyed on their own `entry_reference`, both keyed on one content hash under different
 * occurrence numbers (the sync numbers identical rows of one fetch), or written by one sync run (created
 * or refreshed within {@link SEEN_TOGETHER_MS}: the bank listed both). Two rows keyed on two different
 * content hashes may be either (a hash of the account's earlier identity, or a remittance line that
 * differs), so they are left for a person to look at.
 *
 * A pending is a copy of a booked row dated the same day or up to {@link PENDING_WINDOW_DAYS} after it,
 * never before it (a later pending is a new purchase). Each pending day attaches to one booked
 * transaction and each booked transaction to one pending day; anything else is ambiguous and left for
 * a look. Same-day pendings may be several copies of one transaction. A pending a sync wrote in the
 * fetch that booked the booked row (`bookedAt`) or a later one was listed by the bank beside it: most
 * likely a second purchase like the first (Tuesday's coffee still pending beside Monday's, booked), so
 * it is left for a look, never merged (`listedBeside`). A pending of the same merchant whose booked
 * version may have settled at another amount (within the sync's loose margin) is listed for a look too.
 *
 * The kept row is the one a person touched (any edit, category, note, split, tag or link; `touches`). With
 * none, the booked row the sync keys most stably: on its `entry_reference`, else on its content hash,
 * else on a legacy `transaction_id`; then the one the sync refreshed last; then the oldest. The kept row
 * takes that row's identity (`identityFrom`). Marking a row reviewed or hidden adds nothing to keep, so it
 * decides nothing (`STATE_TOUCHES`): a person who hid a copy, or marked every row of the inbox reviewed,
 * did not choose that row. Two touched rows, or a kept row that is hidden beside a
 * visible copy, are left for a look: merging would drop a person's work or hide the transaction.
 */

export interface DuplicateCandidate {
  /** The settlement amount the bank sent, signed, in the settlement currency (a person's edit aside). */
  amount: number;
  currencyCode: string;
  /** The row's date as a UTC day, `YYYY-MM-DD`. */
  day: string;
  description?: null | string;
  enableBankingTransactionId: string;
  /** Stored Enable Banking `entry_reference` when present (distinct from `transaction_id`, even when a bank sends the same string for both). */
  entryReference?: null | string;
  externalTransactionId?: null | string;
  hidden: boolean;
  merchant?: null | string;
  /** A booked row: when it became booked (created as booked, or promoted from its pending), in ms. */
  bookedAt?: number;
  status: 'BOOKED' | 'PENDING';
  /** When a sync wrote the row (created it, refreshed it), in ms. */
  syncedAt: number[];
  /** What a person did to the row, empty when nothing (labels for the report). */
  touches: string[];
  transactionKey: number;
  /** When the row last changed, in ms. */
  updatedAt: number;
}
export type DuplicateIdKind = 'content_hash' | 'entry_reference' | 'transaction_id';
export interface DuplicateMerge {
  /** The row whose sync identity the kept row ends with: the booked row the sync keys most stably. */
  identityFrom: number;
  keep: number;
  remove: number[];
  shape: DuplicateShape;
}

export interface DuplicatePlan {
  merges: DuplicateMerge[];
  review: DuplicateReview[];
}

export interface DuplicateReview {
  reason: DuplicateReviewReason;
  transactionKeys: number[];
}

export type DuplicateReviewReason = 'amount_differs' | 'kept_row_hidden' | 'no_owner' | 'pending_listed_beside_booked' | 'pending_matches_several' | 'rows_disagree' | 'rows_unclear' | 'several_rows_touched';

export type DuplicateShape = 'booked_beside_pending' | 'booked_twice' | 'pending_per_transaction_id';

/** What a person may do to a row that holds nothing to keep: the kept row is marked reviewed when a copy was. */
export const STATE_TOUCHES: ReadonlySet<string> = new Set(['hidden', 'reviewed']);

/** Days a booked row may be dated after its pending: the sync's pending↔booked window. */
export const PENDING_WINDOW_DAYS = 5;
/** Two rows a sync wrote this close together were listed by one fetch. */
export const SEEN_TOGETHER_MS = 5 * 60 * 1000;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** The sync's loose pending↔booked margin (`pending-posted-match.service.ts`). */
const LOOSE_AMOUNT_SHARE = 0.2;
const LOOSE_AMOUNT_MARGIN = 1;
const CONTENT_HASH_PREFIX = 'enable_banking:';
const ID_KIND_RANK: Record<DuplicateIdKind, number> = { content_hash: 1, entry_reference: 0, transaction_id: 2 };

/**
 * What a stored id is: an explicit `entry_reference`, a content hash (`enable_banking:<hash>[:<n>]`),
 * the `transaction_id` a row was keyed on before (the same value as its `externalTransactionId`, when
 * no explicit `entry_reference` was stored), or else its `entry_reference`.
 */
type Relation = 'distinct' | 'duplicate' | 'unsure';

export function idKindOf(row: Pick<DuplicateCandidate, 'enableBankingTransactionId' | 'entryReference' | 'externalTransactionId'>): DuplicateIdKind {
  if (row.entryReference?.trim()) return 'entry_reference';
  if (row.enableBankingTransactionId.startsWith(CONTENT_HASH_PREFIX)) return 'content_hash';
  if (row.externalTransactionId != null && row.enableBankingTransactionId === row.externalTransactionId) return 'transaction_id';
  return 'entry_reference';
}

/** Plans one account's rows. */
export function planDuplicateRepair(rows: DuplicateCandidate[]): DuplicatePlan {
  const buckets = new Map<string, DuplicateCandidate[]>();
  for (const row of rows) {
    const key = `${row.currencyCode}|${row.amount.toFixed(2)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), row]);
  }
  const plan: DuplicatePlan = { merges: [], review: [] };
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    const part = planBucket(bucket);
    plan.merges.push(...part.merges);
    plan.review.push(...part.review);
  }
  plan.review.push(...settledOtherwise(rows, plan));
  return { merges: plan.merges, review: mergeOverlapping(plan.review) };
}

/**
 * Pendings no group took that may be the pending of a booked row which settled at another amount: the
 * same currency, sign and names, within the window and the sync's loose margin (20 % of the pending,
 * or 1), and not listed beside it. Listed for a look, never merged: an amount alone is no proof.
 */
function settledOtherwise(rows: DuplicateCandidate[], plan: DuplicatePlan): DuplicateReview[] {
  const used = new Set([...plan.merges.flatMap((merge) => [merge.keep, ...merge.remove]), ...plan.review.flatMap((item) => item.transactionKeys)]);
  const booked = rows.filter((row) => row.status === 'BOOKED');
  return rows.filter((row) => row.status === 'PENDING' && !used.has(row.transactionKey)).flatMap((pending) => {
    const settled = booked.filter((target) => target.currencyCode === pending.currencyCode
      && target.amount !== pending.amount
      && Math.sign(target.amount) === Math.sign(pending.amount)
      && withinLooseMargin(pending.amount, target.amount)
      && attaches([pending], [target])
      && !listedBeside([pending], [target]));
    return settled.length > 0 ? [{ reason: 'amount_differs' as const, transactionKeys: [pending, ...settled].map((row) => row.transactionKey).sort((a, b) => a - b) }] : [];
  });
}

function withinLooseMargin(pendingAmount: number, bookedAmount: number): boolean {
  const difference = Math.abs(bookedAmount - pendingAmount);
  return difference <= Math.abs(pendingAmount) * LOOSE_AMOUNT_SHARE || difference <= LOOSE_AMOUNT_MARGIN;
}

/**
 * Whether a sync wrote one of the pendings in the fetch that booked the booked row or a later one: the
 * bank listed both. The sync writes a fetch's pendings before its booked rows, so a write up to
 * {@link SEEN_TOGETHER_MS} before `bookedAt` is the same fetch. A copy written before the booking and
 * never again is not listed beside it.
 */
function listedBeside(pendings: DuplicateCandidate[], booked: DuplicateCandidate[]): boolean {
  return booked.some((target) => {
    const bookedAt = target.bookedAt ?? Math.min(...target.syncedAt);
    return pendings.some((row) => row.syncedAt.some((at) => at >= bookedAt - SEEN_TOGETHER_MS));
  });
}

function planBucket(rows: DuplicateCandidate[]): DuplicatePlan {
  const review: DuplicateReview[] = [];
  const flag = (reason: DuplicateReviewReason, members: DuplicateCandidate[]) => review.push({ reason, transactionKeys: members.map((row) => row.transactionKey) });

  const sameStatusGroups = (status: DuplicateCandidate['status']) => {
    const members = rows.filter((row) => row.status === status);
    const groups = components(members, (a, b) => sameStatusRelation(a, b) === 'duplicate');
    const excluded = new Set<DuplicateCandidate[]>();
    for (const group of groups) {
      if (pairs(group).some(([a, b]) => sameStatusRelation(a, b) !== 'duplicate')) {
        flag('rows_disagree', group);
        excluded.add(group);
      }
    }
    for (const [left, right] of pairs(groups)) {
      if (left.some((a) => right.some((b) => sameStatusRelation(a, b) === 'unsure'))) {
        flag('rows_unclear', [...left, ...right]);
        excluded.add(left);
        excluded.add(right);
      }
    }
    return { excluded, groups };
  };
  const booked = sameStatusGroups('BOOKED');
  const pending = sameStatusGroups('PENDING');

  const pendingCandidates = new Map(pending.groups.map((group) => [group, booked.groups.filter((target) => attaches(group, target))]));
  const bookedCandidates = new Map(booked.groups.map((target) => [target, pending.groups.filter((group) => attaches(group, target))]));
  const attached = new Map<DuplicateCandidate[], DuplicateCandidate[]>();
  for (const group of pending.groups) {
    const targets = pendingCandidates.get(group) ?? [];
    if (targets.length === 0) continue;
    const [target] = targets;
    const clean = targets.length === 1 && target && !pending.excluded.has(group) && !booked.excluded.has(target) && (bookedCandidates.get(target)?.length ?? 0) === 1;
    if (clean && listedBeside(group, target)) flag('pending_listed_beside_booked', [...group, ...target]);
    else if (clean) attached.set(target, group);
    else flag('pending_matches_several', [...group, ...targets.flat(), ...targets.flatMap((one) => bookedCandidates.get(one) ?? []).flat()]);
  }

  const merges: DuplicateMerge[] = [];
  const inReview = () => new Set(review.flatMap((item) => item.transactionKeys));
  const flagged = inReview();
  for (const target of booked.groups) {
    const copies = attached.get(target) ?? [];
    const members = [...target, ...copies];
    if (members.length < 2 || members.some((row) => flagged.has(row.transactionKey))) continue;
    const identity = [...target].sort(byIdentityPreference)[0];
    if (!identity) continue;
    const touched = members.filter((row) => row.touches.some((touch) => !STATE_TOUCHES.has(touch)));
    if (touched.length > 1) {
      flag('several_rows_touched', members);
      continue;
    }
    const keep = touched[0] ?? identity;
    if (keep.hidden && members.some((row) => !row.hidden)) {
      flag('kept_row_hidden', members);
      continue;
    }
    const shape: DuplicateShape = target.length > 1 ? 'booked_twice' : copies.length > 1 ? 'pending_per_transaction_id' : 'booked_beside_pending';
    merges.push({ identityFrom: identity.transactionKey, keep: keep.transactionKey, remove: members.filter((row) => row !== keep).map((row) => row.transactionKey).sort((a, b) => a - b), shape });
  }
  return { merges, review };
}

/** Whether two rows of one status are copies of one transaction; see the module comment. */
function sameStatusRelation(a: DuplicateCandidate, b: DuplicateCandidate): Relation {
  if (a.day !== b.day) return 'distinct';
  if (!namesAgree([a.merchant, a.description], [b.merchant, b.description])) return 'distinct';
  if (a.syncedAt.some((at) => b.syncedAt.some((other) => Math.abs(at - other) <= SEEN_TOGETHER_MS))) return 'distinct';
  const aRef = a.entryReference?.trim() || null;
  const bRef = b.entryReference?.trim() || null;
  if (aRef && bRef) return aRef === bRef ? 'duplicate' : 'distinct';
  const kinds = [idKindOf(a), idKindOf(b)];
  if (kinds.every((kind) => kind === 'entry_reference')) return 'distinct';
  if (kinds.every((kind) => kind === 'content_hash')) return contentBase(a.enableBankingTransactionId) === contentBase(b.enableBankingTransactionId) ? 'distinct' : 'unsure';
  return 'duplicate';
}

/** Whether same-day pendings may be the pending of a booked transaction: dated that day or up to the window before it, naming it. */
function attaches(pendings: DuplicateCandidate[], booked: DuplicateCandidate[]): boolean {
  const [pendingRow] = pendings; const [bookedRow] = booked;
  if (!pendingRow || !bookedRow) return false;
  const daysAfter = (Date.parse(bookedRow.day) - Date.parse(pendingRow.day)) / MS_PER_DAY;
  if (daysAfter < 0 || daysAfter > PENDING_WINDOW_DAYS) return false;
  return pendings.some((row) => booked.some((target) => pendingNames(row, target)));
}

function pendingNames(row: DuplicateCandidate, booked: DuplicateCandidate): boolean {
  if (namesAgree([row.merchant, row.description], [booked.merchant, booked.description])) return true;
  return counterpartyFromText(row.merchant, row.description) && namedInText(booked.merchant, [row.merchant, row.description]);
}

/** A content hash without its occurrence number: `enable_banking:<hash>`. */
function byIdentityPreference(a: DuplicateCandidate, b: DuplicateCandidate): number {
  return ID_KIND_RANK[idKindOf(a)] - ID_KIND_RANK[idKindOf(b)] || b.updatedAt - a.updatedAt || a.transactionKey - b.transactionKey;
}

function contentBase(id: string): string {
  return /^(enable_banking:[^:]+)(?::\d+)?$/.exec(id)?.[1] ?? id;
}

/** Connected components of `rows` under `linked`, each in the rows' order. */
function components<T>(rows: T[], linked: (a: T, b: T) => boolean): T[][] {
  const parent = rows.map((_, index) => index);
  const root = (index: number): number => {
    let at = index;
    while (parent[at] !== at) at = parent[at] ?? at;
    return at;
  };
  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      const a = rows[i]; const b = rows[j];
      if (a !== undefined && b !== undefined && linked(a, b)) parent[root(j)] = root(i);
    }
  }
  const groups = new Map<number, T[]>();
  rows.forEach((row, index) => groups.set(root(index), [...(groups.get(root(index)) ?? []), row]));
  return [...groups.values()];
}

function pairs<T>(items: T[]): [T, T][] {
  return items.flatMap((a, i) => items.slice(i + 1).map((b): [T, T] => [a, b]));
}

/** Review items that share a row become one, under the first one's reason. */
function mergeOverlapping(items: DuplicateReview[]): DuplicateReview[] {
  const merged: DuplicateReview[] = [];
  for (const item of items) {
    const keys = new Set(item.transactionKeys);
    const overlapping = merged.filter((other) => other.transactionKeys.some((key) => keys.has(key)));
    const reason = overlapping[0]?.reason ?? item.reason;
    for (const other of overlapping) {
      for (const key of other.transactionKeys) keys.add(key);
      merged.splice(merged.indexOf(other), 1);
    }
    merged.push({ reason, transactionKeys: [...keys].sort((a, b) => a - b) });
  }
  return merged;
}
