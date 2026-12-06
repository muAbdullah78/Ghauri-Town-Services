# Ghauri Town Services

Water-tanker booking and khata (ledger) system for Ghauri Town, Islamabad.

- **Resident Android app** (`mobile/`, Flutter): register, book a full/half tanker for today or the next 7 days,
  see your queue number and delivery window, record payments, view your khata and monthly invoices.
- **Super admin web console** (`admin-web/`, React): approve residents, plan each day (capacity, timing, cutoff,
  prices per phase), dispatch with one-tap WhatsApp, approve payments, run the khata, invoices, reports, audit log.
- **Backend** (`supabase/`): Postgres with row-level security; all business rules are database functions with an
  automated test suite.

Start with **[docs/PLAN.md](docs/PLAN.md)** (decisions, business rules, phases) and
**[docs/MANUAL_STEPS.md](docs/MANUAL_STEPS.md)** (the steps that need the owner's hands).

## Running the database tests

Requires Node 22 and a local PostgreSQL 16 (`postgres`/`postgres` on localhost:5432):

```bash
cd supabase/tests && npm install && npm test
```
