# ArunTech — Inspection Report Automation System

Full-stack inspection-report management application (Next.js App Router + Prisma/SQLite).
Generates pixel-accurate PDF and Word reports for 25 report types across 13 equipment
categories (Piping, Vessel, Tank, Metro, VBT, ECT, RFET, Hardness, UT (GOV), RLA, Borescope,
Hose Scope, Tank RLA), with an admin/employee workflow (Draft → Submitted → Approved /
Returned), client & plant management, drawing/photo uploads, audit logging, and e-mail
driven Google OAuth sign-in.

---

## 1. Required Node.js version

- **Node.js 20 or newer** (developed and tested on Node 20.x / 22.x).
- The production `start` script uses **bun**; for local development `npm run dev` is enough
  (no bun required). Install bun only if you want to run the standalone production build.

Check your version:

```bash
node -v   # should print v20.x or newer
```

## 2. Install dependencies

```bash
npm install
```

(`package-lock.json` is included — use `npm ci` for an exact reproducible install.
A `bun.lock` is also present for bun users; do not mix the two in the same checkout.)

## 3. Configure environment variables

Copy the provided example and adjust if needed:

```bash
cp .env.example .env
```

| Variable       | Required | Example value                | Purpose                          |
| -------------- | -------- | ---------------------------- | -------------------------------- |
| `DATABASE_URL` | yes      | `file:../db/custom.db`       | SQLite database file (see below) |

No other environment variables are required. The example file contains placeholder
values only — never commit a real `.env`.

## 4. Configure the database

The application ships with a **populated SQLite database** at:

```
db/custom.db
```

It contains the clients, plants, employees, pipe-standards reference data, saved
reports and their measurements. `db/backups/` and `db/approved-pdfs/` ship alongside it.

Point `DATABASE_URL` at it. Prisma resolves `file:` URLs **relative to
`prisma/schema.prisma`**, so the correct value for this repository layout is:

```
DATABASE_URL="file:../db/custom.db"
```

(An absolute path such as `file:/home/you/ArunTech/db/custom.db` works as well —
use whatever matches where you extracted the project.)

## 5. Prisma generate + safe migrations

```bash
npm run db:generate     # prisma generate — creates the Prisma client (always run after install)
```

Schema sync options:

```bash
npm run db:migrate      # prisma migrate dev — applies the SQL files in prisma/migrations/
```

> ⚠️ The included `db/custom.db` already matches the schema — if you simply want to run
> the app with the shipped data you normally do **not** need to migrate. Avoid
> `npm run db:push` / `db:reset` on the shipped database unless you intend to change
> the schema, because they can alter/erase existing data.

## 6. Start the development server

```bash
npm run dev
```

First request to each route compiles on demand, so the first page load can take a
little while.

## 7. Access the local website

Open:

```
http://localhost:3000
```

Sign in on the login screen. Accounts live in the shipped database (see `db/custom.db`,
table `User`); the password hashes are handled by the app's own auth module
(`src/lib/auth.ts`, `src/lib/password.ts`).

> **Export note:** in this export every `User.passwordHash` was reset to the development
> password **`ArunTech@123`** (and `googleId` cleared) by `scripts/scrub-db-for-export.ts`,
> so no real credentials leave the machine. Sign in with the account's **email** and
> `ArunTech@123`, then change the password from the app. All clients, plants, employees,
> standards, reports and measurements are preserved exactly as they were.

## 8. Uploads and storage directories

User-generated files are stored outside the database, under these folders (all
included in the export with their existing content preserved):

| Directory              | Content                                                |
| ---------------------- | ------------------------------------------------------ |
| `storage/photos/`      | Inspection photographs                                 |
| `storage/drawings/`    | Uploaded drawings (isometrics, vessel drawings, …)     |
| `storage/certificates/`| Equipment & inspector certificates                     |
| `storage/logos/`       | Client logos (mapped per client in `src/lib/rla-logos.ts`, `client-logo-mapping.ts`) |
| `storage/pdfs/`        | Generated report PDFs                                  |
| `storage/tank-rla/`    | Tank RLA attachments                                   |
| `db/approved-pdfs/`    | Approved (signed) report PDFs                          |

Nothing needs to be created manually — the app writes into these folders at runtime.
Keep them writable; if you move the project, move `storage/` and `db/` together with
the source so report file references stay valid.

---

## Project layout (key folders)

```
src/app/            Next.js App Router pages + all API routes
src/components/     UI components and per-module report views (12+ report modules)
src/lib/            Domain logic, PDF/Word generators, references, auth
prisma/             schema.prisma + SQL migrations
db/                 SQLite database + backups + approved PDFs
storage/            Uploaded/generated assets (see table above)
public/             Static assets (logos, icons, pdf worker, report-category card backgrounds)
docs/               Operational docs (e.g. restore-procedure.md)
tests/              Sandbox build/test scripts
```

The New Inspection Report page renders its thirteen category cards from
`src/lib/report-categories.ts` (the same source the sidebar category menu uses);
the card artwork lives in `public/images/report-categories/<category>.jpg`.

## Useful scripts

| Script               | What it does                              |
| -------------------- | ----------------------------------------- |
| `npm run dev`        | Dev server on port 3000                   |
| `npm run build`      | Production build (standalone output)      |
| `npm run start`      | Run the production build (uses bun)       |
| `npm run lint`       | ESLint                                    |
| `npm run db:generate`| Prisma client generation                  |
| `npm run db:migrate` | Prisma migrate dev                        |
