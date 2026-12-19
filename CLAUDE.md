# CLAUDE.md

Practical notes for working in this repo. The app is Lineup Lab: the web app
is `artifacts/baseball-lineup`, the API is `artifacts/api-server`, and the
database schema is `lib/db` (Drizzle).

## Deployment (Railway)

- One Railway service, "Lineup Lab" in project `lineuplab`, defined in
  `.railway/railway.ts` (build and start commands live there). It deploys
  from `main` on GitHub (`ajpettersen/lineuplab`) and serves at
  `lineup-lab-production-7c33.up.railway.app`.
- **Deploys don't change the database schema.** Adding a column to
  `lib/db/src/schema` without applying it to production breaks every query
  that selects that table — Drizzle names each column, so the whole SELECT
  500s and the app looks like the team's data was deleted. This has
  happened (`home_away`, Dec 2026). The server logs a SCHEMA DRIFT error at
  boot naming any missing column (`lib/schema-check.ts`); check the deploy
  logs after a schema change. Replit used to run
  `pnpm --filter db push` after every merge; that hook is gone. After a schema
  change in `lib/db/src/schema`, push it yourself against production:
  `railway run pnpm --filter db push` (from this folder, which is linked to the
  service). Review what drizzle-kit says it will do first; it can drop columns.
- `pnpm-workspace.yaml` used to exclude every platform's native binaries except
  Linux x64 (a Replit install-size trick), which made `pnpm install` fail on a
  Mac. Don't reintroduce per-platform `'-'` overrides.

## Sign-in (Lineup Lab's own, not Clerk)

Email + password sign-in run by the app itself (`routes/auth.ts`,
`lib/userSessions.ts`, `lib/passwords.ts`, `lib/passwordSetup.ts`; on the web
`lib/auth.tsx` and `components/auth-forms.tsx`). It replaced Clerk, which ran
through Replit's managed integration.

- **Account ids didn't change.** Every `user_id` / `owner_user_id` /
  `member_user_id` column still holds the same id: Clerk's `user_…` id for
  coaches from before, `usr_…` for accounts made since. Never mint `team_…`
  ids: that prefix marks synthetic team owners.
- Logins live in `user_accounts` (lowercased email, scrypt hash, nullable
  until set); sessions in `user_sessions`, keyed by a SHA-256 of the
  `lineuplab_session` HttpOnly cookie. Schema: `lib/db/src/schema/user_accounts.ts`,
  with `lib/db/sql/own-login.sql` as the identical hand-applied version.
- Coaches reset their own password: "Forgot your password?" on the sign-in
  page emails a single-use link (1 hour) into the same /set-password flow.
  `POST /auth/forgot-password` always answers `{sent:true}`, whatever
  happened, so it can't be used to discover which emails have accounts.
- Email goes through `lib/email.ts`: SMTP (`SMTP_USER` + `SMTP_PASS`) if set,
  otherwise Resend (`RESEND_API_KEY`), otherwise it logs and skips — the app
  runs fine with no mail provider. **Railway blocks outbound SMTP**, so the
  SMTP path times out there; only the HTTPS path (Resend) works in
  production, and Resend only delivers to the account owner until a domain
  is verified. Until that's sorted, reset emails don't reach coaches.
- A master admin can still hand out a single-use, 7-day link directly:
  Admin → Users → "Set-password link", or the CLI. `railway run` can't reach
  the database (it's `postgres.railway.internal`, private), so run the CLI
  inside the service:
  `railway ssh --service "Lineup Lab" "cd /app/artifacts/api-server && node ./scripts/run-auth-cli.mjs password-link <email>"`.
  Master admins are `MASTER_ADMIN_USER_IDS`.
- `auth import-accounts` gives every coach with data a login: email from
  Clerk if `CLERK_SECRET_KEY` still works for them, otherwise from
  `team_memberships.member_email`. Most spring 2026 coaches came from the
  Replit deployment's Clerk instance, which Railway's key can't read, so
  their saved team email is all there is. Safe to rerun.
- Wrong passwords are limited per email and overall, in memory
  (`lib/signInLimits.ts`), never per IP.

## Box-score screenshots

Screenshots uploaded for box-score import are read by the AI and discarded.
They used to be saved to Replit's object storage, which doesn't exist outside
Replit. `imagePaths` remains in the API, always empty, for older clients.

## AI usage: caps, cost and the owner's alert

Every AI call goes through two places, so that's where it's counted:
`chargeAiCall` (`lib/ai-usage.ts`, once per coach action, before the call)
and `createChatCompletion` (`lib/ai.ts`, every OpenAI answer). A new AI
route must use both. The numbers and wording live in `lib/ai-usage-rules.ts`
(no database, test `test:ai-usage-rules`); the counting and the email in
`lib/ai-usage-watch.ts` (test `test:ai-usage-watch`, an empty local database).

- **Three caps**, each over a rolling 24 hours, from `ai_usage_log`: 150 per
  team (`AI_DAILY_TEAM_BUDGET`), 200 per coach across all their teams
  (`AI_DAILY_USER_BUDGET`: anyone can make more teams, so the team cap alone
  could be multiplied), and 600 for the whole app (`AI_DAILY_SERVER_BUDGET`).
  Past the last one AI features rest for everyone but master admins;
  everything else keeps working. Master admins are never stopped or counted
  there.
- **What it cost** is in `ai_token_usage`: one row per hour and model with
  the tokens OpenAI billed, master admins and the assistant's extra calls
  included. Numbers only, kept 400 days. Dollars are an estimate at list
  price (`aiPrices`, gpt-5.2: $1.75 in / $0.175 cached / $14 out per million;
  `AI_PRICE_*_PER_MTOK` override them). Change the model, change the prices.
- **The alert**: every 10 minutes, and at once when the app-wide cap turns a
  coach away, the last 24 hours are checked. At 100 requests
  (`AI_ALERT_REQUESTS`), $5 (`AI_ALERT_SPEND_USD`) or the app-wide cap, the
  owner gets one email of that kind a day (`owner_alerts` remembers), with
  counts, the estimate and the three busiest teams' names: never what anyone
  asked. It goes to `OWNER_ALERT_EMAIL`, else the master admins' sign-in
  emails, **by Resend** (`prefer: "resend"` in `lib/email.ts`), because
  Railway blocks SMTP; without a verified domain Resend only delivers to its
  own account's address. If it can't be sent, nothing is marked sent and the
  log says so at error level.
- Admin → AI usage shows the estimate and limits and has "Send a test alert"
  (`POST /api/admin/ai-usage/test-alert`, 5 an hour).
- Tables: `lib/db/sql/ai-usage-alerts.sql` (two new tables, nothing existing
  changes). Until it's applied, the caps and the request alert still work;
  the cost reads "not recorded yet".
