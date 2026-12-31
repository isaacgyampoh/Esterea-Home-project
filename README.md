# Esterea Home

Décor e-commerce **shop + interior services** for Esterea Home (Accra, Ghana).
Single React app: customers see the storefront; staff use the admin at `/#/admin`.

**Live:** https://estereahome.com · **Admin:** https://estereahome.com/#/admin

## Stack
- React 19 + Vite
- Supabase (Postgres) — data
- Cloudinary — product/service images
- Paystack (Mobile Money) — online checkout
- Deployed on Vercel (auto-deploys from `main`)

## Project structure
```
src/
  App.jsx              Storefront + routes to Admin (admin is lazy-loaded)
  index.css            Storefront styles (green-accent theme)
  lib/supabase.js      The one Supabase client, shared by store and admin
  admin/
    Admin.jsx          Shell: auth, rail, drawer, router, toasts
    admin.css          Admin design system
    nav.js             Navigation config (single source of truth)
    lib/               auth, format, cloudinary, hooks, categories, stock
    ui/                Reusable primitives (Modal, Button, fields, Table, …)
    pages/             One file per feature (POS, Products, Services, …)
```

## Database setup
Run these in the Supabase SQL editor, in this order. Every file is
idempotent: safe to re-run, it only adds what is missing.

| File | What it does |
|---|---|
| `DATABASE_SETUP.sql` | Tables, default services, policies |
| `COLUMN_PATCH.sql` | Columns missing from tables that pre-date the rebuild |
| `VARIANTS_SETUP.sql` | Product variants (colour/size, each with own stock) |
| `WEBHOOK_SETUP.sql` | `payment_verified` flag for the Paystack webhook |
| `ORDERS_PATCH.sql` | Database-side order pricing, atomic stock, stock taken on verified payment |
| `PRODUCTION_SECURITY.sql` | Real access control: hashed credentials, row level security, idempotent POS sales. Needs the `pos-auth` function. Run after `ORDERS_PATCH.sql`, and never re-run `ORDERS_PATCH.sql` after it |

`DIAGNOSE_PAYMENTS.sql` is read-only troubleshooting for checkout.

**Deploy app code before running a patch.** The app falls back to the old
behaviour while a patch's functions are missing, so code-then-SQL is always
safe; SQL-then-code can briefly break checkout.

## Orders, payment and stock
- The browser never decides the price. `ORDERS_PATCH.sql` reprices every
  online order from products, promos (cheapest live one) and wholesale
  rules (applied when the cart holds the minimum across all variants),
  rejects anything over stock, and locks the amounts once saved.
- An order is only **verified** when the Paystack webhook confirms it
  (`supabase/functions/paystack-webhook`). That is also when its items
  leave stock — exactly once, however often Paystack retries.
  Redeploy after pulling: `supabase functions deploy paystack-webhook --no-verify-jwt`
- In the admin, **Online Orders → To fulfil** lists paid orders; mark them
  Fulfilled when sent. Cancelling a verified order returns its stock.
- POS sales, restocks, adjustments and voids change stock atomically
  (`adjust_stock()`), per variant where the product has variants.

## Access & roles
- **Admin** signs in with the admin password; **staff** with a 4–6 digit PIN.
  Both are checked server-side by the `pos-auth` Edge Function against bcrypt
  hashes, which returns a Supabase session. Row level security enforces the
  role on every request, so the public key alone reads nothing private.
  Deploy: `supabase functions deploy pos-auth --no-verify-jwt`.
- **Staff / Cashiers** sign in with a 4–6 digit PIN. They only see POS,
  Receipts, Online Orders, and Refunds. Every sale records who made it.

## Image uploads
Cloudinary unsigned preset **`esterea_unsigned`** on cloud **`dd6iapard`**.

## Receipts
80mm thermal printer. POS shows a printable receipt after each sale.

## Develop
```
npm install
npm run dev     # http://localhost:5173 — talks to the live Supabase project
npm run lint
npm run build
```

## Deploy
Push to `main` → Vercel auto-deploys (~60s).

## Admin app (PWA)
The admin installs as an app (manifest `public/admin.webmanifest`, worker
`public/sw.js`). The manifest is only added on `#/admin` URLs, so shoppers are
never offered it. The worker caches only the app shell and hashed `/assets/`;
pages are network-first so a deploy is picked up immediately, and it never
caches Supabase, Paystack or any other API response. Bump `VERSION` in
`sw.js` to force every installed copy to drop its caches.

## Known limitation: admin access is enforced in the browser
The admin password and staff PINs are checked by the database, but every
admin page then talks to Supabase with the same public anon key the
storefront uses, and the tables' policies allow that key to read and write
almost everything. Anyone who extracts the key from the site bundle can
read sales and customers or change products without signing in. Fixing
this means moving staff sign-in to Supabase Auth and tightening policies
so only authenticated staff can touch admin tables.

## Desktop POS app (`desktop/`)
Electron app for the shop tills. It opens the live admin, so data is always
production, and adds direct receipt printing and the cash drawer through a
bridge only estereahome.com may call (`desktop/preload.js`).

- Printers: installed Windows/macOS printers (driver), ESC/POS over USB or a
  built-in printer (raw through the spooler), ESC/POS network (port 9100),
  58 or 80 mm, plus a simulator that saves prints to files.
- Cash drawer: kicked through the receipt printer; opens on cash sales;
  manual opening for managers only. Settings per till in **POS Hardware**.
- Barcode scanners: keyboard-wedge, on the POS screen.
- `cd desktop && npm test` runs the hardware tests; `npm run sim-printer`
  starts a pretend network printer.
- Release: bump `version` in `desktop/package.json` and
  `public/desktop-version.json`, push a tag `vX.Y.Z`. GitHub Actions tests on
  Windows and macOS (including a real Windows spooler print), builds the
  installers and publishes the release; installed Windows apps update
  themselves from it. Downloads: estereahome.com/install.
