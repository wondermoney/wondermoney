/** Keep the claim until another lapse may trigger a rescue, independent of delivery log retention. */
export const BANK_KEY_LAPSE_RESCUE_EMAIL_TYPE = 'bank-key-lapse-rescue:v1';
export const BANK_KEY_LAPSE_RESCUE_COOLDOWN_MS = 90 * 24 * 60 * 60 * 1000;
