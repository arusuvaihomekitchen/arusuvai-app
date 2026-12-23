# Targeted functional fixes and isolated verification

Existing edits and Arusuvai styling are retained. No deployment is implied by this document.

## Run safely

Requirements: installed project dependencies, Node with native TypeScript support (verified on Node 26), and PostgreSQL binaries (`postgres`, `initdb`, `pg_ctl`).

```sh
node tests/isolated/run.mjs --build
```

Optional browser checks (use a locally installed Playwright module and browser):

```sh
ARUSUVAI_PLAYWRIGHT_MODULE=/absolute/path/to/playwright node tests/isolated/run.mjs --build
```

`ARUSUVAI_PG_BIN` may point to the directory containing the PostgreSQL binaries.

The runner creates its own temporary PostgreSQL cluster, database and secret-free application copy. It does not read .env, accept DATABASE_URL, or attach to an existing app/database. It applies setup and feature migrations only to its disposable database. Each feature migration is applied twice; concurrent performance indexes are applied as separate statements. Before API writes, tests verify the PostgreSQL data directory and an app-visible random fixture marker. The server and database stop on completion; logs and screenshots remain in the printed temporary directory. Browser requests outside the isolated app are blocked. Missing browser engines are reported as untested.

Unit-only checks (database tests intentionally skip without the owned fixture):

```sh
node --test tests/*.test.mjs
```

## Changed behavior

- Both admin quantity-skip endpoints record replacement boxes against a subscription. When more than one plan applies, callers must choose the plan. A single eligible plan can be selected unambiguously for legacy callers.
- Example: Plan A supplies 3 dinners, Plan B supplies 1. Skipping 1 from A schedules 3 dinners on that date and 1 replacement from A after its base end. B is unchanged. Skipping both plans extends both; undoing A restores only A.
- Screen and client CSV use the same active-meal, five-service-day expiry rule. Expired and upcoming meals do not qualify merely because another meal is active.
- Public onboarding, admin customer creation, onboarding approval and profile reactivation require usable map coordinates. Recognized short links are resolved with a bounded timeout; coordinates are stored as a canonical Google pin. Invalid links require the admin to update the pin. Activation cannot reuse a staff account as a customer.
- General customer history separately lists plan-specific skip quantities, plan numbers and pending/approved/rejected/cancelled status. It does not label a partially skipped delivery as wholly skipped. Failed/stale history loads no longer silently overwrite the selected month.
- Filter labels are associated with controls; existing appearance is retained.

## Coverage

Tests exercise real customer request/admin approval, exact replacement scheduling, undo, both overlapping plans, rejection/resubmission, legacy partial skip, full-skip restore, add/restore and stale quantities, completed-delivery protection, map validation/activation rollback, unpaid activation, client CSV expiry, installment validation/retry/reversal and concurrent payment writes. Pure tests cover expiry boundaries and map redirects, plus existing cache/quantity/route/subscription checks.

The optional browser script checks Chromium and WebKit when installed at 390px and 1440px: rice profile save, installment/reopen, rice filtering, admin plan skip, customer history, weekly menu, actual filtered/full Excel downloads, admin override lock/release, customer editing after release, document overflow and uncaught errors. This is viewport testing, not certification on real phones. Map tiles/fonts/external applications are excluded.

## Decisions and limits

- Approved export rule: Export filtered list applies the visible meal, diet, rice, rider, search and status filters to all workbook sheets. Export full day preserves every meal/customer for the date. Empty filtered results produce an empty workbook, never a full-day fallback.
- Approved override rule: Admin choices remain locked until the admin clicks Release admin override. Release preserves the current meal and clears both stored flags atomically. Customers may then change it only before cutoff. Completed/skipped deliveries remain protected. Customer/admin writes serialize on the customer to protect concurrent changes.
- Extra-box adjustments and plan-specific skips remain mutually guarded. Undo an existing adjustment/request before applying the other. Combining unassigned extra boxes with plan credits requires an explicit allocation rule.
- Subscription expiry remains service-date/approved-skip based. An Assigned, missing or Not Available record does not automatically earn replacement credit. Historical skip/delivery reconciliation and old ambiguous quantity overrides need confirmed records; no production data was inspected or corrected.
- Plans with skip history still have edit/delete restrictions. No automatic reassignment or deletion of historical requests was introduced.
- Schema verification is against a fresh local PostgreSQL database, not the deployed Supabase schema, provider roles/RLS or existing historical data.
- No actual call, WhatsApp send, Google navigation, production performance/load test or deployment verification is performed.

## Latest verification result

The approved changes passed 48 unit/integration tests (0 failures, 0 skips, 0 TODOs), TypeScript checking and a Next.js production build against the disposable backend. Chromium checks passed at 390px and 1440px, including both Excel downloads and the customer lock → admin release → customer edit flow, with no detected document overflow or uncaught page errors. WebKit was not installed and remains unverified. Existing middleware deprecation and jose Edge-runtime build warnings remain; the build succeeded. These results do not establish the deployed schema or live deployment status.

## Future-plan home-page regression

Future-only meals show their start date instead of a Scheduled card under Today’s Meals. Placeholders require active per-meal coverage with boxes due today; genuine delivery records for today remain visible. Active lunch with future dinner, start-today boundaries and overlapping dinner plans are covered by `tests/isolated/clientHomeChecks.mjs` at 390px and 1440px. The meal picker ignores late responses for previously selected dates; the browser test intentionally delays today’s response until after tomorrow’s options. All 48 unit/integration tests, both Chromium viewport runs, TypeScript and the production build passed. This change requires no SQL migration. WebKit remains unavailable locally.
