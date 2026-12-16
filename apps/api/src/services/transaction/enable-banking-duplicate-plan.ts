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
 * differs), so they are left for a person to look at, unless the account's reconnects prove them one
 * transaction (`reconnect_copy`, below).
 *
 * **Reconnect copies.** Before the sync hashed id-less rows with the account's own key, a reconnect gave
 * the account a new `uid`, and the first sync after it stored the year of history again under hashes of
 * the new one. The hash's inputs are not stored, and the earlier `uid` is gone, so the copies are proven
 * by when they were written instead ({@link reconnectCopies}). The booked rows keyed on a content hash
 * with the same day, signed amount, currency, merchant and `descriptionDirty` are one transaction per
 * pair when a reconnect of the account ({@link ReconnectWindow}) splits them in two:
 *
 * - the older ones were all created before it and no sync wrote or booked them after it (the bank no
 *   longer listed them under that identity);
 * - the newer ones were all created by the first sync after it, and that sync stored rows dated more
 *   than {@link FETCH_REACH_MARGIN_DAYS} days before them: its fetch reached their day, so the older
 *   ones were in it and went unrecognised (a fetch that stopped short would never have written them);
 * - each side is under one hash, numbered `<hash>`, `<hash>:1`… without gaps, and the two sides are
 *   the same size: the nth repeat of one side is the nth of the other;
 * - every row stored under either hash, deleted ones and any status included (`storedUnderHash`), is
 *   one of them: a deleted or pending row under one of the hashes may be one of the purchases.
 *
 * Anything else (unequal counts, a row written by a later sync, a third hash) stays `rows_unclear`. Two
 * rows under one hash are never merged: the sync numbers identical purchases of one fetch.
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
  /** When the row was created, in ms; the first of `syncedAt` when not given. */
  createdAt?: number;
  /** The bank's text as the sync stored it, compared exactly for a reconnect copy. */
  descriptionDirty?: null | string;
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
  /** A `reconnect_copy`: the reconnect that splits the copies, in ms. */
  reconnectAt?: number;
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

export type DuplicateShape = 'booked_beside_pending' | 'booked_twice' | 'pending_per_transaction_id' | 'reconnect_copy';

/**
 * A reconnect of the account: when its new connection was started (`at`), and the last write of the
 * first sync after it (`firstRunEnd`), in ms. Read by the repair service from the account's connections.
 */
export interface ReconnectWindow { at: number; firstRunEnd: number; firstRunOldestDay: string }

/**
 * What proves a reconnect copy besides the rows: the account's reconnects, and the keys of every row on
 * the account stored under each content hash (`enable_banking:<hash>`, its numbered repeats included),
 * deleted rows and any status included. A hash missing from it proves nothing.
 */
export interface ReconnectEvidence { storedUnderHash: ReadonlyMap<string, readonly number[]>; windows: ReconnectWindow[] }

/** How many days before a reconnect copy's day the first sync after the reconnect must have stored rows. */
export const FETCH_REACH_MARGIN_DAYS = 3;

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

/** Plans one account's rows, with what may prove reconnect copies among them (`reconnectCopies`). */
export function planDuplicateRepair(rows: DuplicateCandidate[], reconnect?: ReconnectEvidence): DuplicatePlan {
  const proof: ReconnectProof = reconnect ? reconnectCopies(rows, reconnect) : new Map();
  const buckets = new Map<string, DuplicateCandidate[]>();
  for (const row of rows) {
    const key = `${row.currencyCode}|${row.amount.toFixed(2)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), row]);
  }
  const plan: DuplicatePlan = { merges: [], review: [] };
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    const part = planBucket(bucket, proof);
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

function planBucket(rows: DuplicateCandidate[], proof: ReconnectProof): DuplicatePlan {
  const review: DuplicateReview[] = [];
  const sameStatusRelation = (a: DuplicateCandidate, b: DuplicateCandidate) => relationOf(a, b, proof);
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
    // Of a reconnect copy, the row the sync keys now: the one created after the reconnect.
    const identity = [...target].sort((a, b) => Number(proof.get(a.transactionKey)?.older ?? false) - Number(proof.get(b.transactionKey)?.older ?? false) || byIdentityPreference(a, b))[0];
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
    const reconnectAt = target.map((row) => proof.get(row.transactionKey)?.at).find((at) => at !== undefined);
    const shape: DuplicateShape = reconnectAt !== undefined ? 'reconnect_copy' : target.length > 1 ? 'booked_twice' : copies.length > 1 ? 'pending_per_transaction_id' : 'booked_beside_pending';
    merges.push({ identityFrom: identity.transactionKey, keep: keep.transactionKey, ...(reconnectAt !== undefined ? { reconnectAt } : {}), remove: members.filter((row) => row !== keep).map((row) => row.transactionKey).sort((a, b) => a - b), shape });
  }
  return { merges, review };
}

/** Whether two rows of one status are copies of one transaction; see the module comment. */
function relationOf(a: DuplicateCandidate, b: DuplicateCandidate, proof: ReconnectProof): Relation {
  if (a.day !== b.day) return 'distinct';
  if (!namesAgree([a.merchant, a.description], [b.merchant, b.description])) return 'distinct';
  // A class of rows a reconnect proved: each row is a copy of its partner only (written before and after
  // the reconnect, so never one fetch).
  const proven = proof.get(a.transactionKey);
  if (proven && proof.get(b.transactionKey)?.classKey === proven.classKey) return proven.partner === b.transactionKey ? 'duplicate' : 'distinct';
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

/** The booked row the sync keys most stably first: by id kind, then the one refreshed last, then the oldest. */
function byIdentityPreference(a: DuplicateCandidate, b: DuplicateCandidate): number {
  return ID_KIND_RANK[idKindOf(a)] - ID_KIND_RANK[idKindOf(b)] || b.updatedAt - a.updatedAt || a.transactionKey - b.transactionKey;
}

/**
 * The booked rows keyed on a content hash that a reconnect proves copies of each other (see the module
 * comment), by key: the row's partner, the reconnect, which side it is on, and its class (rows alike in
 * every stored field compared).
 */
type ReconnectProof = Map<number, { at: number; classKey: string; older: boolean; partner: number }>;

function reconnectCopies(rows: DuplicateCandidate[], evidence: ReconnectEvidence): ReconnectProof {
  const proof: ReconnectProof = new Map();
  if (evidence.windows.length === 0) return proof;
  const classes = new Map<string, DuplicateCandidate[]>();
  for (const row of rows) {
    if (row.status !== 'BOOKED' || idKindOf(row) !== 'content_hash') continue;
    const key = JSON.stringify([row.currencyCode, row.amount.toFixed(2), row.day, row.merchant ?? null, row.descriptionDirty ?? null]);
    classes.set(key, [...(classes.get(key) ?? []), row]);
  }
  const ordered = [...evidence.windows].sort((a, b) => a.at - b.at);
  for (const [classKey, members] of classes) {
    if (members.length < 2 || members.length % 2 !== 0) continue;
    for (const reconnect of ordered) {
      const pairs = pairAcross(members, reconnect, evidence.storedUnderHash);
      if (!pairs) continue;
      for (const [older, newer] of pairs) {
        proof.set(older.transactionKey, { at: reconnect.at, classKey, older: true, partner: newer.transactionKey });
        proof.set(newer.transactionKey, { at: reconnect.at, classKey, older: false, partner: older.transactionKey });
      }
      break;
    }
  }
  return proof;
}

/** The [older, newer] pairs `reconnect` splits `members` into, or undefined when it does not prove them copies. */
function pairAcross(members: DuplicateCandidate[], reconnect: ReconnectWindow, storedUnderHash: ReconnectEvidence['storedUnderHash']): [DuplicateCandidate, DuplicateCandidate][] | undefined {
  const createdAt = (row: DuplicateCandidate) => row.createdAt ?? Math.min(...row.syncedAt);
  const lastWritten = (row: DuplicateCandidate) => Math.max(createdAt(row), ...row.syncedAt, row.bookedAt ?? 0);
  const older = members.filter((row) => createdAt(row) < reconnect.at);
  const newer = members.filter((row) => createdAt(row) > reconnect.at);
  if (older.length === 0 || older.length !== newer.length || older.length + newer.length !== members.length) return undefined;
  if (older.some((row) => lastWritten(row) >= reconnect.at)) return undefined;
  if (newer.some((row) => createdAt(row) > reconnect.firstRunEnd)) return undefined;
  const [first] = members;
  if (!first || Date.parse(first.day) - Date.parse(reconnect.firstRunOldestDay) <= FETCH_REACH_MARGIN_DAYS * MS_PER_DAY) return undefined;
  const numbered = (side: DuplicateCandidate[]) => {
    const bases = new Set(side.map((row) => contentBase(row.enableBankingTransactionId)));
    const byOccurrence = new Map(side.map((row) => [occurrenceOf(row.enableBankingTransactionId), row]));
    const [base] = bases;
    // Every row ever stored under the hash is on this side: none deleted, pending or unlike the rest.
    const stored = base === undefined ? undefined : storedUnderHash.get(base);
    const whole = stored?.length === side.length && side.every((row) => stored.includes(row.transactionKey));
    return bases.size === 1 && base !== undefined && whole && byOccurrence.size === side.length && side.every((_, index) => byOccurrence.has(index)) ? { base, byOccurrence } : undefined;
  };
  const before = numbered(older); const after = numbered(newer);
  if (!before || !after || before.base === after.base) return undefined;
  return older.flatMap((_, index): [DuplicateCandidate, DuplicateCandidate][] => {
    const first = before.byOccurrence.get(index); const second = after.byOccurrence.get(index);
    return first && second ? [[first, second]] : [];
  });
}

/** A content hash's occurrence number: 0 for `enable_banking:<hash>`, n for `enable_banking:<hash>:<n>`. */
function occurrenceOf(id: string): number {
  return Number(/^enable_banking:[^:]+:(\d+)$/.exec(id)?.[1] ?? 0);
}

/** A content hash without its occurrence number: `enable_banking:<hash>`. */
export function contentBase(id: string): string {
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
