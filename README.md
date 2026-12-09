# Bazaario — multi-vendor marketplace

A working marketplace with a microservices backend and one React app for shoppers,
sellers and admins.

- **Customers** browse one catalog, add products from many shops, and check out once.
- **Vendors** get a shop, list products, watch stock, and fulfil only their own order lines.
- **Admins** approve shops, moderate listings, manage orders and roles, and see revenue.

## Architecture

```
Browser  ──►  gateway :3000  ──►  auth :4001      users, JWT, roles
                    │              vendors :4002   shops, approval, suspension
                    │              catalog :4003   products, stock reservation
                    └────────────► orders :4004    checkout, line fulfilment, stats
                                        │
                                   PostgreSQL
                          schema auth | vendors | catalog | orders
```

Each service has its own Express app, its own Postgres **schema** (`auth`, `vendors`,
`catalog`, `orders`), its own tables, and its own database pool. No service reads
another service's tables.

Service-to-service calls use an internal key (`x-internal-key`):

| Caller  | Callee   | Why |
| ------- | -------- | --- |
| auth    | vendors  | create the pending shop when a seller registers |
| vendors | catalog  | archive a shop's listings when an admin suspends it |
| catalog | vendors  | resolve shop names for listings |
| orders  | catalog  | reserve stock and price the cart in a transaction |
| orders  | vendors  | find the seller's shop and fetch shop names |

Two run modes, same code:

1. **Localhost microservices** — five processes + Vite dev server.
2. **Single process (hosted)** — `apps/standalone` mounts all four services under
   `/api/*` and serves the built React app on one port. One process, one Postgres.

You can also run the separate services in production with your own process manager;
nothing in the code requires the single-process mode.

## Quick start (localhost)

Requirements: Node 20+, npm, and Docker (for Postgres) or any Postgres 14+ server.

```bash
cp .env.example .env      # change the secrets for anything public
npm install
npm run db:up             # Postgres 16 in Docker on :5432
npm run seed              # creates schemas, demo users, shops, products, one order
npm run dev               # services + gateway on :3000, Vite on :5173
```

Open http://localhost:5173. The Vite dev server proxies `/api` to the gateway on
port 3000.

Demo accounts:

| Role     | Email                  | Password     |
| -------- | ---------------------- | ------------ |
| Admin    | admin@bazaario.test    | admin12345   |
| Vendor   | mira@bazaario.test     | vendor1234   |
| Vendor   | theo@bazaario.test     | vendor1234   |
| Customer | sam@bazaario.test      | customer1234 |

`npm run seed` resets those demo passwords. The admin user is also created on
auth-service boot from `ADMIN_EMAIL` / `ADMIN_PASSWORD` if no such user exists.

Without Docker: point `DATABASE_URL` at any Postgres database, then run `npm run seed`.

## Commands

| Command | What it does |
| ------- | ------------ |
| `npm run dev` | gateway, four services, Vite (hot reload) |
| `npm run dev:services` | backend only |
| `npm run dev:web` | Vite only |
| `npm run build` | compile shared lib, services and the web app |
| `npm run build:web` | production React build |
| `npm run seed` | demo data (idempotent) |
| `npm start` | single-process app from `dist/` on `PORT` |
| `npm run db:up` / `db:down` | local Postgres container |

## Hosted deployment

### Option A — one container (simplest)

```bash
docker compose --profile full up --build
```

Open http://localhost:3000. The image builds the web app and runs all services in
one Node process (`npm start`).

For a platform such as Render, Railway or Fly.io:

1. Create a managed Postgres database.
2. Deploy this repository with the included `Dockerfile`.
3. Set environment variables:

```
DATABASE_URL=postgres://…        # from your database provider
JWT_SECRET=<long random string>
INTERNAL_API_KEY=<long random string>
PORT=3000
ADMIN_EMAIL=you@example.com
ADMIN_PASSWORD=<strong password>
CORS_ORIGIN=https://your-domain.example
SEED_DEMO_DATA=false            # true only for a demo deployment
DATABASE_SSL=true               # only when your database needs TLS
APP_URL=https://your-domain.example
RAZORPAY_KEY_ID=rzp_live_…      # skip to offer cash on delivery only
RAZORPAY_KEY_SECRET=…
RAZORPAY_WEBHOOK_SECRET=…
CURRENCY=INR
```

The schema and tables are created automatically on boot. Then run the seed once if
you want demo data: `npm run seed` (from a shell with the same `DATABASE_URL`).

### Option B — Render blueprint (one command) + CI/CD

`render.yaml` in the repository root describes the hosted setup:

- one Docker web service built from `Dockerfile` (all four services and the web app in one process)
- one managed Postgres database, wired into `DATABASE_URL`
- generated `JWT_SECRET` and `INTERNAL_API_KEY`
- `SEED_DEMO_DATA=false`, so the live shop starts empty (real accounts only)

Steps:

1. Push this repository to GitHub (the workflows live in `.github/workflows`).
2. In Render choose **New → Blueprint**, select the repository and apply `render.yaml`.
   Render creates the database and the web service, and deploys on every push to `main`.
3. Copy the service URL (for example `https://bazaario.onrender.com`) and add it to the
   GitHub repository:
   - secret `RENDER_DEPLOY_HOOK_URL` — Render service → **Settings → Deploy Hook**
   - variable `APP_URL` — the public service URL, used by the deploy check

What the CI/CD does:

| Workflow | When | Steps |
| -------- | ---- | ----- |
| `.github/workflows/ci.yml` | every push and pull request | install, typecheck and build, seed a Postgres service container, start the app, run `scripts/smoke.mjs` |
| `.github/workflows/deploy.yml` | push to `main`, or manual run | verify the build, trigger the Render deploy hook, wait until `/api/health` answers |
| `.github/workflows/keepalive.yml` | every 10 minutes, or manual run | request `/api/health` so the free service does not sleep |

Run the same smoke test locally:

```bash
npm run build && npm run seed && npm start
echo   # in another shell:
APP_URL=http://localhost:3000 node scripts/smoke.mjs
```

Notes for a real shop:

- A fresh deployment starts empty: no demo accounts, shops or products. Set `ADMIN_EMAIL`
  and `ADMIN_PASSWORD` in Render, then sign in as that admin and approve real shops.
- `SEED_DEMO_DATA=true` loads the demo catalog. Use it only for a demo or a test site.
- To use an external managed Postgres (Neon, Supabase, RDS), set `DATABASE_URL` yourself and
  `DATABASE_SSL=true` when that provider requires TLS.

### Free hosting that does not sleep

Free hosts either sleep when idle or ask for a card. These are the working choices:

| Host | Free? | Card? | Sleeps? | Notes |
| ---- | ----- | ----- | ------- | ----- |
| Render free web service | yes | no | after 15 idle minutes, about 1 minute to wake | 750 hours a month, enough for one service 24/7 |
| Render + keep-alive ping | yes | no | no | `.github/workflows/keepalive.yml` pings every 10 minutes. The workflow needs the repository variable `APP_URL`. |
| Northflank Sandbox | yes | yes, a card for identity, not charged inside the free quota | no, always on | 2 services and 1 database, up to $20 of resources a month, Docker build from GitHub |
| Fly.io free plan | $5 of use a month | yes | no | 3 Machines, a small Postgres paid from the $5 |
| Google Cloud Run | yes, always-free limits | yes | no, cold start of a few seconds | 2M requests a month |

What this repository uses by default:

1. **Render free** for the app and the database, plus the keep-alive workflow, so the app
   answers right away. This needs no card.
2. **Neon free Postgres** (no card) when the data must outlive the Render free database.
   The Render free database is deleted 30 days after you create it.
3. **Northflank Sandbox** when a card for identity is fine and you want always-on with no
   ping. Choose **Docker** as the build type, connect the GitHub repository, add a Postgres
   add-on, and copy the same environment variables.

Keep-alive is free on GitHub: the scheduled workflow is part of your repository. GitHub can
start a scheduled run a few minutes late, and it stops the schedule after 60 days without
repository activity. As a backup, a free pinger such as cron-job.org can request
`https://<your-host>/api/health` every 10 minutes.

### Real data, not demo data

| Area | How it works |
| ---- | ------------ |
| Accounts | Real sign-up and login. Passwords are hashed with bcrypt. Roles are customer, vendor, admin. |
| Shops | A seller registers, gets a pending shop, and an admin approves or suspends it. |
| Products | Vendors create, edit, price, stock and archive their own listings. |
| Photos | Vendors upload a JPEG, PNG or WebP (up to 5 MB). The catalog service stores the bytes and serves them from `/api/catalog/images/:id`. An image URL also still works. |
| Stock | Reserved in a transaction at checkout, released on cancel or a failed payment. |
| Online payments | Real Razorpay payment links (UPI, card, netbanking). The order turns `paid` only when Razorpay sends a signed webhook. |
| Cash on delivery | The order stays `pending` until an admin sets it to `paid`. |

Online payments stay off until you add Razorpay keys. To turn them on:

1. Open the Razorpay dashboard → **Account & Settings → API Keys** and generate a key.
   Copy the key id into `RAZORPAY_KEY_ID` and the secret into `RAZORPAY_KEY_SECRET`
   (Render dashboard or `.env`).
2. Open **Account & Settings → Webhooks** and add `https://<your-host>/api/orders/razorpay/webhook`.
   Select the event `payment_link.paid`, set a secret, and copy the same secret into
   `RAZORPAY_WEBHOOK_SECRET`.
3. Set `APP_URL` to the public URL, for example `https://bazaario.onrender.com`.
   The shopper comes back to `<APP_URL>/orders?placed=<id>` after paying.
4. Restart the service. Checkout now shows **Pay online**, and
   `/api/orders/payment-methods` reports `card: true`.

How the money flows:

- Checkout creates a Razorpay payment link for the order total and sends the shopper to it.
- Razorpay calls the webhook after the payment. The signature (`x-razorpay-signature`,
  HMAC-SHA256 of the raw body) is checked, and then the order turns `paid`.
- A payment link that fails to open cancels the order and gives the stock back.
- Amounts are sent in the smallest currency unit (paise for INR), which is the same unit the
  app stores. Prices are shown in rupees and the default order currency is `INR`.

Use Razorpay **Test Mode** keys first. Never commit real keys.

### Option C — separate services

Deploy each workspace package as its own process:

| Package | Start command | Port env |
| ------- | ------------- | -------- |
| `@market/auth-service` | `node services/auth/dist/index.js` | `AUTH_PORT` |
| `@market/vendors-service` | `node services/vendors/dist/index.js` | `VENDORS_PORT` |
| `@market/catalog-service` | `node services/catalog/dist/index.js` | `CATALOG_PORT` |
| `@market/orders-service` | `node services/orders/dist/index.js` | `ORDERS_PORT` |
| `@market/gateway` | `node services/gateway/dist/index.js` | `GATEWAY_PORT` |

Set `AUTH_URL`, `VENDORS_URL`, `CATALOG_URL` and `ORDERS_URL` to the internal URLs of
the services (the gateway and the service-to-service calls use them). Build the web
app once (`npm run build:web`); the gateway serves `web/dist` when it exists. Or host
the static build on a CDN and set `VITE_API_URL` to the public gateway URL at build
time.

Notes:

- All services must use the same `DATABASE_URL`, `JWT_SECRET` and `INTERNAL_API_KEY`.
- The internal endpoints are protected by `INTERNAL_API_KEY`; keep them off the public
  internet when you deploy services separately.
- Online payments use Razorpay payment links; without the keys the online option is hidden and
  only cash on delivery is offered. Stock is real: it is reserved transactionally at checkout and
  released on cancellation.

## API

All paths are relative to the gateway. Everything except public catalog/shop reads
needs `Authorization: Bearer <token>`.

**Auth** `/api/auth`

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/register` | public | create customer or vendor account |
| POST | `/login` | public | get a JWT |
| GET | `/me` | any user | current profile |
| PATCH | `/me` | any user | change name |
| GET | `/users` | admin | list accounts |
| PATCH | `/users/:id/role` | admin | change a role |

**Vendors** `/api/vendors`

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/` | public | approved shops |
| GET | `/:slug` | public | shop page |
| GET | `/me` | vendor | own shop |
| POST | `/me` | vendor | create own shop if missing |
| PATCH | `/me` | vendor | update shop profile |
| GET | `/admin/all` | admin | all shops + counts |
| PATCH | `/admin/:id/status` | admin | approve / suspend |

**Catalog** `/api/catalog`

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/products` | public | search, filter, sort, paginate |
| GET | `/products/:id` | public | product detail |
| GET | `/categories` | public | category counts |
| GET | `/vendor/products` | vendor | own listings |
| POST | `/vendor/products` | vendor | add listing (shop must be approved) |
| PATCH | `/vendor/products/:id` | vendor | edit listing |
| DELETE | `/vendor/products/:id` | vendor | archive listing |
| GET | `/vendor/summary` | vendor | listing counts and stock value |
| GET | `/admin/products` | admin | moderate all listings |
| PATCH | `/admin/products/:id/status` | admin | set status |

**Orders** `/api/orders`

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/` | customer | checkout (reserves stock) |
| GET | `/my` | user | own orders |
| GET | `/payment-methods` | public | which payment options this site has |
| POST | `/:id/pay` | owner | new payment link for a pending online order |
| POST | `/:id/cancel` | owner/admin | cancel and restock |
| GET | `/vendor` | vendor | order lines for own shop |
| PATCH | `/vendor/items/:id` | vendor | mark line shipped/delivered |
| GET | `/vendor/stats` | vendor | sales totals |
| GET | `/admin/orders` | admin | all orders |
| PATCH | `/admin/orders/:id/status` | admin | set order status |
| GET | `/admin/stats` | admin | revenue, top shops |

Internal endpoints (`x-internal-key`): `/vendors/internal/*`, `/catalog/internal/*`.

## Data model

```
auth.users       id, name, email (unique, case-insensitive), password_hash, role, created_at

vendors.vendors  id, user_id (unique), name, slug (unique), description, logo_url,
                 status (pending|approved|suspended), timestamps

catalog.products id, vendor_id, name, description, price_cents, stock, category,
                 image_url, status (draft|active|archived), timestamps

orders.orders    id, customer_id, customer_name, status, subtotal_cents, shipping_cents,
                 total_cents, currency (INR), payment_method (card|cod), payment_ref, paid_at,
                 shipping_* fields, timestamps
orders.order_items
                 id, order_id, vendor_id, vendor_name, product_id, product_name,
                 image_url, unit_price_cents, quantity,
                 fulfillment_status (pending|shipped|delivered|cancelled)
```

Prices are stored as integer cents. `gen_random_uuid()` is used for ids (built into
Postgres 13+).

## Project layout

```
packages/shared/         db pool + schema migration, JWT, internal auth, errors, HTTP client
services/auth/           users, login, roles
services/vendors/        shops and approvals
services/catalog/        products, categories, stock
services/orders/         checkout, fulfilment, stats
services/gateway/        reverse proxy + static web host
apps/standalone/         all services in one process for hosting
web/                     React + Vite storefront, seller hub, admin console
scripts/seed.ts          demo data
```

To add a service: create `services/<name>` with the same `app.ts` / `index.ts` shape,
add its schema DDL, add a gateway route, and (for single-process mode) mount it in
`apps/standalone`. Keep its tables in its own schema.
