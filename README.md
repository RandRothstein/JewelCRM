# JewelCRM

A jewellery CRM + ERM built with Next.js 15 App Router, TypeScript, Tailwind CSS v4, Prisma and SQLite (MySQL optional).

## How to run

```bash
npm install
cp .env.example .env        # then edit JWT_SECRET
npx prisma db push
npm run prisma:seed
npm run dev
```

Open http://localhost:3000 — `/` redirects to `/dashboard` when signed in, otherwise to `/login`.

Type-check with `npx tsc --noEmit`; lint with `npm run lint`.

## Demo users

| Role | Email | Password | 2FA |
| --- | --- | --- | --- |
| Owner | `owner@jewelcrm.local` | `Owner@123` | Yes |
| Manager | `manager@jewelcrm.local` | `Manager@123` | Yes |
| Greeter | `greeter@jewelcrm.local` | `Greeter@123` | No |
| Sales CRO | `sales@jewelcrm.local` | `Sales@123` | No |
| Sales CRO Two | `sales2@jewelcrm.local` | `Sales@123` | No |
| Marketing CRO | `marketing@jewelcrm.local` | `Marketing@123` | No |

Owner and Manager sign in with a second step. If they have set up an authenticator app (Settings → Security) they enter its code; otherwise a one-time code is sent to their phone over WhatsApp. With the mock WhatsApp provider the code is printed to the **server console** (`[2FA OTP for …]`).

Pages are restricted by role in middleware (not just hidden from the menu); every API also checks the role.

## Providers: mock by default, real when configured

All external services start as mocks so the app works end to end with no credentials. Switch each one in `.env` (see `.env.example` for every key) and restart.

| Service | Switch | Real provider | What you need |
| --- | --- | --- | --- |
| WhatsApp | `WHATSAPP_PROVIDER=meta` | Meta WhatsApp Cloud API | `WA_TOKEN`, `WA_PHONE_NUMBER_ID`, an approved template `WA_TEMPLATE_NAME` with one `{{1}}` body variable, `WA_VERIFY_TOKEN`, `WA_APP_SECRET` |
| Payments | `PAYMENT_PROVIDER=razorpay` | Razorpay Payment Links | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| RFID | `RFID_PROVIDER=reader` | Any reader that can POST JSON | `RFID_INGEST_KEY` |
| Database | `npm run db:mysql` | MySQL 8 (`docker compose up -d`) | `DATABASE_URL=mysql://jewelcrm:jewelcrm@localhost:3306/jewelcrm` |

Webhooks need a public HTTPS URL (set `APP_URL` to it; use a tunnel such as ngrok for local testing):

- **WhatsApp:** `GET/POST {APP_URL}/api/whatsapp/webhook` — subscribe to `messages` and `phone_number_quality_update`. Requests are checked against `X-Hub-Signature-256`.
- **Razorpay:** `POST {APP_URL}/api/payments/webhook` — events `payment_link.paid`, `payment_link.expired`, `payment_link.cancelled`. Requests are checked against `X-Razorpay-Signature`. Payments are only marked paid by this signed event, never by a screenshot. With the real provider the mock `/api/payments/confirm` page is disabled.
- **RFID reader:** `POST {APP_URL}/api/stock/scan` with header `x-rfid-key: RFID_INGEST_KEY` and body `{ "rackCode": "R-A1", "readerId": "handheld-1", "tags": ["JWL-1001#0001", "JWL-1003#0002"] }`. A tag starts with the SKU; anything after `#`, `:` or `/` is the piece serial. Repeated reads of one tag count once.

Switching the database: `npm run db:mysql` rewrites the Prisma provider (and marks long text columns `@db.Text`), then `npx prisma db push && npm run prisma:seed`. `npm run db:sqlite` switches back.

## PRACTICE_MODE

Controlled by the `practiceMode` setting (seeded `true`). While it is on, every WhatsApp message is sent to `PRACTICE_PHONE` (or the first staff phone) instead of the customer. Message cost is still logged to Monthly costs. Turn it off only when a real WhatsApp provider is connected.

## Feature map

| Area | Page | API |
| --- | --- | --- |
| Showroom floor (greeter check-in, CRO assignment, pieces, estimates with staff discount or offer code, end visit; works offline) | `/showroom` | `/api/visits` |
| Customers (stage filters, timeline incl. replies, bills and bookings, audited JSON export, WhatsApp reply simulator) | `/customers`, `/customers/[id]` | `/api/customers`, `/api/whatsapp/simulate` |
| Catalog (computed price, slow-mover badge, add, XLSX import) | `/catalog` | `/api/products`, `/api/catalog/import` |
| Sales & returns (live Jewel Master bill lookup against estimate, incremental Jewel Master sync) | `/sales` | `/api/sales` |
| Shifts (overlap rejection, staff notified) | `/shifts` | `/api/shifts` |
| Targets & incentive tiers (returns claw back) | `/targets` | — |
| Stock check (RFID scan or manual count, manager approval adjusts stock) | `/stock-check` | `/api/stock`, `/api/stock/scan` |
| Campaigns (stage segments, offer codes, personal store links, quality throttle, results) | `/campaigns` | `/api/campaigns` |
| Holds (24h, locked rate/price, max 2 active, deposit above threshold, deposit paid status) | `/holds` | `/api/holds` |
| Bookings (staff, WhatsApp and store requests; confirm, reminders) | `/bookings` | `/api/bookings` |
| Loyalty (points earned on bills, redeem points/coupons against making, coupon QR) | `/loyalty` | `/api/loyalty` |
| Feedback / NPS (WhatsApp replies, owner alerts) | `/feedback` | `/api/feedback` |
| Reports (sales net of returns, campaign results, coupons vs billing, slow movers, NPS) | `/reports` | `/api/reports` |
| Settings (security/2FA for everyone; gold rates, rules, providers, run jobs for managers) | `/settings`, `/settings/costs` | `/api/settings`, `/api/auth/totp` |
| Notifications bell | header | `/api/notifications` |
| Public store (hold, book a visit, pay deposit) | `/store/[token]` | `/api/store/[token]/hold`, `/api/store/[token]/book` |
| Payments | — | `/api/payments`, `/api/payments/webhook`, `/api/payments/confirm` (mock only) |

All mutating APIs require a valid session (401 for missing or pending-2FA sessions) or their own signature/key, and write to the audit log.

## How the main flows connect

**Sales.** Bills and returns stay in Jewel Master and are pulled directly from the Jewel Master (`njm`) database — either by looking up a bill number against an open estimate on `/sales`, or via the incremental background sync (`NJM_SYNC_ENABLED=true`, or **Sync now** for managers). `src/lib/sales.ts` then updates customer spend and stage, the CRO's monthly target, stock, the estimate/link/hold (marked converted), loyalty points and campaign results. A return reduces spend, claws back the CRO's target for the month it is recorded, and reverses points pro rata. Duplicate bill numbers are skipped.

**Offers.** One offer per estimate: an offer code replaces the staff discount, and personal and campaign offers never stack. Caps come from settings (`maxStaffDiscountPct`, `maxPersonalDiscountPct`, `maxCampaignDiscountPct`). Personal offers are single use; a campaign offer can be used once per customer who received it.

**WhatsApp replies.** Customers reply `HOLD` (holds the piece from their latest estimate), `BOOK` (visit request for staff to confirm), `STOP`/`START` (consent), or a score `0`–`10` after an NPS request. Anything else gets their personal store link. Scores of 6 or less, and bridal feedback, alert the owner.

**Campaign results.** A hold, visit/booking, payment or bill within `attributionDays` (14) of a campaign message is credited to that campaign. Sends pause when the WhatsApp quality rating is below `waQualityPauseBelow` and are capped at `waLowQualityDailyCap` per day below `waQualityThrottleBelow`.

**Offline showroom.** If the connection drops, check-ins and visit actions are saved on the device (with a reference so a replay can't create a duplicate) and sync automatically when the connection returns. In production builds a service worker also keeps the showroom page and its data available offline.

### Public store links

Creating an estimate in **Showroom** generates a customer link (`/store/<token>`); campaign and follow-up messages carry each customer's personal store link. After seeding, `/store/demo` is an anonymous catalog link and `/store/ananya-estimate` shows Ananya's estimate.

### Pricing

`price = weight × current purity rate + making + stones − discount`, using the latest `GoldRate` for each purity (set under **Settings**). Products with a `priceOverride` use that fixed price instead.

## Background jobs

`runAllJobs` sends day-2/day-5 estimate follow-ups (day 5 with a coded personal offer), expires and reminds holds, sends booking reminders (day before and `bookingReminderHours` before), asks for NPS `npsDelayHours` after a visit, notifies staff of upcoming shifts, expires loyalty points and coupons, and marks inactive customers LAPSED.

Run it any of three ways:

- **In the app:** `JOBS_ENABLED=true` runs it every `jobsIntervalMinutes` (single server).
- **Scheduler:** `POST /api/jobs/followups` with header `x-cron-secret: CRON_SECRET` (e.g. Windows Task Scheduler or cron every 15 minutes).
- **By hand:** Settings → "Run background jobs now" (managers).

## Languages

UI strings live in `src/lib/i18n/en.ts` and are read with `t(key)`. To add a language, create e.g. `src/lib/i18n/hi.ts` with the same keys, register it in `src/lib/i18n/index.ts`, and set `NEXT_PUBLIC_LOCALE`.

SQLite is used locally through `DATABASE_URL=file:./dev.db`.

## Import & live sync from Jewel Master (`njm`)

One-way load of customers, in-stock tags, gold rates, sales staff, bills/returns, and loyalty into the CRM DB (accounting and passwords stay in MariaDB):

```bash
# set NJM_HOST / NJM_USER / NJM_PASSWORD / NJM_DATABASE in .env (see .env.example)
npm run import:njm
```

Re-running clears previous commercial demo rows, keeps the six seed logins, and sets the sync watermark (`njmLastSyncAt`). If visits already exist in the CRM, pass `--reset` to confirm wiping showroom history.

After the initial load, set `NJM_SYNC_ENABLED=true` (and optionally `NJM_SYNC_MINUTES=5`) so new bills and returns sync incrementally without touching existing CRM data, or click **Sync now** on `/sales`.
