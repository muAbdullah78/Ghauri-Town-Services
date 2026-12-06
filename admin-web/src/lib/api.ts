import { supabase } from './supabase';
import { toBackendError, type BackendError } from './errors';

export class ApiError extends Error {
  code: string;
  detail: string;
  constructor(e: BackendError) {
    super(e.message);
    this.code = e.code;
    this.detail = e.detail;
  }
}

/** Calls a Postgres RPC and unwraps the result, throwing ApiError on failure. */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new ApiError(toBackendError(error));
  return data as T;
}

// ---------------------------------------------------------------- shared types
export type HouseholdStatus = 'pending' | 'approved' | 'rejected' | 'suspended' | 'deleted';
export type BookingStatus = 'booked' | 'confirmed' | 'dispatched' | 'delivered' | 'cancelled';
export type TankerType = 'full' | 'half';
export type ClaimStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export type PaymentMethod = 'cash' | 'online';
export type LedgerType = 'delivery_charge' | 'payment' | 'manual_charge' | 'adjustment' | 'opening_balance';
export type DayStatus = 'open' | 'paused';
export type DayAvailability = 'open' | 'paused' | 'full' | 'closed';

export interface Household {
  id: string;
  auth_user_id: string | null;
  has_app: boolean;
  name: string;
  phone: string | null;
  phase_id: string;
  phase_name: string;
  street: string;
  house_number: string;
  portion: string | null;
  status: HouseholdStatus;
  source: 'app' | 'admin';
  admin_notes: string | null;
  link_candidate_id: string | null;
  submitted_at: string;
  approved_at: string | null;
  rejection_reason: string | null;
  suspended_at: string | null;
  suspension_reason: string | null;
  app_account_deleted_at: string | null;
  created_at: string;
  balance: number;
  possible_duplicates: number;
}

export interface Booking {
  id: string;
  household_id: string;
  date: string;
  queue_number: number;
  tanker_type: TankerType;
  price: number;
  status: BookingStatus;
  created_via: 'app' | 'admin';
  note: string | null;
  created_at: string;
  confirmed_at: string | null;
  dispatched_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  people_ahead: number | null;
  window_start: string | null;
  window_end: string | null;
  cutoff_at: string;
  can_cancel: boolean;
}

export interface LedgerEntry {
  id: string;
  household_id: string;
  type: LedgerType;
  amount: number;
  payment_method: PaymentMethod | null;
  description: string;
  booking_id: string | null;
  entry_date: string;
  status: 'posted' | 'void';
  reversed_at: string | null;
  void_reason: string | null;
  created_at: string;
}

export interface PaymentClaim {
  id: string;
  household_id: string;
  booking_id: string | null;
  method: PaymentMethod;
  amount: number;
  approved_amount: number | null;
  transaction_ref: string | null;
  screenshot_path: string | null;
  /** Set when the screenshot file was removed (90 days after review, or on account deletion). */
  screenshot_deleted_at: string | null;
  note: string | null;
  status: ClaimStatus;
  submitted_at: string;
  reviewed_at: string | null;
  rejection_reason: string | null;
  review_note: string | null;
}

export interface Phase {
  id: string;
  name: string;
  sort_order: number;
  active: boolean;
  full_price: number | null;
  half_price: number | null;
  households: number;
}

export interface DayPlan {
  date: string;
  capacity: number;
  start_time: string;
  minutes_per_delivery: number;
  vehicles: number;
  cutoff_at: string;
  status: DayStatus;
  availability: DayAvailability;
  note: string | null;
  booked_count: number;
  last_queue_number: number;
  remaining: number;
  counts: Record<string, number>;
  estimated_end_if_full: string;
  price_overrides: { phase_id: string; full_price: number; half_price: number }[];
  updated_at: string;
}

export interface PlantConfig {
  plant_name: string;
  plant_phone: string | null;
  default_capacity: number;
  default_start_time: string;
  default_minutes_per_delivery: number;
  default_vehicles: number;
  default_cutoff_time: string;
  max_bookings_per_household_per_day: number;
  booking_horizon_days: number;
  wa_template_confirm: string;
  wa_template_dispatched: string;
  wa_template_delivered: string;
  invoice_prefix: string;
}

export interface Dashboard {
  today: string;
  today_plan: { capacity: number; booked: number; remaining: number; availability: DayAvailability; cutoff_at: string; start_time: string };
  today_status: Record<string, number>;
  tomorrow_booked: number | null;
  pending_households: number;
  pending_claims: number;
  pending_claims_amount: number;
  outstanding_total: number;
  households_with_dues: number;
  active_households: number;
  stale_undelivered: number;
  prices_missing: number;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  tone: 'info' | 'warning';
  show_until: string;
  notified: number;
  created_at: string;
  ended_at: string | null;
  /** Shown in the app right now (not ended, last day not passed). */
  live?: boolean;
}

export interface DueRow {
  id: string; name: string; phone: string | null; street: string; house_number: string; portion: string | null;
  phase_name: string; status: HouseholdStatus; has_app: boolean; balance: number;
  oldest_unpaid: string; days: number; last_payment_date: string | null;
}

export interface FinanceOverview {
  today: string;
  month: { from: string; billed: number; collected: number; collected_cash: number; collected_online: number };
  last_month: { from: string; billed: number; collected: number };
  deliveries: { delivered: number; full: number; half: number; cancelled: number };
  trend: { month: string; billed: number; collected: number }[];
  outstanding: { owed_total: number; owed_households: number; advance_total: number; advance_households: number };
  aging: { d0_30: number; d31_60: number; d61_90: number; d90_plus: number };
  oldest_dues: DueRow[];
  by_phase: { phase_name: string; households: number; owed: number }[];
  households: { approved: number; suspended: number; pending: number; without_app: number; new_this_month: number };
}

export interface DispatchItem {
  booking: Booking;
  household: {
    id: string; name: string; phone: string | null; has_app: boolean;
    phase_name: string; street: string; house_number: string; portion: string | null; balance: number;
  };
  messages: { confirm: string; dispatched: string; delivered: string };
}

// ---------------------------------------------------------------- API
export const api = {
  // identity / dashboard
  dashboard: () => rpc<Dashboard>('admin_dashboard'),
  financeOverview: () => rpc<FinanceOverview>('admin_finance_overview'),

  // announcements
  listAnnouncements: () => rpc<Announcement[]>('admin_list_announcements', { p_limit: 30 }),
  createAnnouncement: (p: { p_title: string; p_body: string; p_tone: 'info' | 'warning'; p_show_until: string; p_notify: boolean }) =>
    rpc<Announcement>('admin_create_announcement', p),
  endAnnouncement: (p_id: string) => rpc<Announcement>('admin_end_announcement', { p_id }),

  // households
  listHouseholds: (p_status: HouseholdStatus | null, p_search: string | null, p_limit = 100, p_offset = 0) =>
    rpc<{ total: number; items: Household[] }>('admin_list_households', { p_status, p_search, p_limit, p_offset }),
  getHousehold: (p_id: string) => rpc<HouseholdDetail>('admin_get_household', { p_id }),
  approveHousehold: (p_id: string, p_link_to: string | null = null) => rpc<Household>('admin_approve_household', { p_id, p_link_to }),
  rejectHousehold: (p_id: string, p_reason: string) => rpc<Household>('admin_reject_household', { p_id, p_reason }),
  suspendHousehold: (p_id: string, p_reason: string) => rpc<Household>('admin_suspend_household', { p_id, p_reason }),
  reactivateHousehold: (p_id: string) => rpc<Household>('admin_reactivate_household', { p_id }),
  createHousehold: (p: { p_name: string; p_phone: string; p_phase_id: string; p_street: string; p_house_number: string; p_portion: string | null; p_admin_notes: string | null }) =>
    rpc<Household>('admin_create_household', p),
  updateHousehold: (p: { p_id: string; p_name: string; p_phone: string; p_phase_id: string; p_street: string; p_house_number: string; p_portion: string | null; p_admin_notes: string | null }) =>
    rpc<Household>('admin_update_household', p),

  // phases & settings
  getPhases: () => rpc<Phase[]>('admin_get_phases'),
  upsertPhase: (p: { p_id: string | null; p_name: string; p_sort_order: number; p_active: boolean; p_full_price: number | null; p_half_price: number | null }) =>
    rpc<Phase>('admin_upsert_phase', p),
  updateConfig: (p_config: Partial<PlantConfig>) => rpc<PlantConfig>('admin_update_config', { p_config }),

  // day planner
  getDayPlans: () => rpc<DayPlan[]>('admin_get_day_plans'),
  updateDayPlan: (p: { p_date: string; p_capacity: number; p_start_time: string; p_minutes_per_delivery: number; p_vehicles: number; p_cutoff_at: string; p_status: DayStatus; p_note: string | null; p_expected_updated_at: string | null }) =>
    rpc<DayPlan>('admin_update_day_plan', p),
  setDayPhasePrice: (p: { p_date: string; p_phase_id: string; p_full_price: number | null; p_half_price: number | null }) =>
    rpc<DayPlan>('admin_set_day_phase_price', p),

  // bookings / dispatch
  createBooking: (p: { p_household_id: string; p_date: string; p_tanker_type: TankerType; p_price: number | null; p_override: boolean; p_note: string | null; p_idempotency_key: string }) =>
    rpc<Booking>('admin_create_booking', p),
  setBookingStatus: (p: { p_booking_id: string; p_status: BookingStatus; p_cash_collected: number | null; p_note: string | null }) =>
    rpc<Booking>('admin_set_booking_status', p),
  cancelBooking: (p_booking_id: string, p_reason: string) => rpc<Booking>('admin_cancel_booking', { p_booking_id, p_reason }),
  dispatchQueue: (p_date: string) => rpc<{ date: string; plan: DayPlan | null; items: DispatchItem[] }>('admin_get_dispatch_queue', { p_date }),

  // claims
  listClaims: (p_status: ClaimStatus | null, p_limit = 100, p_offset = 0) =>
    rpc<ClaimRow[]>('admin_list_claims', { p_status, p_limit, p_offset }),
  approveClaim: (p_claim_id: string, p_amount: number | null, p_note: string | null) => rpc<PaymentClaim>('admin_approve_claim', { p_claim_id, p_amount, p_note }),
  rejectClaim: (p_claim_id: string, p_reason: string) => rpc<PaymentClaim>('admin_reject_claim', { p_claim_id, p_reason }),
  signedProofUrl: async (path: string) => {
    const { data, error } = await supabase.storage.from('payment-proofs').createSignedUrl(path, 120);
    if (error) throw new ApiError(toBackendError(error));
    return data.signedUrl;
  },

  // khata
  recordPayment: (p: { p_household_id: string; p_amount: number; p_method: PaymentMethod; p_reference: string | null; p_note: string | null; p_idempotency_key: string }) =>
    rpc<LedgerEntry>('admin_record_payment', p),
  addManualCharge: (p: { p_household_id: string; p_amount: number; p_reason: string; p_idempotency_key: string }) =>
    rpc<LedgerEntry>('admin_add_manual_charge', p),
  addAdjustment: (p: { p_household_id: string; p_amount: number; p_reason: string; p_idempotency_key: string }) =>
    rpc<LedgerEntry>('admin_add_adjustment', p),
  setOpeningBalance: (p: { p_household_id: string; p_amount: number; p_note: string | null; p_idempotency_key: string }) =>
    rpc<LedgerEntry>('admin_set_opening_balance', p),
  voidEntry: (p_entry_id: string, p_reason: string) => rpc<{ entry_id: string; reversal_entry_id: string | null; balance: number }>('admin_void_entry', { p_entry_id, p_reason }),

  // invoices / reports / audit
  generateInvoices: (p_month: string) => rpc<{ month: string; created: number }>('admin_generate_invoices', { p_month }),
  listInvoices: (p_month: string) => rpc<InvoiceRow[]>('admin_list_invoices', { p_month }),
  report: (p_from: string, p_to: string) => rpc<Report>('admin_report', { p_from, p_to }),
  reportOutstanding: () => rpc<OutstandingRow[]>('admin_report_outstanding'),
};

// get_my_profile exposes plant basics; but admin reads config via admin_get_day_plans/settings.
// We fetch config through a dedicated read on plant_config (RLS lets authenticated read it).
export async function getConfig(): Promise<PlantConfig> {
  const { data, error } = await supabase.from('plant_config').select('*').eq('id', 1).single();
  if (error) throw new ApiError(toBackendError(error));
  return data as PlantConfig;
}

export interface HouseholdDetail {
  household: Household;
  link_candidate: Household | null;
  duplicates: { id: string; name: string; phone: string | null; status: HouseholdStatus }[];
  bookings: Booking[];
  ledger: LedgerEntry[];
  claims: PaymentClaim[];
  invoices: { id: string; month: string; invoice_number: string; closing_balance: number }[];
}

export interface ClaimRow {
  claim: PaymentClaim;
  household: { id: string; name: string; phone: string | null; street: string; house_number: string; phase_name: string; balance: number };
  booking: Booking | null;
  duplicate_ref_claims: number;
}

export interface InvoiceRow {
  id: string;
  household_id: string;
  invoice_number: string;
  month: string;
  name: string;
  phone: string | null;
  opening_balance: number;
  charges_total: number;
  payments_total: number;
  adjustments_total: number;
  closing_balance: number;
  generated_at: string;
}

export interface Report {
  from: string;
  to: string;
  deliveries: { day: string; full_count: number; half_count: number; total_count: number; amount: number }[];
  payments: { day: string; cash: number; online: number; total: number }[];
  totals: { delivered_count: number; delivered_amount: number };
  payment_totals: { cash: number; online: number };
}

export interface OutstandingRow {
  id: string;
  name: string;
  phone: string | null;
  street: string;
  house_number: string;
  portion: string | null;
  phase_name: string;
  status: HouseholdStatus;
  has_app: boolean;
  balance: number;
  last_payment_date: string | null;
}

export function newKey(): string {
  return crypto.randomUUID();
}
