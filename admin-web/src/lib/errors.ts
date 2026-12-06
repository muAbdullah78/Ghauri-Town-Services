// Maps backend error codes (raised as P0001 with the code in `message`) to friendly English.
// Keep in sync with the codes raised in supabase/migrations/*.

const MESSAGES: Record<string, string> = {
  NOT_SIGNED_IN: 'You are signed out. Please sign in again.',
  NOT_ADMIN: 'This account is not an administrator.',
  NOT_REGISTERED: 'No household is registered for this account.',
  NOT_APPROVED: 'This household is not approved yet.',
  REGISTRATION_REJECTED: 'This registration was rejected.',
  ACCOUNT_SUSPENDED: 'This household is suspended.',
  NOT_FOUND: 'Not found. It may have been changed by someone else — refresh and try again.',
  INVALID_INPUT: 'Some details are invalid. Please check and try again.',
  INVALID_NAME: 'Enter a valid name (2–80 characters).',
  INVALID_PHONE: 'Enter a valid Pakistani mobile number, e.g. 0300 1234567.',
  INVALID_STREET: 'Enter a valid street (up to 40 characters).',
  INVALID_HOUSE_NUMBER: 'Enter a valid house number (up to 20 characters).',
  INVALID_PORTION: 'Enter a valid portion (up to 30 characters).',
  INVALID_PHASE: 'Choose a valid, active phase.',
  INVALID_PRICE: 'Enter a valid price (1–1,000,000).',
  INVALID_AMOUNT: 'Enter a valid amount.',
  INVALID_CAPACITY: 'Capacity must be between 0 and 1000.',
  INVALID_MINUTES: 'Minutes per delivery must be between 1 and 240.',
  INVALID_VEHICLES: 'Number of tankers must be between 1 and 50.',
  INVALID_CUTOFF: 'Cutoff time is out of range for this day.',
  INVALID_RANGE: 'Choose a valid date range (up to about 13 months).',
  INVALID_LINK_TARGET: 'That household cannot be linked to this registration.',
  INVALID_STATE: 'This action does not apply in the current state. Refresh and try again.',
  INVALID_TRANSITION: 'That status change is not allowed.',
  INVALID_TRANSACTION_REF: 'Transaction reference is too long.',
  INVALID_NOTE: 'Note is too long.',
  INVALID_TITLE: 'Enter a title (2–80 characters).',
  INVALID_MESSAGE: 'Enter a message (2–500 characters).',
  TOO_MANY_ANNOUNCEMENTS: 'Five announcements are already showing. End one before posting another.',
  INVALID_BOOKING: 'That booking does not belong to this household.',
  PHONE_IN_USE: 'This phone number is already used by another active household.',
  ALREADY_REGISTERED: 'This account already has an approved household.',
  REASON_REQUIRED: 'Please enter a reason (at least 3 characters).',
  DATE_OUT_OF_RANGE: 'That date is outside the booking window.',
  DAY_PAUSED: 'Booking for this day is paused.',
  CUTOFF_PASSED: 'The cutoff time for this day has passed.',
  CUTOFF_PASSED_CONTACT_PLANT: 'The cutoff has passed — contact the plant to cancel.',
  DAY_FULL: 'This day is full.',
  DAILY_LIMIT_REACHED: 'This household has reached the daily booking limit.',
  PRICE_NOT_SET: 'No price is set for this phase. Set prices in Settings or the Day Planner first.',
  PRICE_CHANGED: 'The price changed. Please review the new price and try again.',
  HOUSEHOLD_NOT_APPROVED: 'This household is not approved.',
  CANNOT_CANCEL: 'This booking can no longer be cancelled.',
  BOOKING_CANCELLED: 'This booking is cancelled.',
  CLAIM_NOT_PENDING: 'This payment claim is no longer pending.',
  SCREENSHOT_REQUIRED: 'A screenshot is required for online payments.',
  SCREENSHOT_NOT_FOUND: 'The screenshot upload was not found. Try uploading again.',
  SCREENSHOT_ALREADY_USED: 'That screenshot has already been used for another claim.',
  INVALID_SCREENSHOT: 'The screenshot path is invalid.',
  TOO_MANY_PENDING_CLAIMS: 'There are too many pending claims. Resolve some first.',
  OPENING_BALANCE_EXISTS: 'An opening balance already exists for this household.',
  UNDO_DELIVERY_INSTEAD: 'To reverse a delivery charge, undo the delivery in the Dispatch queue.',
  CANNOT_VOID_REVERSAL: 'A reversal entry cannot itself be voided.',
  ENTRY_ALREADY_CANCELLED: 'This entry is already voided or reversed.',
  MONTH_NOT_FINISHED: 'You can only generate invoices for a month that has finished.',
  IDEMPOTENCY_KEY_REUSED: 'Duplicate request detected. Refresh and try again.',
  CONFLICT: 'Someone else changed this at the same time. Refresh and try again.',
  ADMIN_ACCOUNT: 'Administrator accounts cannot be deleted here.',
  PHASE_NAME_EXISTS: 'A phase with this name already exists.',
};

export interface BackendError {
  code: string; // our business code, e.g. PRICE_CHANGED
  detail: string; // extra data, e.g. the new price
  message: string; // friendly text
}

export function toBackendError(err: unknown): BackendError {
  const e = err as { message?: string; details?: string; code?: string } | null;
  const raw = e?.message ?? 'UNKNOWN';
  // supabase-js puts our RAISE message in .message, our DETAIL in .details.
  const known = MESSAGES[raw];
  if (known) return { code: raw, detail: e?.details ?? '', message: known };
  if (raw.toLowerCase().includes('fetch') || raw.toLowerCase().includes('network')) {
    return { code: 'NETWORK', detail: '', message: 'Network problem. Check your connection and try again.' };
  }
  return { code: raw, detail: e?.details ?? '', message: raw === 'UNKNOWN' ? 'Something went wrong.' : raw };
}
