# Ghauri Town Services — Master Plan

Status: **approved decisions locked** (2026-12-03). This document is the single source of truth.
When code and this document disagree, one of them is a bug — fix it, don't ignore it.

---

## 1. What we are building

| Piece | Who uses it | Tech |
|---|---|---|
| **Resident Android app** | ~500–1000 households | Flutter (Dart) |
| **Super admin web console** | Plant owner (`mandankhan0098@gmail.com`) | React + TypeScript + Vite + Tailwind |
| **Backend** | Both of the above | Supabase (Postgres + Auth + Storage + Edge Functions + pg_cron) |
| **Push notifications** | Residents | Firebase Cloud Messaging (Firebase project `ghauri-town-services-516706`, Spark plan — FCM is free) |
| **Web hosting** (console + privacy policy + account deletion page) | Everyone | Firebase Hosting (free on Spark) |

Out of scope (locked, from the PRD): other services (electrician, plumber, …), real in-app money movement,
automatic WhatsApp sending (until a WhatsApp Business account exists), driver logins, Urdu, multiple plants.

---

## 2. Decisions and why (incl. corrections to earlier advice)

| # | Decision | Why |
|---|---|---|
| D1 | **Supabase free plan** instead of Firebase Spark + Vercel/Render | Vercel Hobby is officially *non-commercial only* (a tanker business breaks its terms). Render free sleeps after ~15 min (30–60 s first load). New Firebase Spark projects cannot create Storage buckets, and Cloud Functions + Phone OTP need Blaze. Supabase free: no card, commercial use allowed, real Postgres (transactions, unique constraints, SQL reports — ideal for a money ledger), Auth, Storage, Edge Functions, cron in one place. |
| D2 | **Residents sign in with Google** (one tap). Phone number typed in registration and verified by the admin on WhatsApp/call before approval. | SMS OTP costs money everywhere. Every admin approval already happens by hand. No passwords to forget. |
| D3 | **Admin signs in with Google** too (`mandankhan0098@gmail.com`), and is authorised by a row in the `admins` table — not by email alone, not by a client-side claim. | Revoking an admin takes effect immediately. The second admin can be added later (PRD). |
| D4 | **Offline households + opening balances.** Admin can create households that have no app, book phone orders for them, and import notebook khata as an opening balance. A later app registration is *linked* by the admin. | Real-world transition from notebooks; elderly residents keep phoning in. Never auto-link by phone (anyone can type a phone number). |
| D5 | **House portions.** Optional `portion` field (Ground/Upper/…). Same address allowed but flagged to admin. Same phone for two active app accounts is blocked. | Multiple families per house are common. |
| D6 | **Per-phase prices.** Each phase has default full/half prices. Admin may override per phase per day. A booking snapshots its price. | User requirement. |
| D7 | **Money is whole rupees (integer)**. Ledger sign: `+` = resident owes plant (charges), `−` = paid/credit. Balance = sum of *posted* entries. | No floating point bugs; no ambiguity. |
| D8 | **Delivery window and "people ahead" are computed when read**, never stored. | They can never be stale or inconsistent. PRD asked for recomputation on every change — computing on read achieves the same with zero risk. |
| D9 | **Day availability is derived** (`closed` if past / cutoff passed, `paused` if admin paused, `full` if booked ≥ capacity, else `open`). Only admin intent (`open`/`paused`) is stored. | Stored `full`/`closed` flags drift out of sync. No "close past days" job is needed. |
| D10 | **Two counters per day**: `booked_count` (active bookings, checked against capacity) and `last_queue_number` (only ever increases). Cancelled numbers are retired forever. Both updated under a row lock. | Prevents queue-number collisions after cancellations; makes double booking impossible. |
| D11 | **Invoices are immutable data snapshots**; the PDF is rendered from the snapshot on the device / in the browser. | Saves free storage (1 GB), invoice can never change after generation. |
| D12 | **Period lock.** Once a month is invoiced, entries in that month are never voided — a reversing adjustment is posted in the current month instead. | Invoices always match the ledger. |
| D13 | **Account deletion is always possible** (in-app + web page, Play Store rule). If balance ≤ 0 → personal data anonymised. If dues are outstanding (or a tanker is on its way) → the app login is deleted, but the household's name/phone/address and ledger are retained as a debt record (disclosed in the privacy policy). A nightly job erases that record 30 days after it is settled (nothing owed, nothing open, no money or booking activity for 30 days). | Earlier advice to *block* deletion while owing money conflicts with Play policy. Retention for legitimate business purpose is allowed if disclosed. |
| D14 | Payment screenshots are compressed on the phone (max 1280 × 2400 px, JPEG quality 70, ≤ 2 MB — the bucket limit) and kept in a **private** bucket; admin sees them through short-lived signed URLs. Deleted 90 days after review. | Privacy (PRD risk) + free 1 GB storage lasts years. |
| D15 | ~~Nightly encrypted database backup via GitHub Actions.~~ **Not built** (kept in the backlog; only on request). | Supabase free plan has no downloadable backups; until then, download the CSV reports from the admin **Reports** page now and then. |
| D16 | Android package name: **`com.ghauritown.services`** | Permanent once uploaded to Play. Change it now or never. |

### Review of the earlier (Antigravity) critique — what we kept, fixed or dropped

1. Queue collision on cancellation — **kept** (D10).
2. People ahead — **kept, refined**: "people ahead" = undelivered (booked/confirmed/dispatched) bookings with a lower number. Window = planned slot, pushed later if today is running behind (see §4.4). Midnight overflow → planner warning.
3. Cancellation rules — **answered by you** (§4.3).
4. Price race — **kept**: client sends the price it showed; server rejects with `PRICE_CHANGED`. Plus idempotency keys.
5. Sign convention / partial approval — **kept + added**: admin may approve a *different* amount than claimed (claimed 3000, screenshot shows 2000), duplicate transaction-number warning.
6. Invoice opening balance — **kept** (§4.7).
7. Address normalisation + resubmit after rejection — **kept**, phase is a dropdown managed by admin.
8. Deletion vs khata — **changed** (D13).
9. Firebase signed-URL IAM permission — **not applicable** (Supabase signs URLs itself).
10. Settings screen for plant config — **kept** (Settings: plant, phases & prices, WhatsApp templates, defaults).
- "Vercel Hobby free API" — **rejected** (commercial use forbidden). "Render free" — **rejected** (cold starts).

### New gaps found in the PRD (now covered)

- Phone orders / residents without the app (D4).
- Existing notebook balances (D4, `opening_balance`).
- Admin booking on behalf of a household, with explicit, audited capacity/cutoff override.
- Cash collected at the door: admin marks *delivered + cash collected* in one action.
- Undo a mistaken "delivered" (charge is reversed, audited).
- Deliveries out of queue order are allowed (driver routing) — counts stay correct.
- Suspended household: cannot book; existing bookings stay until admin cancels them.
- Prices not set → booking blocked (`PRICE_NOT_SET`) instead of booking at Rs 0.
- Capacity lowered below already-booked count → existing bookings kept, day shows full.
- 12-tester / 14-day closed test for new personal Play accounts is on the **critical path** (§7).

---

## 3. Architecture

```
 Resident app (Flutter) ──┐                       ┌── Firebase Cloud Messaging (push)
                          ├─ HTTPS (JWT) ─ Supabase ┤
 Admin console (React) ───┘   Postgres RPCs        └── Storage (private payment proofs)
                              Row Level Security
                              pg_cron (daily day-plans, monthly invoices, push retry,
                                       nightly maintenance, erase settled households)
                              Edge Functions: push, delete-account, maintenance
```

**Security model (PRD: "clients never write business data directly")**
- Row Level Security is ON for every table. Clients have **no** INSERT/UPDATE/DELETE on any table.
- Every write is a Postgres function (`SECURITY DEFINER`, `search_path=''`) that reads the caller from the
  verified JWT (`auth.uid()`), never from a client-supplied household id.
- Residents can SELECT only their own rows. Other households' bookings are never visible — queue position
  is computed server-side.
- Admin functions check the `admins` table on every call. Every admin mutation writes `audit_log`.
- `audit_log` is append-only (trigger blocks UPDATE/DELETE, even for admins).
- The Supabase secret key (formerly the service-role key) and `FIREBASE_SERVICE_ACCOUNT_KEY` live only in Supabase secrets — never in the app,
  never in the web bundle, never in git.

**Repository layout**
```
supabase/migrations/   SQL schema, RLS, functions (numbered, applied in order)
supabase/functions/    Edge functions (Deno/TypeScript)
supabase/tests/        Database test suite (Node + vitest against a real Postgres)
admin-web/             React admin console + public privacy / delete-account pages
mobile/                Flutter resident app
.github/workflows/     CI (database tests, admin build, edge functions, Android build)
docs/                  This plan, setup guides, manual steps
```

---

## 4. Business rules (precise)

All times are **Asia/Karachi** (UTC+5, no DST), computed on the server.

### 4.1 Registration & approval
- Sign in with Google → fill name, phone (`03XXXXXXXXX`, stored `+923XXXXXXXXX`), phase (dropdown),
  street, house number, optional portion → status **pending**.
- Pending/rejected residents can edit and resubmit. Approved residents ask the admin to change address.
- Same phone already used by another app account (pending/approved/suspended) → `PHONE_IN_USE`.
- Same normalised address → allowed, flagged `possible duplicate` to admin.
- Phone matches an offline household → flagged `link candidate`; admin chooses *Approve as new* or
  *Link to existing* (existing history and khata are kept).
- Admin: approve / reject (reason) / suspend (reason) / reactivate. All audited, resident notified.

### 4.2 Calendar & booking
- Calendar = today + next 7 days. Days are created automatically from defaults (start time, minutes
  per delivery, capacity, cutoff time) and editable by the admin.
- A resident sees, per day: status (open / full / paused / closed), remaining slots, full & half price
  **for their phase**, cutoff time, their own bookings that day.
- Booking checks, in one transaction holding the day's row lock: household approved → date in range →
  day not paused → cutoff not passed → slots remaining → per-household daily limit (default 2, 0 = unlimited)
  → price set → price equals the price the resident saw (else `PRICE_CHANGED`).
- Each booking takes one slot (full or half — PRD assumption) and the next queue number.
- Idempotency key: a retried request returns the same booking, never a duplicate.

### 4.3 Cancellation
- Resident: own booking, while `booked` or `confirmed` **and** before the day's cutoff. After that → call/WhatsApp the plant.
- Admin: any booking before `delivered`, reason required.
- Cancelling frees the slot (booked_count − 1); the queue number is retired; everyone behind moves up.
- Advance payments stay as credit on the khata (no charge is ever posted for an undelivered booking).

### 4.4 Queue position & delivery window
- `slot index` = position among the day's non-cancelled bookings in queue-number order (0-based).
- Planned window start = day start time + slot index × minutes per delivery; width = minutes per delivery.
- Today only: if the plant is running behind, estimate = max(planned, now + undelivered-ahead × minutes).
- "People ahead" = undelivered (booked/confirmed/dispatched) bookings with a lower queue number.
- Delivered bookings show "Delivered at …"; cancelled show no window.

### 4.5 Dispatch & WhatsApp
- Dispatch queue lists the day in queue order with name, phone, address, tanker type, price, window, status.
- One tap opens `https://wa.me/923XXXXXXXXX?text=…` with a prepared message (templates editable in Settings):
  *confirmation request*, *dispatched*, *delivered*. The app cannot prove the message was sent (PRD risk).
- Status flow: booked → confirmed → dispatched → delivered (steps may be skipped). Mistakes can be undone
  (dispatched → back; delivered → back reverses the charge). All audited.
- Marking **delivered** posts exactly one `delivery_charge` (= booking price) to the khata — enforced by a
  unique index, so a double tap can never double-bill. Optional "cash collected Rs X" posts a cash payment.

### 4.6 Payment claims & khata
- Resident submits a claim any time (advance, after delivery, or "Clear balance"): cash, or online with a
  **mandatory screenshot** (transaction number optional but recommended). Optional link to a booking.
- Nothing counts until the admin approves. Admin may approve the full or a lower amount, or reject with reason.
  Duplicate transaction numbers are flagged. Resident may withdraw a pending claim.
- Approval posts a `payment` ledger entry (negative). Rejection changes nothing.
- Admin can also: record a payment directly (cash at the plant), add a manual charge (reason required),
  add an adjustment (reason required), set an opening balance, void an entry (reason required; see D12).
- Balance > 0 = resident owes; < 0 = advance credit.

### 4.7 Monthly invoices
- On the 1st of each month (05:00 PKT, retried on the 2nd) an invoice is generated for the previous month for every household
  with activity or a non-zero balance. Admin can also generate for any *finished* month. Idempotent:
  one invoice per household per month; re-running skips existing ones.
- Invoice = opening balance (before the month) + every posted entry in the month + closing balance (total due).
- Resident views it in the app and downloads/shares a PDF.

### 4.8 Reports & audit
- Deliveries by date and tanker type (count, amount). Payments by date and method. Outstanding khata by household.
- Audit log: actor, time, action, entity, details, IP and user-agent when available. Read-only, filterable.

### 4.9 Notifications (best effort)
- Approval/rejection/suspension, booking confirmed/dispatched/delivered/cancelled, payment approved/rejected,
  invoice ready. Stored in an in-app notification list *and* pushed via FCM. Failures never block business actions.
  In-app notifications are deleted after 180 days (nightly job).

### 4.10 Account deletion
- In-app (More → Delete my account) and web page (`/delete-account`). Future undispatched bookings are cancelled.
  See D13 for what is kept.

---

## 5. Build phases & milestones

| Phase | Work | Milestone (PRD) | Who |
|---|---|---|---|
| 0 | Plan, repo scaffold, CI | — | Claude |
| 1 | Database: schema, RLS, all business functions, full automated test suite (incl. concurrency + isolation tests) | foundation for all 8 | Claude |
| 2 | Supabase project + Google OAuth + Firebase setup; deploy database | — | **You** (guided) |
| 3 | Admin console: login, dashboard, residents, settings/phases, day planner, dispatch, claims, khata, invoices, reports, audit | M1, M3, M4 | Claude |
| 4 | Flutter app: sign-in, registration, status, calendar/booking, my bookings, payment claims, khata, invoices/PDF, notifications, profile/delete | M1, M2, M5–M7 | Claude |
| 5 | Edge functions (push, delete-account, maintenance), cron jobs, privacy policy | — | Claude |
| 6 | Release signing key, internal test on your phone, end-to-end QA on real devices | — | **You** + Claude |
| 7 | Play Console listing, Data safety, closed test **12 testers × 14 days**, production | M8 | **You** (guided) |

---

## 6. Free-tier budget (why we stay at Rs 0)

| Limit (Supabase free) | Our expected use |
|---|---|
| 500 MB database | ~50 MB/year (100 bookings/day + ledger) |
| 1 GB storage | ~300 KB × ~1,500 screenshots/month ≈ 450 MB/month **at worst** → screenshots are deleted 90 days after the plant reviews them, unsent uploads after a day (metadata kept); upgrade to Pro ($25/month) only when revenue justifies |
| 5 GB egress / month | Small JSON payloads; well within |
| 500k edge function calls / month | Push notifications, nightly maintenance and account deletions, ~10k/month |
| Pauses after 7 days with zero activity | Daily use keeps it awake; if it ever pauses, **Restore** it from the dashboard (free) |

---

## 7. Play Store critical path

Your account is a **personal account created in 2026**, so Google requires a **closed test with at least 12
testers opted in for 14 consecutive days** before you can apply for production. Start recruiting 12 real
residents with Gmail accounts **now** — that test should start the day the first usable build exists.

Also needed (Claude prepares the content, you click): privacy policy URL, account deletion URL, Data safety
form, content rating, app access instructions (a reviewer test account), store listing text, icon, screenshots.

---

## 8. Definition of done (PRD)

The app is live on Google Play, a real Ghauri Town household books a tanker through it, the admin confirms and
marks it delivered, and the payment or khata entry appears correctly — with the system holding ~100 deliveries
on a busy day (verified by an automated concurrency test: 150 simultaneous booking attempts on a 100-slot day →
exactly 100 succeed with queue numbers 1–100).
