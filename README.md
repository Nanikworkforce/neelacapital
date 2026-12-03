# Neela Capital

Monorepo for Neela Capital Investments — **one backend** powers the whole product.

## Layout

- **`website/`** — main marketing website (`neelacapital.com`)
- **`portal/`** — portal frontend (`/portal`, `/admin`, `/manager`)
- **`backend/`** — Django API on Render (shared by website + portal)
- **`guest/`** — guest experience app (optional / separate)

## Single backend

Canonical API: `https://neela-backend-96ia.onrender.com`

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
- **Render:** Root Directory = `backend` — keep only **one** web service (`neela-backend-96ia`); suspend `neela-backend-dfmg`
- Set `DATABASE_URL` to Hostinger MySQL; `LANDLORD_EMAIL` / `ADMIN_EMAIL` = `info@neelacapital.com`
- **Lease AI autofill (optional):** on the Render service set free API keys — `GROQ_API_KEY` (Llama text) and/or `GEMINI_API_KEY` (Google AI Studio Flash for scans). `LEASE_AI_MODE=auto` (default). No self-hosting / no Hugging Face GPU required.
