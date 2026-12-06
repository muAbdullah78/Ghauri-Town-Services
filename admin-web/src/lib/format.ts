// All display formatting uses Asia/Karachi so the admin sees the same clock as the plant.
const TZ = 'Asia/Karachi';

export function money(amount: number | string | null | undefined): string {
  const n = Number(amount ?? 0);
  const sign = n < 0 ? '-' : '';
  return `${sign}Rs ${Math.abs(n).toLocaleString('en-PK')}`;
}

/** Signed balance with a word: "Rs 3,000 due" / "Rs 500 advance" / "Settled". */
export function balanceLabel(n: number): string {
  if (n > 0) return `${money(n)} due`;
  if (n < 0) return `${money(-n)} advance`;
  return 'Settled';
}

export function dateLong(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = iso.length <= 10 ? new Date(`${iso}T00:00:00+05:00`) : new Date(iso);
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ }).format(d);
}

export function dateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = iso.length <= 10 ? new Date(`${iso}T00:00:00+05:00`) : new Date(iso);
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: TZ }).format(d);
}

export function time(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ }).format(new Date(iso));
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return `${dateShort(iso)}, ${time(iso)}`;
}

/** "07:00:00" (a Postgres time) -> "7:00 AM". */
export function clockFromTime(t: string | null | undefined): string {
  if (!t) return '—';
  const [h, m] = t.split(':');
  const hour = Number(h);
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${m} ${ampm}`;
}

export function windowLabel(start: string | null, end: string | null): string {
  if (!start) return '—';
  return `${time(start)} – ${time(end)}`;
}

/** Today in Asia/Karachi as YYYY-MM-DD (for <input type=date> and API calls). */
export function todayKarachi(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
}

/** Build a timestamptz string for a Karachi local date+time, e.g. ("2026-12-11","18:00") -> ISO. */
export function karachiTs(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm.length === 5 ? `${hhmm}:00` : hhmm}+05:00`).toISOString();
}

/** Extract "HH:MM" (Karachi) from a timestamptz, for <input type=time>. */
export function timeInputValue(iso: string | null | undefined): string {
  if (!iso) return '18:00';
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(new Date(iso));
}

/** The Karachi calendar date of a timestamptz (YYYY-MM-DD). */
export function dateInputValue(iso: string | null | undefined): string {
  if (!iso) return todayKarachi();
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso));
}
