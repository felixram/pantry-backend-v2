# Vantory API

Backend for **[Vantory](https://govantory.com)**, an inventory and purchasing app for restaurants and small businesses.

**[Try the live demo](https://govantory.com/demo)** (read-only, sample data; no sign-up needed)

I manage a restaurant in Brooklyn. Every week I counted stock on paper, guessed what to reorder, and checked supplier invoices by hand. I built Vantory to do that work for me: count stock from a phone, get reorder suggestions, and let invoices emailed by suppliers enter themselves.

> Frontend (Next.js): [`vantory-frontend-v2`](https://github.com/felixram/vantory-frontend-v2)

---

## What it does

| Area | Features |
| --- | --- |
| **Products and suppliers** | Products with SKUs, aliases, unit conversions (case → lb → oz), price history and cost analysis; suppliers with their own catalogs |
| **Multi-location stock** | Stock per location, minimum levels, low/out-of-stock status, and a log of every stock movement with a reason |
| **Inventory counts** | Staff count stock from a phone through a magic link (no account needed); a manager reviews, approves or rejects, and approval updates stock |
| **Purchase orders** | Suggested POs based on counts and expected usage; approval workflow; full PO lifecycle with an audit log |
| **Invoice intake (AI)** | Suppliers email invoices to an inbound address → files stored in Cloudflare R2 → Google Gemini extracts line items → items are matched to products and open POs → a person confirms |
| **Teams and tenants** | Multi-tenant data isolation; role-based access (user, manager, admin, plus a platform owner) enforced in tRPC middleware |
| **Safety nets** | Soft delete with restore, audit logs on core tables, scheduled purge jobs, and an email queue with retries |

## Tech stack

- **Language:** TypeScript (Node.js 22+)
- **API:** Express 5 + tRPC 11, with Zod validation on every input
- **Database:** PostgreSQL + Drizzle ORM (80 migrations)
- **Auth:** Clerk (users and organizations, synced by webhook) + signed magic-link tokens for counts
- **Integrations:** Resend (outbound and inbound email), Google Gemini (invoice extraction), Cloudflare R2 via the S3 SDK (file storage)
- **Ops:** Pino structured logging, Helmet, rate limiting, `/health` checks; deployed on Railway with a separate hourly cron service
- **Testing:** Vitest + Supertest; unit tests for pure logic and integration tests against a real Postgres
- **CI:** GitHub Actions runs a type check, migrations and the full test suite on every push and pull request

## Architecture

```mermaid
flowchart LR
  FE["Next.js frontend"] -->|"tRPC (typed)"| API["Express + tRPC API"]
  Phone["Staff phone (magic link)"] --> FE
  Clerk["Clerk"] -->|"user webhooks"| API
  Supplier["Supplier email"] --> Resend["Resend inbound"] -->|"webhook"| API
  API --> PG[("PostgreSQL")]
  API --> R2[("Cloudflare R2")]
  API --> Gemini["Gemini: invoice extraction"]
  Cron["Railway cron (hourly)"] -->|"/api/cron/*"| API
```

```
src/
  db/schema/        Drizzle tables (products, stock, POs, invoices, audits…)
  server/
    routers/        tRPC routers, one per domain
    controllers/    one file per operation (create, approveCount, confirmInvoice…)
    webhooks/       Clerk and Resend inbound handlers
    trpc.ts         auth middleware: authed, admin, owner procedures
  utils/            pure logic: money, unit conversion, stock status, PO totals, taxes
  __tests__/        unit/ and integration/
drizzle/            SQL migrations
cron/               hourly job runner (separate Railway service)
```

### Design decisions

- **tRPC instead of REST:** the frontend and backend share types, so changing an API breaks the build instead of production.
- **Money rounded to whole cents in one tested module** (`utils/money.ts`, `discountMath.ts`, `poTotals.ts`): so invoice totals never drift by a cent, and the frontend uses an identical copy.
- **One stock-status function** (`utils/stockStatus.ts`): status had been computed in six different places that disagreed, so they now share one tested function.
- **A person confirms every AI result:** Gemini drafts the invoice and a person confirms it before stock or costs change. Extraction failures are recorded and shown on an owner reliability page.
- **Migrations run on boot in production:** Railway's pre-deploy hook sometimes hung, so the app migrates itself before it starts serving requests.

## Running locally

Requirements: Node 22+ and PostgreSQL (or Docker).

```bash
git clone https://github.com/felixram/pantry-backend-v2.git
cd pantry-backend-v2
npm install
cp .env.example .env          # set DATABASE_URL and JWT_SECRET at minimum
npm run m                     # apply migrations
npm run seed:demo             # optional: sample restaurant data
npm run dev                   # http://localhost:3030
```

Without API keys, email, AI extraction and file uploads are skipped or logged to the console, so you can run the core app with just a database.

## Tests

```bash
npm run test:run       # all tests
npm run test:coverage  # with coverage report
```

Integration tests cover the purchase-order lifecycle, partial inventory counts, the invoice pipeline (including Gemini failures), stock adjustments, currency handling and the email queue.

## How I built it

I built Vantory with Claude Code as a pair programmer. I wrote the requirements from my own restaurant workflow, reviewed and debugged the generated code, wrote tests for the business logic, and ran it in production. The early planning notes are in `aki-inventori.txt`.

## Roadmap

- [ ] Coverage threshold in CI
- [ ] Supplier price comparison and reorder recommendations
- [ ] Real-time stock updates (WebSockets)

---

Built by **Felix Ramirez**: [LinkedIn](https://www.linkedin.com/in/felixramramirez/) · [GitHub](https://github.com/felixram)
