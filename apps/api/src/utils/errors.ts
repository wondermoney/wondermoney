import { getReasonPhrase, StatusCodes } from 'http-status-codes';

import logger from './logger';

/**
 * Stable, machine-readable reasons a request failed.
 *
 * ## Why this exists
 *
 * With only `{ message: string }`, a client can see *that* a request failed but not *why* —
 * only an English sentence written for a human. An unlabelled 403 is easy to misread as a
 * session/token problem: the SSR layer redirects it to login, middleware bounces the
 * still-logged-in user back to the dashboard, which re-fetches and 403s again —
 * `ERR_TOO_MANY_REDIRECTS` — and the user is locked out of the app entirely. A stable code
 * is what lets a client tell those cases apart.
 *
 * ## Contract
 *
 * `code` is part of the public API. It is stable, `snake_case`, and safe to branch on. The
 * `message` is not: it is English prose for humans and logs, and clients must not match on
 * it (web currently renders it in preference to its own translated strings, which defeats
 * the en/pt/es UI — the code is what makes a translated message possible).
 *
 * Add a specific code when a client could reasonably do something different in response.
 * Otherwise the status-derived default is fine.
 */
export const ERROR_CODE = {
  // --- Generic, derived from status when nothing more specific applies ---
  BAD_GATEWAY: 'bad_gateway',
  BAD_REQUEST: 'bad_request',
  CONFLICT: 'conflict',
  FORBIDDEN: 'forbidden',
  GATEWAY_TIMEOUT: 'gateway_timeout',
  INTERNAL: 'internal_error',
  NOT_FOUND: 'not_found',
  NOT_IMPLEMENTED: 'not_implemented',
  SERVICE_UNAVAILABLE: 'service_unavailable',
  /**
   * Grandfathered SCREAMING_CASE, deliberately. `web/lib/api/rate-limit.ts:18` branches on
   * this exact literal, so normalising it to `rate_limited` for consistency would break a
   * live consumer for the sake of tidiness. Changing it needs a coordinated client release;
   * it is not worth one on its own.
   */
  TOO_MANY_REQUESTS: 'RATE_LIMITED',
  UNAUTHORIZED: 'unauthorized',
  VALIDATION_FAILED: 'validation_failed',

  // --- Specific: a client can and should behave differently for each of these ---
  /** Account-level action reserved to the owner (privacy toggle), not the partner. */
  ACCOUNT_OWNER_REQUIRED: 'account_owner_required',
  /**
   * A change to an account or its data (its transactions, tags, splits, imports...) by a member
   * who can only view it (403): a read-only share on a private account, or a household viewer.
   */
  ACCOUNT_READ_ONLY: 'account_read_only',
  /** Changing who an account is shared with, by someone other than its owner or the household owner (403). */
  ACCOUNT_SHARE_MANAGER_REQUIRED: 'account_share_manager_required',
  /** A share for someone who is not a member of the household, or for the account's own owner (400). */
  ACCOUNT_SHARE_INVALID: 'account_share_invalid',
  /** Changing who owns what share of an account, by someone other than its owner or the household owner (403). */
  ACCOUNT_OWNERSHIP_MANAGER_REQUIRED: 'account_ownership_manager_required',
  /**
   * The account a bank link offered to use instead of a second copy was removed or closed since, or
   * its owner left the household (409). The member can still add their own account.
   */
  EXISTING_ACCOUNT_UNAVAILABLE: 'existing_account_unavailable',
  /** Adding a separate copy from a bank connection that has ended since the offer (409): connect the bank again. */
  EXISTING_ACCOUNT_OFFER_CONNECTION_ENDED: 'existing_account_offer_connection_ended',
  /**
   * The account a person answered a Reconnect's card is was taken by another card, moved, closed or
   * removed since the question, or was never one of its look-alikes (409). They can still add the card
   * as a new account.
   */
  RECONNECT_CARD_UNAVAILABLE: 'reconnect_card_unavailable',
  /** Answering for a card on a bank connection that has ended (409): the next Reconnect asks again. */
  RECONNECT_CARD_CONNECTION_ENDED: 'reconnect_card_connection_ended',
  /** A card the answer could not add: a currency WonderMoney does not know, or held in another household (409). */
  RECONNECT_CARD_NOT_ADDED: 'reconnect_card_not_added',
  /**
   * Ownership shares that do not add up to 100%, carry more than two decimals, or name someone who is
   * not an active member of the household able to see the account (400).
   */
  ACCOUNT_OWNERSHIP_INVALID: 'account_ownership_invalid',
  /** Changing whether a manual asset is private, by the member who does not own it (403). */
  MANUAL_ASSET_OWNER_REQUIRED: 'manual_asset_owner_required',
  /** Confirming or rejecting a scanned receipt that already has its transaction (409). Nothing is left to do. */
  RECEIPT_ALREADY_CONFIRMED: 'receipt_already_confirmed',
  /** Deleting the only valuation of a manual asset (409). An asset keeps one; delete the asset instead. */
  MANUAL_ASSET_LAST_VALUATION: 'manual_asset_last_valuation',
  /**
   * A crypto wallet address that looks like a private key or a recovery phrase (400). Only public
   * addresses are accepted; the input is never stored, logged or sent back.
   */
  CRYPTO_WALLET_SECRET_REJECTED: 'crypto_wallet_secret_rejected',
  /** Not a valid public address (or Bitcoin extended public key) for the chain (400). */
  CRYPTO_WALLET_ADDRESS_INVALID: 'crypto_wallet_address_invalid',
  /** The address is already on the wallet (409). */
  CRYPTO_WALLET_ADDRESS_EXISTS: 'crypto_wallet_address_exists',
  /** A crypto wallet's value comes from its sync; it takes no valuation by hand (409). */
  CRYPTO_WALLET_VALUE_SYNCED: 'crypto_wallet_value_synced',
  /** An address, token or sync route on a manual asset that is not a crypto wallet (400). */
  CRYPTO_WALLET_REQUIRED: 'crypto_wallet_required',
  /** The assistant is not enabled for this user. */
  ASSISTANT_NOT_ENABLED: 'assistant_not_enabled',
  /** Applying an assistant proposal past its seven days (409). It is now `expired`; nothing changed. */
  ASSISTANT_PROPOSAL_EXPIRED: 'assistant_proposal_expired',
  /**
   * Applying an assistant proposal whose transaction or category is gone or no longer visible to
   * the member (409). It is now `failed`; nothing changed. Refetch the list.
   */
  ASSISTANT_PROPOSAL_FAILED: 'assistant_proposal_failed',
  /** Applying a proposal that was dismissed or failed, or dismissing one already applied or failed (409). */
  ASSISTANT_PROPOSAL_NOT_PENDING: 'assistant_proposal_not_pending',
  /**
   * A budget category's negative adjustment would leave the month below zero: it takes out more
   * than the category has left (400).
   */
  BUDGET_ADJUSTMENT_OVER_LEFT: 'budget_adjustment_over_left',
  /**
   * A negative adjustment on a category with spending, or a carried amount, that could not be
   * converted into the budget's currency, so what it has left is not known (409).
   */
  BUDGET_ADJUSTMENT_LEFT_UNKNOWN: 'budget_adjustment_left_unknown',
  /**
   * Turning rollover off for months that have an adjustment (409): that removes them. Ask first, then
   * send the same change with `removeAdjustments: true`.
   */
  BUDGET_ADJUSTMENT_REMOVAL_UNCONFIRMED: 'budget_adjustment_removal_unconfirmed',
  /**
   * The feature needs an integration this server does not have configured (AI, market data,
   * file storage, ...). Self-hosted installs turn these off by leaving the settings unset; hide
   * the feature rather than reporting an outage. `GET /v1/configs` lists what is available.
   */
  FEATURE_DISABLED: 'feature_disabled',
  /**
   * A change sent with the session cookie from a web address this server does not accept (403).
   * Signing in again does not help: the server's `APP_URL` or `CSRF_ALLOWED_ORIGINS` is another one.
   */
  REQUEST_ORIGIN_REFUSED: 'request_origin_refused',
  /** The demo account attempted a mutation. Show the read-only affordance. */
  DEMO_READ_ONLY: 'demo_read_only',
  /**
   * `POST /v1/auth/demo` on a server that enabled the demo but has no usable demo account (not
   * seeded yet, or it failed a safety check) (503). Nobody was signed in.
   */
  DEMO_UNAVAILABLE: 'demo_unavailable',
  /**
   * The example household (`/v1/example`) is not there for this person (404): the server has no demo
   * household, or their own household has an account now. Go back to their own account.
   */
  EXAMPLE_UNAVAILABLE: 'example_unavailable',
  /** Anything under `/v1/example` that is not one of the reads its screens need (403). */
  EXAMPLE_READ_ONLY: 'example_read_only',
  /** A per-user Enable Banking credential is missing, invalid or undecryptable. */
  BANK_CREDENTIAL_INVALID: 'bank_credential_invalid',
  /**
   * Enable Banking does not know this application ID, or the key it holds for it is not this one
   * (400). The ID is mistyped, the certificate registered with it is another one, or this
   * server's clock is off.
   */
  ENABLE_BANKING_APPLICATION_NOT_FOUND: 'enable_banking_application_not_found',
  /** The Enable Banking application was registered in the Sandbox environment, which never reaches a real bank (400). */
  ENABLE_BANKING_APPLICATION_SANDBOX: 'enable_banking_application_sandbox',
  /**
   * A Production Enable Banking application that is not activated yet (400): in Restricted
   * Production it is activated by linking the owner's own bank accounts in the Control Panel.
   */
  ENABLE_BANKING_APPLICATION_NOT_ACTIVATED: 'enable_banking_application_not_activated',
  /**
   * Enable Banking refused the key (400). Listing banks or starting a bank link: any refusal of the
   * key. Setting a key up: another reason than an unknown application. A newly
   * registered application can be refused for a few minutes; the apps retry a fresh key on their
   * own for a while (#1591). Registering the application again would replace it, so it is not suggested.
   */
  ENABLE_BANKING_CREDENTIAL_REFUSED: 'enable_banking_credential_refused',
  /**
   * Activating a generated Enable Banking key when there is none waiting (409): it was never
   * created, it was replaced, or its seven days ran out. Create a new certificate.
   */
  ENABLE_BANKING_PENDING_CREDENTIAL_MISSING: 'enable_banking_pending_credential_missing',
  /** A personal API token lacks the scope this route needs (403). */
  API_TOKEN_SCOPE_REQUIRED: 'api_token_scope_required',
  /** Creating a personal API token from a session older than the freshness window (403). Sign in again. */
  SESSION_NOT_FRESH: 'session_not_fresh',
  /** Creating a personal API token for a user with TOTP enabled, without a code (403). */
  TOTP_REQUIRED: 'totp_required',
  /** The submitted TOTP code was wrong or expired (403). */
  INVALID_TOTP: 'invalid_totp',
  /**
   * QR pairing: the code is unknown, already used, or past its two-minute lifetime (404).
   * Deliberately one code for all three — the phone's only useful response is "scan a new QR".
   */
  PAIRING_CODE_INVALID: 'pairing_code_invalid',
  /** Route is household-owner-only and the caller is not the owner (403). */
  HOUSEHOLD_OWNER_REQUIRED: 'household_owner_required',
  /**
   * Managing the household beyond the caller's role (403): a member or viewer managing it, or an
   * admin acting on, or granting, a role at or above admin.
   */
  HOUSEHOLD_ROLE_REQUIRED: 'household_role_required',
  /** A viewer tried to change the household's shared data (403). Viewers read only. */
  HOUSEHOLD_READ_ONLY: 'household_read_only',
  /** Inviting or joining: the household already holds `HOUSEHOLD_MAX_MEMBERS` people (409). */
  HOUSEHOLD_FULL: 'household_full',
  /** Inviting or joining: the person already belongs to this household (409). */
  ALREADY_HOUSEHOLD_MEMBER: 'already_household_member',
  /**
   * Accepting an invite as an existing user whose own household holds accounts or transactions
   * (409). Nothing is merged; joining needs an empty household.
   */
  HOUSEHOLD_HAS_DATA: 'household_has_data',
  /** Accepting an invite as the owner of a household that has other members (409). */
  HOUSEHOLD_HAS_MEMBERS: 'household_has_members',
  /** Household invite (signup): accepted already, by this person or someone else (400/409). */
  INVITE_ALREADY_USED: 'invite_already_used',
  /** Household invite (signup): the invite went to a different email address (400). */
  INVITE_EMAIL_MISMATCH: 'invite_email_mismatch',
  /** Household invite (signup): past its 7-day lifetime (400). */
  INVITE_EXPIRED: 'invite_expired',
  /** Household invite (signup or accept): unknown token, or revoked (400). */
  INVITE_INVALID: 'invite_invalid',
  /**
   * Auth callback: the email belongs to an account from before better-auth, and this login has not
   * verified it yet. A verification link was emailed; after following it, signing in reconnects (400).
   */
  ACCOUNT_RECONNECT_EMAIL_UNVERIFIED: 'account_reconnect_email_unverified',
  /**
   * An AI feature on a server that requires a verified email (`AI_REQUIRES_VERIFIED_EMAIL`), from
   * an account that has not verified yet (403). Offer to resend the verification email.
   */
  EMAIL_VERIFICATION_REQUIRED: 'email_verification_required',
  /**
   * The household used up today's allowance for this AI feature (`AI_DAILY_LIMIT_<FEATURE>`, 403).
   * It resets at midnight UTC; say so rather than offering a retry.
   */
  AI_ALLOWANCE_EXHAUSTED: 'ai_allowance_exhausted',
  /**
   * A new transaction is in another currency than its account, and no exchange rate is stored to
   * convert it (422). Nothing was stored. Ask what the account was charged, and send that as the
   * settlement amount in the account's currency, with the foreign amount as the original one.
   * `details` has both currency codes: `accountCurrency` and `transactionCurrency`.
   */
  ACCOUNT_AMOUNT_REQUIRED: 'account_amount_required',
  /** Assigning more to a goal than is available, in the goal's currency (400). Nothing changed. */
  GOAL_AMOUNT_NOT_AVAILABLE: 'goal_amount_not_available',
  /**
   * Assigning more to a goal than could be counted (400): with an exchange rate from or to the
   * goal's currency missing, some or all of the household's money is left out. Nothing changed. Money still moves
   * out of the goal.
   */
  GOAL_EXCHANGE_RATE_MISSING: 'goal_exchange_rate_missing',
  /**
   * Paying for a transaction from a goal in another currency than the transaction's two (400): its
   * account's, and the main one its amount is converted into. Also when that amount is still missing for want
   * of an exchange rate. Nothing changed.
   */
  GOAL_CURRENCY_NOT_PAYABLE: 'goal_currency_not_payable',
  /**
   * Paying more for a transaction than is left of it (400), after what goals in either of its currencies
   * already paid. `details.max` is the most the goal can pay, in `details.currency`. Nothing changed.
   */
  GOAL_FUNDING_EXCEEDS_TRANSACTION: 'goal_funding_exceeds_transaction',
  /** The transaction is EXPIRED (the bank retracted it): no money moved, so it cannot be funded. */
  TRANSACTION_EXPIRED: 'transaction_expired',
  /**
   * Deleting a transaction the bank sent (409). The next sync would send it again, so it cannot be
   * deleted; hide it instead. A bulk delete skips such rows and reports them, and answers this only
   * when every selected row is one.
   */
  TRANSACTION_BANK_SYNCED: 'transaction_bank_synced',
  /**
   * Undoing, redirecting or deleting a transfer whose other side was added with it (409, or 400 when deleting
   * one transaction). Ask whether to keep or delete that entry, and send the request again with `pairedEntry`.
   * Also a new amount of the payment that the entry can't take over by itself, for a client that sends
   * `asksAboutEntry`; then `details` say why and what may be answered (`paired-entry.service.ts`). Nothing changed.
   */
  TRANSFER_DECISION_REQUIRED: 'transfer_decision_required',
  /** Adding the other side of a transfer: the account has several transactions, or a hidden one, that could be it (409). Nothing changed. */
  TRANSFER_MATCH_REVIEW: 'transfer_match_review',
  /** Adding the other side of a transfer that has one: matching linked it already, or it is on that account (409). Nothing changed. */
  TRANSFER_ALREADY_LINKED: 'transfer_already_linked',
  /** Adding the other side of a transfer to an account that is closed or connected to a bank (400). Nothing changed. */
  TRANSFER_DESTINATION_NOT_MANUAL: 'transfer_destination_not_manual',
  /**
   * The account, portfolio or goal named as where a transfer went is not there, or not for the caller to see (404):
   * the answer never says which. Nothing changed.
   */
  TRANSFER_DESTINATION_NOT_FOUND: 'transfer_destination_not_found',
  /**
   * Changing a pair a person made while the household's transfers are being matched (409, or 400 when deleting
   * one transaction). Nothing changed; try again in a moment.
   */
  TRANSFER_MATCHING_BUSY: 'transfer_matching_busy',
  /** Dating a transaction the bank sent on a day more than 31 days from the bank's date (400). */
  TRANSACTION_DATE_TOO_FAR: 'transaction_date_too_far',
  /** Dating a transaction the bank sent on a day that has not come yet (400). */
  TRANSACTION_DATE_IN_FUTURE: 'transaction_date_in_future',
  /**
   * Dating a transaction that keeps its one date, or going back to a bank's date it does not have (400).
   * It changed since the client read it (`dateEditable` and `ownDateEditable` say what it takes). Read it
   * again. Nothing changed.
   */
  TRANSACTION_DATE_NOT_EDITABLE: 'transaction_date_not_editable',
  /**
   * Matching a typed or imported transaction with the bank's copy (409): the two cannot be one. They
   * are on different accounts, in different currencies or directions, one is not from the bank or the
   * other is, the account has no bank connection, or one is gone. Nothing changed.
   */
  TRANSACTION_MATCH_NOT_POSSIBLE: 'transaction_match_not_possible',
  /**
   * Matching (409): the bank's copy is linked to something that cannot move to the other transaction.
   * `details.links` names what to unlink first, separated by commas: `loan_repayment`,
   * `reimbursement`, `expense_group`, `installment`, `goal`. Nothing changed.
   */
  TRANSACTION_MATCH_LINKED: 'transaction_match_linked',
  /**
   * Saying whether the bank's balance already has a transaction (409), when it is not one a person typed
   * on a bank-connected account and is still to match: the bank sent it, it was matched, imported or added
   * before the account was connected, or the account's bank connection was removed. Nothing changed.
   */
  TRANSACTION_NOT_WAITING: 'transaction_not_waiting',
  /** A bulk change or delete whose filter or id list selects more than 5,000 transactions (400). Narrow the filter. */
  BULK_SELECTION_TOO_LARGE: 'bulk_selection_too_large',
  /** Connecting SimpleFIN: the pasted value is not a SimpleFIN setup token (400). */
  SIMPLEFIN_TOKEN_INVALID: 'simplefin_token_invalid',
  /**
   * Connecting SimpleFIN: the setup token was already claimed (400). If the person did not claim
   * it, someone else may have: they should disable it at their SimpleFIN server and make a new one.
   */
  SIMPLEFIN_TOKEN_ALREADY_CLAIMED: 'simplefin_token_already_claimed',
  /** Connecting SimpleFIN: the token or the access it returned points to a server this instance does not allow (400). */
  SIMPLEFIN_SERVER_NOT_ALLOWED: 'simplefin_server_not_allowed',
  /** Creating or renaming a tag: the household already has a tag with this name, ignoring case (409). */
  TAG_NAME_TAKEN: 'tag_name_taken',
  /** Adding an exchange-rate override: the household already has one for this pair and day (409). Change that one instead. */
  EXCHANGE_RATE_OVERRIDE_EXISTS: 'exchange_rate_override_exists',
  /** An exchange-rate override names a currency WonderMoney does not offer (400). */
  UNKNOWN_CURRENCY: 'unknown_currency',
  /**
   * Reordering rules: the list is not exactly the household's live rules (one was added or
   * deleted meanwhile, or a key is not the household's) (409). Reload the rules and try again.
   */
  RULE_ORDER_STALE: 'rule_order_stale',
  /**
   * Applying rules to existing transactions: the household already has a run queued or going
   * (409). Wait for it to finish, then apply again.
   */
  RULE_APPLY_IN_PROGRESS: 'rule_apply_in_progress',
  /**
   * Saving or previewing a rule: something it names (a merchant, category, tag, account, currency or
   * transaction type) was not found (400). `details.path` says where, such as
   * `body.actions[0].merchantId` or `body.conditions[1].values`. Ask for another one there.
   */
  RULE_REFERENCE_NOT_FOUND: 'rule_reference_not_found',
  /** Adding or importing rules past what a household can have (400). `details.max` is how many that is. */
  RULE_LIMIT_REACHED: 'rule_limit_reached',
  /** Importing rules: the file is not JSON, or not a WonderMoney rules export (400). Ask for another file. */
  RULE_FILE_INVALID: 'rule_file_invalid',
  /** Importing rules: the file is larger than 1 MB (400). */
  RULE_FILE_TOO_LARGE: 'rule_file_too_large',
  /** Importing rules: the file holds more rules than one import takes (400). `details.max` is how many that is. */
  RULE_FILE_TOO_MANY_RULES: 'rule_file_too_many_rules',
  /** Importing rules: the file has a format version this server does not read (400). */
  RULE_FILE_VERSION_UNSUPPORTED: 'rule_file_version_unsupported',
  /** Importing rules: a rule in the file is not valid (400). `details.position` is its place in the file, from 1. */
  RULE_FILE_RULE_INVALID: 'rule_file_rule_invalid',
  /**
   * Recalculating an account's balances: the last recalculation of this account was started less
   * than a minute ago (429, with `Retry-After`).
   */
  ACCOUNT_RECALCULATION_TOO_SOON: 'account_recalculation_too_soon',
  /** Editing the opening balance of a bank-synced account, whose balance comes from the bank (400). */
  OPENING_BALANCE_MANUAL_ONLY: 'opening_balance_manual_only',
  /**
   * Splitting a transaction: the lines do not add up to its amount, mix signs, include a zero line,
   * are fewer than two, or carry more decimals than amounts are stored with (400).
   */
  SPLIT_INVALID: 'split_invalid',
  /**
   * Raising a transaction's amount above the one it had before any edit (400). `details.max` is the most
   * it can be, without a sign, in `details.currency`. Nothing changed.
   */
  TRANSACTION_AMOUNT_ABOVE_ORIGINAL: 'transaction_amount_above_original',
  /**
   * Editing a transaction's amount in a currency it does not take (400): one that is neither its own nor
   * its account's or, on a transaction the bank sent, any but its own, its account's included. It was
   * converted, or matched with the bank's, since the client read it. Read it again. Nothing changed.
   */
  TRANSACTION_CURRENCY_MISMATCH: 'transaction_currency_mismatch',
  /**
   * Saying what the account was charged for a transaction in another currency (409), while a refund, a loan
   * repayment or an expense group counts on its amount in its own. Unlink it first. Nothing changed.
   */
  TRANSACTION_LINKED_IN_OWN_CURRENCY: 'transaction_linked_in_own_currency',
  /**
   * The transaction pays a loan. Splitting it (409), as the repayment already splits principal from
   * interest; or giving it an amount or a date the repayment does not fit (409), or that would take the
   * loan's balance below zero (400). Change the repayment in the loan first. Nothing changed.
   */
  TRANSACTION_HAS_LOAN_REPAYMENT: 'transaction_has_loan_repayment',
  /**
   * The transaction is shared in an expense group: its split is the group's (change the shares
   * there), and it cannot also be a reimbursement or a settlement (409).
   */
  TRANSACTION_IN_EXPENSE_GROUP: 'transaction_in_expense_group',
  /**
   * Sharing a transaction in an expense group: the shares do not add up to its amount, one is zero
   * or has too many decimals, percentages do not make 100, a person appears twice or is not in the
   * group, or the payer is not someone of the household (400).
   */
  EXPENSE_GROUP_SHARES_INVALID: 'expense_group_shares_invalid',
  /**
   * The transaction already plays another part that would count it twice: it is a reimbursement
   * or has reimbursements, settles a group debt, is a loan repayment or a transfer between own
   * accounts, or is shared in another group (409).
   */
  EXPENSE_GROUP_TRANSACTION_CONFLICT: 'expense_group_transaction_conflict',
  /**
   * Recording a settlement: the same person on both sides, or a linked transaction that does not
   * move money between someone of the household and someone outside it the right way (400).
   */
  EXPENSE_GROUP_SETTLEMENT_INVALID: 'expense_group_settlement_invalid',
  /** Linking a settlement to a transaction settled in another currency than the settlement (400). */
  EXPENSE_GROUP_CURRENCY_MISMATCH: 'expense_group_currency_mismatch',
  /** Linking settlements for more than the linked transaction's amount (400). */
  EXPENSE_GROUP_AMOUNT_EXCEEDED: 'expense_group_amount_exceeded',
  /** Adding a group member: the household member is not in this household, or is already in the group (400). */
  EXPENSE_GROUP_MEMBER_INVALID: 'expense_group_member_invalid',
  /** Removing a group member who has shares, payments or settlements (409). */
  EXPENSE_GROUP_MEMBER_IN_USE: 'expense_group_member_in_use',
  /** Deleting a group that still has shared expenses or settlements; archive it instead (409). */
  EXPENSE_GROUP_NOT_EMPTY: 'expense_group_not_empty',
  /**
   * Linking a reimbursement: the refund is not money in, the expense is not money out, they are
   * the same transaction, or either is a transfer or a loan repayment (400).
   */
  REIMBURSEMENT_INVALID: 'reimbursement_invalid',
  /** Linking a reimbursement to an expense settled in another currency; v1 links one currency only (400). */
  REIMBURSEMENT_CURRENCY_MISMATCH: 'reimbursement_currency_mismatch',
  /** Linking more than what is left to link on the expense or on the reimbursement (400). */
  REIMBURSEMENT_AMOUNT_EXCEEDED: 'reimbursement_amount_exceeded',
  /** Linking a private-account transaction to one the other member can see, or to another member's private one (400). */
  REIMBURSEMENT_VISIBILITY_MISMATCH: 'reimbursement_visibility_mismatch',
  /** The reimbursement and the expense are already linked; unlink first to change the amount (409). */
  REIMBURSEMENT_LINK_EXISTS: 'reimbursement_link_exists',
  /** Changing the repayments, adjustments or rates of a closed or paid-off loan (409); reopen it first. */
  LOAN_CLOSED: 'loan_closed',
  /** A loan repayment's total is more than the bank recorded for its transaction (400). */
  LOAN_REPAYMENT_EXCEEDS_TRANSACTION: 'loan_repayment_exceeds_transaction',
  /** Editing a loan repayment whose transaction no longer takes money out of its account (400). */
  LOAN_REPAYMENT_NOT_OUTFLOW: 'loan_repayment_not_outflow',
  /** Adding or moving a loan's rate change to a date that already has one (409). */
  LOAN_RATE_DATE_TAKEN: 'loan_rate_date_taken',
  /** Changing a loan's starting balance, its date or an adjustment, where the balance would fall below zero on some date (400). */
  LOAN_BALANCE_BELOW_ZERO: 'loan_balance_below_zero',
  /** A loan schedule needs a principal, an interest rate and a term (422). */
  LOAN_SCHEDULE_UNAVAILABLE: 'loan_schedule_unavailable',
  /** A loan payoff projection needs a principal, an interest rate and a term (422). */
  LOAN_PROJECTION_UNAVAILABLE: 'loan_projection_unavailable',
  /**
   * Linking an installment to a charge the bank has not posted yet (400). A pending charge can still
   * change or drop out; link it once it is posted.
   */
  TRANSACTION_PENDING: 'transaction_pending',
  /** Linking a transaction to an installment while it already pays another one; unlink it first (409). */
  TRANSACTION_ALREADY_LINKED: 'transaction_already_linked',
  /** Linking a transaction to an installment that another transaction already pays; unlink that one first (409). */
  INSTALLMENT_ALREADY_PAID: 'installment_already_paid',
  /** Linking a split transaction as a loan repayment; remove the split first (409). */
  TRANSACTION_IS_SPLIT: 'transaction_is_split',
  /**
   * Starting a data export while one of the other kind (with or without a password) is still in
   * progress (409). Wait for it to finish, or download it, then start again.
   */
  DATA_EXPORT_IN_PROGRESS: 'data_export_in_progress',
  /**
   * Restoring an export: the household already has accounts, portfolios, budgets, goals, loans or manual assets
   * (409). Restore only fills an empty household; it never merges.
   */
  HOUSEHOLD_NOT_EMPTY: 'household_not_empty',
  /** Starting a restore while another is being checked or restored (409). Wait for it to finish. */
  DATA_RESTORE_IN_PROGRESS: 'data_restore_in_progress',
  /** Validating a restore whose file has not been uploaded yet (409). Upload it, then validate. */
  DATA_RESTORE_NOT_UPLOADED: 'data_restore_not_uploaded',
  /** Committing a restore that has not passed validation, or one past its window (409). */
  DATA_RESTORE_NOT_READY: 'data_restore_not_ready',
  /** A restore file over the size limit (400). */
  DATA_RESTORE_TOO_LARGE: 'data_restore_too_large',
  /** A ticker chosen for an imported asset stands for a security with another ISIN than the file's (422). */
  IMPORT_ASSET_ISIN_MISMATCH: 'import_asset_isin_mismatch',
  /**
   * Previewing a file to import that could not be read (400), by what is wrong with it. A cause none
   * of these names answers `bad_request`.
   */
  IMPORT_FILE_COLUMNS_NOT_FOUND: 'import_file_columns_not_found',
  /** The file is over the size limit. */
  IMPORT_FILE_TOO_LARGE: 'import_file_too_large',
  /** The file has more columns than an import reads. */
  IMPORT_FILE_TOO_MANY_COLUMNS: 'import_file_too_many_columns',
  /** The file has more rows than an import reads. */
  IMPORT_FILE_TOO_MANY_ROWS: 'import_file_too_many_rows',
  /** The uploaded file could not be fetched from storage. */
  IMPORT_FILE_UNAVAILABLE: 'import_file_unavailable',
  /** The file is damaged, or not what its content says it is. */
  IMPORT_FILE_UNREADABLE: 'import_file_unreadable',
  /** The file is in a format an import does not read. */
  IMPORT_FILE_UNSUPPORTED: 'import_file_unsupported',
  /** A PDF statement over `STATEMENT_IMPORT_MAX_BYTES` (400). */
  STATEMENT_TOO_LARGE: 'statement_too_large',
  /**
   * Committing a PDF statement whose balances do not add up (opening balance plus its rows is not
   * its closing balance) without acknowledging the difference (409). Show the difference and ask.
   */
  STATEMENT_RECONCILIATION_UNACKNOWLEDGED: 'statement_reconciliation_unacknowledged',
  /**
   * Changing a portfolio's link to an account only the other household member can see (403).
   * `details.linkedBy` is that member's display name, so the viewer knows who to ask.
   */
  PORTFOLIO_LINK_HELD_BY_MEMBER: 'portfolio_link_held_by_member',
  /** The `Idempotency-Key` header is not 16 to 100 letters, digits, `-` or `_` (400). */
  REQUEST_KEY_INVALID: 'request_key_invalid',
  /**
   * A request with this `Idempotency-Key` is still working (409). Send the same request again with the
   * same key after `Retry-After` seconds: it gets the first one's answer.
   */
  REQUEST_KEY_IN_PROGRESS: 'request_key_in_progress',
  /** The `Idempotency-Key` was already used for another request (422). Use a new key for a new change. */
  REQUEST_KEY_REUSED: 'request_key_reused',
} as const;

export type ErrorCode = typeof ERROR_CODE[keyof typeof ERROR_CODE];

class ApplicationError extends Error {
  code: ErrorCode;
  /**
   * Values a client needs to word the error itself, sent beside `code`. Never anything the caller may not
   * see. Not enumerable: they can hold a person's amount or name, and the logger and Sentry copy every
   * enumerable property of an error.
   */
  declare details?: Record<string, string>;
  status: StatusCodes;
  constructor(message?: string, status?: StatusCodes, code?: ErrorCode) {
    const errorMessage = message || (status ? getReasonPhrase(status) : 'Unknown error');
    super(errorMessage);
    Error.captureStackTrace(this, this.constructor);
    this.name = this.constructor.name;
    this.status = status || StatusCodes.INTERNAL_SERVER_ERROR;
    this.code = code ?? ERROR_CODE.INTERNAL;
    Object.defineProperty(this, 'details', { configurable: true, enumerable: false, value: undefined, writable: true });
  }
}

export class BadGatewayError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.BAD_GATEWAY) {
    super(message, StatusCodes.BAD_GATEWAY, code);
    logger.warn({ error: this }, `BadGatewayError: ${message}`);
  }
}

export class BadRequestError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.BAD_REQUEST, details?: Record<string, string>) {
    super(message, StatusCodes.BAD_REQUEST, code);
    if (details) this.details = details;
    logger.warn({ error: this }, `BadRequestError: ${message}`);
  }
}

export class ConflictError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.CONFLICT, details?: Record<string, string>) {
    super(message, StatusCodes.CONFLICT, code);
    if (details) this.details = details;
    logger.warn({ error: this }, `ConflictError: ${message}`);
  }
}

export class ForbiddenError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.FORBIDDEN) {
    super(message, StatusCodes.FORBIDDEN, code);
    logger.warn({ error: this }, `ForbiddenError: ${message}`);
  }
}

export class GatewayTimeoutError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.GATEWAY_TIMEOUT) {
    super(message, StatusCodes.GATEWAY_TIMEOUT, code);
    logger.warn({ error: this }, `GatewayTimeoutError: ${message}`);
  }
}

/**
 * The server is not configured for this feature (see `ERROR_CODE.FEATURE_DISABLED`). 501, and
 * deliberately not logged as an error or sent to Sentry: on a self-hosted install it is a
 * configuration choice, not a fault.
 */
export class FeatureDisabledError extends ApplicationError {
  constructor(feature: string) {
    super(`${feature} is not configured on this server`, StatusCodes.NOT_IMPLEMENTED, ERROR_CODE.FEATURE_DISABLED);
  }
}

export class InternalServerError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.INTERNAL) {
    super(message, StatusCodes.INTERNAL_SERVER_ERROR, code);
    logger.error({ error: this }, `InternalServerError: ${message}`);
  }
}

export class NotFoundError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.NOT_FOUND) {
    super(message, StatusCodes.NOT_FOUND, code);
    logger.warn({ error: this }, `NotFoundError: ${message}`);
  }
}

/**
 * The request is well formed but the resource cannot answer it (422): a loan
 * without the rate, term or principal a schedule needs, for example.
 */
export class UnprocessableEntityError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.VALIDATION_FAILED, details?: Record<string, string>) {
    super(message, StatusCodes.UNPROCESSABLE_ENTITY, code);
    if (details) this.details = details;
    logger.warn({ error: this }, `UnprocessableEntityError: ${message}`);
  }
}

/**
 * A portfolio is linked to an account private to the other household member, so only they can
 * change the link. Names that member (their display name, which the household already sees) and
 * nothing about the account. The name stays out of the message, which is logged.
 */
export class PortfolioLinkHeldByMemberError extends ForbiddenError {
  constructor(linkedBy: string) {
    super('This portfolio is linked to an account only the other household member can see.', ERROR_CODE.PORTFOLIO_LINK_HELD_BY_MEMBER);
    this.details = { linkedBy };
  }
}

/** A request with the same key has not finished: ask again in `retryAfter` seconds (the `Retry-After` header). */
export class RequestInProgressError extends ConflictError {
  retryAfter = 2;
  constructor() {
    super('A request with this Idempotency-Key is still being worked on. Send it again in a moment.', ERROR_CODE.REQUEST_KEY_IN_PROGRESS);
  }
}

/**
 * A dependency this endpoint needs is not configured or not reachable. 503
 * rather than 500 because the request itself was fine — and, being 5xx, it
 * still reaches Sentry, which is where a missing environment variable belongs.
 */
export class ServiceUnavailableError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.SERVICE_UNAVAILABLE) {
    super(message, StatusCodes.SERVICE_UNAVAILABLE, code);
    logger.error({ error: this }, `ServiceUnavailableError: ${message}`);
  }
}

export class TooManyRequestsError extends ApplicationError {
  // Seconds the client should wait before retrying, surfaced as a Retry-After
  // header by the global error handler. Undefined when no hint is available.
  retryAfter?: number;
  constructor(message?: string, retryAfter?: number, code: ErrorCode = ERROR_CODE.TOO_MANY_REQUESTS) {
    super(message, StatusCodes.TOO_MANY_REQUESTS, code);
    this.retryAfter = retryAfter;
    logger.warn({ error: this, retryAfter }, `TooManyRequestsError: ${message}`);
  }
}

export class UnauthorizedError extends ApplicationError {
  constructor(message?: string, code: ErrorCode = ERROR_CODE.UNAUTHORIZED) {
    super(message, StatusCodes.UNAUTHORIZED, code);
    logger.warn({ error: this }, `UnauthorizedError: ${message}`);
  }
}

/**
 * An Enable Banking key that cannot sign a call yet: it is still pending, or has no application ID
 * (`decryptCredentialEntity`). Not a key that is missing, cannot be decrypted or that Enable Banking
 * refuses: those have errors of their own. `account-auto-sync.worker.ts` also raises it for a job
 * that names no owner. Trying again cannot help, so a sync records it as `authentication` and ends.
 * A 400, never a 401: it says nothing about the person's own session, which is what the clients read
 * a 401 as.
 */
export class EnableBankingCredentialInvalidError extends BadRequestError {
  constructor(message?: string) {
    super(message, ERROR_CODE.BANK_CREDENTIAL_INVALID);
  }
}

/**
 * Fallback code for an error that reaches the handler without one — a raw `Error`, or a
 * third-party throw. Keeps every response shape uniform, so a client never has to handle
 * "sometimes there is a code".
 */
export function statusToErrorCode(status: number): ErrorCode {
  switch (status) {
    case 400: return ERROR_CODE.BAD_REQUEST;
    case 401: return ERROR_CODE.UNAUTHORIZED;
    case 403: return ERROR_CODE.FORBIDDEN;
    case 404: return ERROR_CODE.NOT_FOUND;
    case 409: return ERROR_CODE.CONFLICT;
    case 422: return ERROR_CODE.VALIDATION_FAILED;
    case 429: return ERROR_CODE.TOO_MANY_REQUESTS;
    case 501: return ERROR_CODE.NOT_IMPLEMENTED;
    case 502: return ERROR_CODE.BAD_GATEWAY;
    case 503: return ERROR_CODE.SERVICE_UNAVAILABLE;
    case 504: return ERROR_CODE.GATEWAY_TIMEOUT;
    default: return ERROR_CODE.INTERNAL;
  }
}
