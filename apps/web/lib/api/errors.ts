/**
 * Machine-readable API error codes.
 *
 * ## Why this exists
 *
 * Every error the API returns carries `{ code, message }`. `message` is prose for
 * humans and logs; `code` is the stable contract. The distinction is not academic — a
 * 403 covers both "the demo account is read-only" and "only the household owner can do
 * that", and without a code the only way to tell them apart is to read the English
 * sentence.
 *
 * Match on `code`. Never on `message` — it is translated, reworded, and not a contract.
 */

/** Mirrors `ERROR_CODE` in the API's `utils/errors.ts`. */
export const API_ERROR_CODE = {
  /**
   * An amount in another currency than the account's, on a day with no exchange rate (422). Ask
   * what the account was charged; see `accountAmountRequired`.
   */
  ACCOUNT_AMOUNT_REQUIRED: "account_amount_required",
  /** Confirming or rejecting a scanned receipt that already has its transaction (409). */
  RECEIPT_ALREADY_CONFIRMED: "receipt_already_confirmed",
  /** A write on an account, or its transactions, that the caller may only view (403). */
  ACCOUNT_READ_ONLY: "account_read_only",
  /** The account's balances were recalculated less than a minute ago (429, with `Retry-After`). */
  ACCOUNT_RECALCULATION_TOO_SOON: "account_recalculation_too_soon",
  ACCOUNT_RECONNECT_EMAIL_UNVERIFIED: "account_reconnect_email_unverified",
  /** Changing an account's sharing without being its owner or the household owner (403). */
  ACCOUNT_SHARE_MANAGER_REQUIRED: "account_share_manager_required",
  /** Changing who owns what share of an account without being its owner or the household owner (403). */
  ACCOUNT_OWNERSHIP_MANAGER_REQUIRED: "account_ownership_manager_required",
  /** Ownership shares that do not add up to 100% or name someone who cannot hold one (400). */
  ACCOUNT_OWNERSHIP_INVALID: "account_ownership_invalid",
  AI_ALLOWANCE_EXHAUSTED: "ai_allowance_exhausted",
  /**
   * The household account a bank link offered instead of a second copy was removed or closed
   * since, or its owner left (409). The person can still add their own account.
   */
  EXISTING_ACCOUNT_UNAVAILABLE: "existing_account_unavailable",
  /** Adding a separate copy from a bank connection that has ended since the offer (409). */
  EXISTING_ACCOUNT_OFFER_CONNECTION_ENDED:
    "existing_account_offer_connection_ended",
  /**
   * The account a person answered a Reconnect's card is was taken by another
   * card, moved or removed since the question (409). The card can still be
   * added as a new account.
   */
  RECONNECT_CARD_UNAVAILABLE: "reconnect_card_unavailable",
  /** Answering for a card on a bank connection that has ended (409); the next reconnect asks again. */
  RECONNECT_CARD_CONNECTION_ENDED: "reconnect_card_connection_ended",
  /** Inviting, or accepting an invite for, someone already in that household (409). */
  ALREADY_HOUSEHOLD_MEMBER: "already_household_member",
  ASSISTANT_NOT_ENABLED: "assistant_not_enabled",
  /** Applying a proposal past its seven days; it is now expired (409). */
  ASSISTANT_PROPOSAL_EXPIRED: "assistant_proposal_expired",
  /** A transaction or the category of a proposal is gone or no longer visible; it is now failed (409). */
  ASSISTANT_PROPOSAL_FAILED: "assistant_proposal_failed",
  /** Deciding a proposal that was already decided the other way (409). */
  ASSISTANT_PROPOSAL_NOT_PENDING: "assistant_proposal_not_pending",
  /** A budget adjustment that takes out more than the category has left (400). */
  BUDGET_ADJUSTMENT_OVER_LEFT: "budget_adjustment_over_left",
  /** Taking out of a category whose spending or carry could not be converted (409). */
  BUDGET_ADJUSTMENT_LEFT_UNKNOWN: "budget_adjustment_left_unknown",
  /** Turning rollover off for months with an adjustment (409): ask, then send `removeAdjustments`. */
  BUDGET_ADJUSTMENT_REMOVAL_UNCONFIRMED: "budget_adjustment_removal_unconfirmed",
  /** Paying for a transaction from a goal in a currency the transaction has no amount in (400). */
  GOAL_CURRENCY_NOT_PAYABLE: "goal_currency_not_payable",
  /** Paying more from a goal than is left of the transaction (400); see `getApiAmountLimit`. */
  GOAL_FUNDING_EXCEEDS_TRANSACTION: "goal_funding_exceeds_transaction",
  BAD_REQUEST: "bad_request",
  BANK_CREDENTIAL_INVALID: "bank_credential_invalid",
  /** Enable Banking does not know this application ID with the generated or pasted key (400). */
  ENABLE_BANKING_APPLICATION_NOT_FOUND: "enable_banking_application_not_found",
  /** A Production Enable Banking application not activated yet: link an account in its Control Panel (400). */
  ENABLE_BANKING_APPLICATION_NOT_ACTIVATED: "enable_banking_application_not_activated",
  /** A Sandbox Enable Banking application, which never reaches a real bank (400). */
  ENABLE_BANKING_APPLICATION_SANDBOX: "enable_banking_application_sandbox",
  /** Enable Banking refused the key for another reason than an unknown application (400). */
  ENABLE_BANKING_CREDENTIAL_REFUSED: "enable_banking_credential_refused",
  /** No generated key is waiting to be activated, or it lapsed after seven days (409). */
  ENABLE_BANKING_PENDING_CREDENTIAL_MISSING: "enable_banking_pending_credential_missing",
  CONFLICT: "conflict",
  /** A crypto wallet address is already on that wallet (409); `details.addressIndex` on create. */
  CRYPTO_WALLET_ADDRESS_EXISTS: "crypto_wallet_address_exists",
  /** Not a Bitcoin or Ethereum public address or xpub for the chain (400); `details.addressIndex` on create. */
  CRYPTO_WALLET_ADDRESS_INVALID: "crypto_wallet_address_invalid",
  /** A wallet route on an asset that is not a crypto wallet (400). */
  CRYPTO_WALLET_REQUIRED: "crypto_wallet_required",
  /**
   * The input looked like a private key or a recovery phrase and was refused unseen (400). The
   * server never echoes it, and the client never shows or keeps it either.
   */
  CRYPTO_WALLET_SECRET_REJECTED: "crypto_wallet_secret_rejected",
  /** Recording or editing a valuation of a crypto wallet, whose value comes from its balances (409). */
  CRYPTO_WALLET_VALUE_SYNCED: "crypto_wallet_value_synced",
  DEMO_READ_ONLY: "demo_read_only",
  /** `POST /v1/auth/demo` on a server that has the demo on but no demo account set up (503). */
  DEMO_UNAVAILABLE: "demo_unavailable",
  EMAIL_VERIFICATION_REQUIRED: "email_verification_required",
  /** Deleting a group that has shared expenses or settlements (409); archive it instead. */
  EXPENSE_GROUP_NOT_EMPTY: "expense_group_not_empty",
  /** A settlement larger than what is left to link on its transaction (400). */
  EXPENSE_GROUP_AMOUNT_EXCEEDED: "expense_group_amount_exceeded",
  /** A settlement in a different currency from its linked transaction (400). */
  EXPENSE_GROUP_CURRENCY_MISMATCH: "expense_group_currency_mismatch",
  /** Removing a person who has shares or settlements in the group (409). */
  EXPENSE_GROUP_MEMBER_IN_USE: "expense_group_member_in_use",
  /** A person who is not in the group, or a household member added twice (400). */
  EXPENSE_GROUP_MEMBER_INVALID: "expense_group_member_invalid",
  /** A settlement between the same person, or a link that does not fit its direction (400). */
  EXPENSE_GROUP_SETTLEMENT_INVALID: "expense_group_settlement_invalid",
  /** Shares that do not add up, make 100, or name someone twice; a payer outside the household (400). */
  EXPENSE_GROUP_SHARES_INVALID: "expense_group_shares_invalid",
  /**
   * The transaction already plays another part: a transfer, a loan repayment, a reimbursement
   * link, a settlement, or shared in another group (409).
   */
  EXPENSE_GROUP_TRANSACTION_CONFLICT: "expense_group_transaction_conflict",
  /** The operator has not set this feature up, such as a chain with no explorer configured (501). */
  FEATURE_DISABLED: "feature_disabled",
  FORBIDDEN: "forbidden",
  HOUSEHOLD_FULL: "household_full",
  /** Accepting an invite while the caller's own household holds accounts or transactions (409). */
  HOUSEHOLD_HAS_DATA: "household_has_data",
  /** Accepting an invite while the caller owns a household with other members (409). */
  HOUSEHOLD_HAS_MEMBERS: "household_has_members",
  HOUSEHOLD_OWNER_REQUIRED: "household_owner_required",
  /** A write on shared data by a viewer, who can only read it (403). */
  HOUSEHOLD_READ_ONLY: "household_read_only",
  /**
   * A household-management action the caller's role does not allow: a member managing, an admin
   * acting on an admin or the owner, or changing one's own role (403).
   */
  HOUSEHOLD_ROLE_REQUIRED: "household_role_required",
  INTERNAL_ERROR: "internal_error",
  INVITE_ALREADY_USED: "invite_already_used",
  INVITE_EMAIL_MISMATCH: "invite_email_mismatch",
  INVITE_EXPIRED: "invite_expired",
  INVITE_INVALID: "invite_invalid",
  /** Deleting the only valuation of a manual asset; it keeps one (409). */
  MANUAL_ASSET_LAST_VALUATION: "manual_asset_last_valuation",
  /** Changing whether a manual asset is private, by the member who does not own it (403). */
  MANUAL_ASSET_OWNER_REQUIRED: "manual_asset_owner_required",
  NOT_FOUND: "not_found",
  /** The portfolio is linked to an account only the other member can see; `details.linkedBy` names them (403). */
  PORTFOLIO_LINK_HELD_BY_MEMBER: "portfolio_link_held_by_member",
  /**
   * Grandfathered SCREAMING_CASE, deliberately unlike its neighbours.
   * `lib/api/rate-limit.ts` branches on this literal and the API keeps emitting
   * it for that reason; normalising it needs a coordinated release.
   */
  RATE_LIMITED: "RATE_LIMITED",
  /** The first request with this `Idempotency-Key` is still being worked on (409); send it again with the same key. */
  REQUEST_KEY_IN_PROGRESS: "request_key_in_progress",
  /** This `Idempotency-Key` already saved something else (422): the earlier save did arrive. */
  REQUEST_KEY_REUSED: "request_key_reused",
  /** Linking a reimbursement whose two transactions are already linked (409); unlink first. */
  REIMBURSEMENT_LINK_EXISTS: "reimbursement_link_exists",
  /** A reimbursement link larger than what is left on the expense or on the reimbursement (400). */
  REIMBURSEMENT_AMOUNT_EXCEEDED: "reimbursement_amount_exceeded",
  /** The reimbursement and the expense are in different currencies; v1 links one currency only (400). */
  REIMBURSEMENT_CURRENCY_MISMATCH: "reimbursement_currency_mismatch",
  /**
   * Not money in against money out: the same transaction, a transfer or a loan repayment on
   * either side (400).
   */
  REIMBURSEMENT_INVALID: "reimbursement_invalid",
  /** One side is on a private account and the other is not, or they have different owners (400). */
  REIMBURSEMENT_VISIBILITY_MISMATCH: "reimbursement_visibility_mismatch",
  RULE_ORDER_STALE: "rule_order_stale",
  /** A SimpleFIN setup token that is not one (not base64 of an https claim URL) (400). */
  SIMPLEFIN_TOKEN_INVALID: "simplefin_token_invalid",
  /** A SimpleFIN setup token that was already claimed; it may be compromised (400). */
  SIMPLEFIN_TOKEN_ALREADY_CLAIMED: "simplefin_token_already_claimed",
  /** A SimpleFIN setup token for a server this instance does not allow (400). */
  SIMPLEFIN_SERVER_NOT_ALLOWED: "simplefin_server_not_allowed",
  /** Something a rule being saved or previewed names was not found (400); `details.path` says where. */
  RULE_REFERENCE_NOT_FOUND: "rule_reference_not_found",
  /** One rule more than a household can have (400); `details.max` is how many that is. */
  RULE_LIMIT_REACHED: "rule_limit_reached",
  /** A rules file that is not JSON, or not a WonderMoney rules export (400). */
  RULE_FILE_INVALID: "rule_file_invalid",
  /** A rules file over the import's size limit (400). */
  RULE_FILE_TOO_LARGE: "rule_file_too_large",
  /** A rules file with more rules than one import takes (400); `details.max` is how many that is. */
  RULE_FILE_TOO_MANY_RULES: "rule_file_too_many_rules",
  /** A rules file from a WonderMoney version the server does not read (400). */
  RULE_FILE_VERSION_UNSUPPORTED: "rule_file_version_unsupported",
  /** A rule in the file is not valid (400); `details.position` is its place in the file, from 1. */
  RULE_FILE_RULE_INVALID: "rule_file_rule_invalid",
  /** The household already has rules being applied to its transactions (409). */
  RULE_APPLY_IN_PROGRESS: "rule_apply_in_progress",
  /** The split's lines do not add up, mix signs, include a zero or are fewer than two (400). */
  SPLIT_INVALID: "split_invalid",
  TAG_NAME_TAKEN: "tag_name_taken",
  /**
   * Editing or removing the split of a transaction shared in an expense group, or linking a
   * reimbursement to one (409); its shares are changed in the group.
   */
  TRANSACTION_IN_EXPENSE_GROUP: "transaction_in_expense_group",
  /** Deleting a transaction the bank sent (409); hide it instead. A bulk delete skips such rows. */
  TRANSACTION_BANK_SYNCED: "transaction_bank_synced",
  /** A date more than 31 days from the bank's, on a transaction the bank sent (400). */
  TRANSACTION_DATE_TOO_FAR: "transaction_date_too_far",
  /** A date still to come, on a transaction the bank sent (400). */
  TRANSACTION_DATE_IN_FUTURE: "transaction_date_in_future",
  /** Undoing, redirecting or deleting a transfer whose other side was added with it (409): ask to keep or delete that entry. */
  TRANSFER_DECISION_REQUIRED: "transfer_decision_required",
  /** Adding the other side of a transfer: several transactions, or a hidden one, could be it (409). */
  TRANSFER_MATCH_REVIEW: "transfer_match_review",
  /** Adding the other side of a transfer that has one (409). */
  TRANSFER_ALREADY_LINKED: "transfer_already_linked",
  /** Adding the other side of a transfer to an account that is closed or connected to a bank (400). */
  TRANSFER_DESTINATION_NOT_MANUAL: "transfer_destination_not_manual",
  /** Where a transfer went is gone, or not the caller's to see (404). */
  TRANSFER_DESTINATION_NOT_FOUND: "transfer_destination_not_found",
  /** The household's transfers are being matched (409): trying again in a moment works. */
  TRANSFER_MATCHING_BUSY: "transfer_matching_busy",
  /** Matching an entry with a bank transaction linked elsewhere (409); `details.links` says to what. */
  TRANSACTION_MATCH_LINKED: "transaction_match_linked",
  /** The transaction is still pending at the bank, and an installment is only paid by a posted one (409). */
  TRANSACTION_PENDING: "transaction_pending",
  /** Saying whether the bank's balance has an entry that no longer waits for the bank (409). */
  TRANSACTION_NOT_WAITING: "transaction_not_waiting",
  /** Two transactions that cannot be one: another currency, direction, or neither from the bank (409). */
  TRANSACTION_MATCH_NOT_POSSIBLE: "transaction_match_not_possible",
  /** A bulk change whose filter matches more than 5,000 transactions (400). */
  BULK_SELECTION_TOO_LARGE: "bulk_selection_too_large",
  /** An amount above the one the transaction had before any edit (400); see {@link getApiAmountLimit}. */
  TRANSACTION_AMOUNT_ABOVE_ORIGINAL: "transaction_amount_above_original",
  /** An amount in a currency the transaction does not take (400): it was converted, or matched, since it was loaded. */
  TRANSACTION_CURRENCY_MISMATCH: "transaction_currency_mismatch",
  /** A date the transaction does not take, or no bank's date to go back to (400): it changed since it was loaded. */
  TRANSACTION_DATE_NOT_EDITABLE: "transaction_date_not_editable",
  /** What the account was charged, while a refund, loan or group counts on the amount in the row's currency (409). */
  TRANSACTION_LINKED_IN_OWN_CURRENCY: "transaction_linked_in_own_currency",
  /** The transaction pays a loan: it cannot be split (409), nor take an amount or date the repayment does not fit (409 or 400). */
  TRANSACTION_HAS_LOAN_REPAYMENT: "transaction_has_loan_repayment",
  /** Changing the repayments, adjustments or rates of a closed or paid-off loan (409); reopen it first. */
  LOAN_CLOSED: "loan_closed",
  /** A loan repayment's total is more than the bank recorded for its transaction (400). */
  LOAN_REPAYMENT_EXCEEDS_TRANSACTION: "loan_repayment_exceeds_transaction",
  /** Editing a loan repayment whose transaction no longer takes money out of its account (400). */
  LOAN_REPAYMENT_NOT_OUTFLOW: "loan_repayment_not_outflow",
  /** Adding or moving a loan's rate change to a date that already has one (409). */
  LOAN_RATE_DATE_TAKEN: "loan_rate_date_taken",
  /** Changing a loan's starting balance, its date or an adjustment, where the balance would fall below zero on some date (400). */
  LOAN_BALANCE_BELOW_ZERO: "loan_balance_below_zero",
  /** The loan lacks the principal, rate or term a contract schedule needs (422). */
  LOAN_SCHEDULE_UNAVAILABLE: "loan_schedule_unavailable",
  /** The loan lacks the principal, rate or term a payoff projection needs (422). */
  LOAN_PROJECTION_UNAVAILABLE: "loan_projection_unavailable",
  /** A split transaction cannot be linked as a loan repayment until its split is removed (409). */
  TRANSACTION_IS_SPLIT: "transaction_is_split",
  /** A PDF statement over the server's size limit (400). */
  STATEMENT_TOO_LARGE: "statement_too_large",
  /** Committing a PDF statement whose balances do not add up, without acknowledging it (409). */
  STATEMENT_RECONCILIATION_UNACKNOWLEDGED:
    "statement_reconciliation_unacknowledged",
  UNAUTHORIZED: "unauthorized",
  VALIDATION_FAILED: "validation_failed",
} as const;

export type ApiErrorCode = (typeof API_ERROR_CODE)[keyof typeof API_ERROR_CODE];

export interface ApiErrorResponse {
  response?: {
    status?: unknown;
    data?: {
      code?: unknown;
      details?: unknown;
      message?: unknown;
    };
  };
}

/**
 * A write whose answer never arrived, that failed on the server, or that the server is still working
 * on: it may have been saved.
 */
export function isAnswerLost(error: unknown): boolean {
  const status = (error as ApiErrorResponse | undefined)?.response?.status;

  return (
    typeof status !== "number" ||
    status >= 500 ||
    isRequestKeyInProgressError(error)
  );
}

export function isRequestKeyInProgressError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.REQUEST_KEY_IN_PROGRESS);
}

export function isRequestKeyReusedError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.REQUEST_KEY_REUSED);
}

/**
 * Adding something whose answer was lost, so adding it again could add it twice
 * (`useAdditiveMutation`). `cause` is the error it failed with. `SaveUnconfirmedNotifier` says it
 * once for every form, which then shows no error of its own.
 */
export class SaveUnconfirmedError extends Error {
  constructor(cause?: unknown) {
    super("The save could not be confirmed", { cause });
    this.name = "SaveUnconfirmedError";
  }
}

export function isSaveUnconfirmedError(error: unknown): boolean {
  return error instanceof SaveUnconfirmedError;
}

/** The one warning for every unconfirmed save, which goes away once a repeat is confirmed. */
export const SAVE_UNCONFIRMED_TOAST_ID = "save-unconfirmed";

export function getApiErrorMessage(error: unknown): string | undefined {
  const message = (error as ApiErrorResponse | undefined)?.response?.data
    ?.message;

  return typeof message === "string" && message.length > 0
    ? message
    : undefined;
}

/**
 * The error's `code`, or `undefined` when there isn't one.
 *
 * Returns the raw string rather than narrowing to {@link ApiErrorCode}: the API may
 * add a code before this file knows about it, and silently dropping it would be worse
 * than handing back a value the caller does not recognise.
 */
export function getApiErrorCode(error: unknown): string | undefined {
  const code = (error as ApiErrorResponse | undefined)?.response?.data?.code;

  return typeof code === "string" && code.length > 0 ? code : undefined;
}

/** The most an amount can be (`details.max` in `details.currency`), or `null` when the error names none. */
export function getApiAmountLimit(
  error: unknown,
): { amount: number; currency: string } | null {
  const details = (error as ApiErrorResponse | undefined)?.response?.data
    ?.details as { currency?: unknown; max?: unknown } | undefined;
  const amount = Number(details?.max);
  const currency = details?.currency;
  return Number.isFinite(amount) && typeof currency === "string"
    ? { amount, currency }
    : null;
}

function hasCode(error: unknown, code: ApiErrorCode): boolean {
  return getApiErrorCode(error) === code;
}

/** The two currencies of an `account_amount_required` error, or `undefined` for any other error. */
export function accountAmountRequired(
  error: unknown,
): { accountCurrency: string; transactionCurrency: string } | undefined {
  if (!hasCode(error, API_ERROR_CODE.ACCOUNT_AMOUNT_REQUIRED)) return undefined;
  const details = (error as ApiErrorResponse).response?.data?.details as
    | { accountCurrency?: unknown; transactionCurrency?: unknown }
    | undefined;
  const { accountCurrency, transactionCurrency } = details ?? {};
  return typeof accountCurrency === "string" &&
    typeof transactionCurrency === "string"
    ? { accountCurrency, transactionCurrency }
    : undefined;
}

export function isDemoReadOnlyError(error: unknown): boolean {
  const response = (error as ApiErrorResponse | undefined)?.response;

  return (
    response?.status === 403 && hasCode(error, API_ERROR_CODE.DEMO_READ_ONLY)
  );
}

/**
 * The code on an axios error, or on the plain `Error` the AI SDK's chat
 * transport throws, whose message is the response body.
 */
function aiRouteErrorCode(error: unknown): string | undefined {
  const code = getApiErrorCode(error);
  if (code || !(error instanceof Error)) return code;
  try {
    const body = JSON.parse(error.message) as { code?: unknown };
    return typeof body.code === "string" ? body.code : undefined;
  } catch {
    return undefined;
  }
}

/**
 * An AI feature on a server that keeps AI to verified accounts, from an account
 * that has not followed its verification link yet. Offer to resend it.
 */
export function isEmailVerificationRequiredError(error: unknown): boolean {
  return aiRouteErrorCode(error) === API_ERROR_CODE.EMAIL_VERIFICATION_REQUIRED;
}

/**
 * The household used up today's allowance for an AI feature. It resets at
 * midnight UTC, so say when instead of offering a retry.
 */
export function isAiAllowanceExhaustedError(error: unknown): boolean {
  return aiRouteErrorCode(error) === API_ERROR_CODE.AI_ALLOWANCE_EXHAUSTED;
}

/**
 * Why an import's columns were not matched by AI although it would have been
 * asked. Sent as `aiNotUsedReason` on a successful answer, not as an error.
 */
export type AiNotUsedReason =
  | typeof API_ERROR_CODE.AI_ALLOWANCE_EXHAUSTED
  | typeof API_ERROR_CODE.EMAIL_VERIFICATION_REQUIRED;

/** The reason when this app knows it; one a newer server sends counts as none. */
export function knownAiNotUsedReason(
  reason: string | undefined,
): AiNotUsedReason | undefined {
  return reason === API_ERROR_CODE.AI_ALLOWANCE_EXHAUSTED ||
    reason === API_ERROR_CODE.EMAIL_VERIFICATION_REQUIRED
    ? reason
    : undefined;
}

/**
 * The display name of the member who holds a portfolio's link to their private
 * account, when the error is that refusal; only that member can change the link.
 */
export function getPortfolioLinkHolderName(error: unknown): string | undefined {
  if (!hasCode(error, API_ERROR_CODE.PORTFOLIO_LINK_HELD_BY_MEMBER)) {
    return undefined;
  }
  const details = (error as ApiErrorResponse).response?.data?.details as
    { linkedBy?: unknown } | undefined;
  const name = details?.linkedBy;
  return typeof name === "string" && name.trim().length > 0 ? name : undefined;
}

/** What the bank's transaction of a refused match is linked to (`details.links`, comma-separated). */
export function getTransactionMatchLinks(error: unknown): string[] {
  const details = (error as ApiErrorResponse | undefined)?.response?.data
    ?.details as { links?: unknown } | undefined;
  return typeof details?.links === "string" ? details.links.split(",") : [];
}

/**
 * Which of the addresses sent when creating a crypto wallet the error is about
 * (`details.addressIndex`), when the API says.
 */
export function getCryptoWalletAddressIndex(
  error: unknown,
): number | undefined {
  const details = (error as ApiErrorResponse | undefined)?.response?.data
    ?.details as { addressIndex?: unknown } | undefined;
  // Error details travel as strings ("0"); a number is read the same way.
  const raw = details?.addressIndex;
  const index =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d+$/.test(raw)
        ? Number(raw)
        : NaN;
  return Number.isInteger(index) && index >= 0 ? index : undefined;
}

/** Something the rule names was not found, when saving or previewing it. */
export function isRuleReferenceNotFoundError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.RULE_REFERENCE_NOT_FOUND);
}

/** A whole number above 0 in the error's `details`, which travel as strings ("200"). */
export function getPositiveErrorDetail(
  error: unknown,
  name: string,
): number | undefined {
  const details = (error as ApiErrorResponse | undefined)?.response?.data
    ?.details as Record<string, unknown> | undefined;
  const value = Number(details?.[name]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/** How many rules a household can have, when the error is that it has them all. */
export function getReachedRuleLimit(error: unknown): number | undefined {
  return hasCode(error, API_ERROR_CODE.RULE_LIMIT_REACHED)
    ? getPositiveErrorDetail(error, "max")
    : undefined;
}

/** Where in the rule that is (`body.actions[0].merchantId`), when the API says. */
export function getRuleReferencePath(error: unknown): string | undefined {
  const details = (error as ApiErrorResponse | undefined)?.response?.data
    ?.details as { path?: unknown } | undefined;
  return typeof details?.path === "string" ? details.path : undefined;
}

/**
 * Changing a portfolio's link was refused because the other member holds it:
 * the named refusal, or the plain 403 an older API sends for the same case.
 */
export function isPortfolioLinkRefusal(error: unknown): boolean {
  const code = getApiErrorCode(error);
  return (
    code === API_ERROR_CODE.PORTFOLIO_LINK_HELD_BY_MEMBER ||
    code === API_ERROR_CODE.FORBIDDEN
  );
}

/** A change to a closed or paid-off loan, from a page that read it while it was active. */
export function isLoanClosedError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.LOAN_CLOSED);
}

/** A rate change on a date that already has one. */
export function isLoanRateDateTakenError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.LOAN_RATE_DATE_TAKEN);
}

/** A change to an adjustment or to the starting balance that would leave the loan's balance below zero on some date. */
export function isLoanBalanceBelowZeroError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.LOAN_BALANCE_BELOW_ZERO);
}

/** The scanned receipt was already saved, by a request whose answer never arrived. */
export function isReceiptAlreadyConfirmedError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.RECEIPT_ALREADY_CONFIRMED);
}

/** A change to an account, or its transactions, that was shared with the caller to view only. */
export function isAccountReadOnlyError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.ACCOUNT_READ_ONLY);
}

/** A change to an account's sharing by someone who is neither its owner nor the household owner. */
export function isExistingAccountOfferConnectionEndedError(
  error: unknown,
): boolean {
  return hasCode(error, API_ERROR_CODE.EXISTING_ACCOUNT_OFFER_CONNECTION_ENDED);
}

export function isExistingAccountUnavailableError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.EXISTING_ACCOUNT_UNAVAILABLE);
}

export function isReconnectCardUnavailableError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.RECONNECT_CARD_UNAVAILABLE);
}

export function isReconnectCardConnectionEndedError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.RECONNECT_CARD_CONNECTION_ENDED);
}

export function isAccountShareManagerRequiredError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.ACCOUNT_SHARE_MANAGER_REQUIRED);
}

/** A change to shared data by a viewer, whose role only lets them read it. */
export function isHouseholdReadOnlyError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.HOUSEHOLD_READ_ONLY);
}

/** A household route a member reached but only the owner may use. */
export function isHouseholdOwnerRequiredError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.HOUSEHOLD_OWNER_REQUIRED);
}

/**
 * The bank connection's stored credentials no longer work — the user has to
 * reconnect. Distinct from a transient sync failure, which is worth retrying.
 */
export function isBankCredentialInvalidError(error: unknown): boolean {
  return hasCode(error, API_ERROR_CODE.BANK_CREDENTIAL_INVALID);
}
