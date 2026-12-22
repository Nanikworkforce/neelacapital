# Neela Capital

Monorepo for Neela Capital Investments — **one backend** powers the whole product.

## Layout

- **`website/`** — main marketing website (`neelacapital.com`)
- **`portal/`** — portal frontend (`/portal`, `/admin`, `/manager`)
- **`backend/`** — Django API on Render (shared by website + portal)
- **`guest/`** — guest experience app (optional / separate)

## Single backend

Canonical API: `https://neela-backend-dfmg.onrender.com` (this is the live one — do not suspend it)

Used by main site (contact/inquiries, rentals), portal, admin, and manager.

## URLs

| Path | App |
|------|-----|
| `/` | Main website |
| `/portal` | Listings / tenant portal |
| `/admin` | Admin dashboard |
| `/manager` | Property manager dashboard |

## Deploy notes

- **Hostinger:** CI builds `website/` + `portal/`, assembles `website/dist/` (with `portal/` nested), then FTP uploads
- **Render:** Root Directory = `backend` — the live web service is `neela-backend-dfmg`. `neela-backend-96ia` is retired; never suspend `neela-backend-dfmg`
- Set `DATABASE_URL` to Hostinger MySQL; `LANDLORD_EMAIL` / `ADMIN_EMAIL` = `info@neelacapital.com`
- **Lease AI autofill (optional):** set `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey) on the Render backend (free tier). Groq/HF not required. `LEASE_AI_MODE=auto` (default).

## Optional services

Each stays off, and hidden from the site, until its keys are set on Render (web service and daily job). Names are in `backend/.env.example`.

- **Online rent payments (Stripe):** add a webhook in Stripe to `https://neela-backend-dfmg.onrender.com/api/stripe-webhook/` with these events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`, `charge.refunded`, `charge.dispute.created`. Try it with Stripe's test keys first.
- **Text reminders (Twilio):** only people who ticked the consent box are texted.
- **Tenant screening:** emails applicants your screening company's link; staff record the result.
- **Airbnb calendars:** no keys. Link each home in Short Stays → Calendar Manager.

## Backups

`python backend/backup_database.py` saves a copy of the live database to `backend/backups/`. It holds tenants' personal details, so keep it private. Restore steps are at the top of that file.

## Checks

Every push to `main` runs the backend tests, portal tests and type check first; the site is published only if they pass.

## Rent balances

Each month's rent is its own bill, and rent received pays the oldest unpaid month first (`backend/api/rent_ledger.py`). To see whose balance would change without saving anything: `python manage.py recalculate_balances --preview`.
