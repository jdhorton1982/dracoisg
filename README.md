# Draco Core

The base application for **Draco Industrial Software Group** — the platform every module (Project Management, Welding QC, Electrical QC, Mechanical QC, Piping Drawings, Materials Management, …) runs inside. Plans live in the claude.ai project *Draco Industrial Software Group*: `draco-platform-plan.md` and `draco-core-build-plan.md`.

**Status: Phase 1 — Foundation.**

| Piece | Where |
|---|---|
| Supabase project | `draco-core` (`lxpbnkqxwfqdjzgbtrrk`, us-east-1) in the existing Pro org |
| Web app | `app/` — React + TypeScript + Vite → `app.dracoisg.com` (Netlify) |
| Database | `supabase/migrations/` (already applied to the project) |

## What Phase 1 includes

- Sign-in: email + password, Google, **Microsoft Entra** (multi-tenant)
- **MFA** with an authenticator app; org owners can require it for everyone. Enforced in the database: an MFA-required org is invisible to a session that hasn't passed MFA.
- Organizations, members, invitations, roles: owner, admin, manager, inspector, auditor (read-only), viewer
- Module catalog + per-org entitlements (`org_modules`, written only by billing/admin — never by the browser)
- Audit log of every org change and auth event, CSV export
- Security headers / CSP on Netlify

## Security rules (keep these)

1. Every table has RLS.
2. Clients never write membership, org settings, invitations, entitlements or the audit log directly — only through the `SECURITY DEFINER` functions in the migrations, which check role + MFA and write an audit row.
3. `org_modules` is written only by the service role (Stripe webhook / contract admin, Phase 2).
4. New functions in `public` are not callable until explicitly granted (default privileges revoked).

## Run locally

```bash
cd app
npm install
npm run dev        # uses .env.production values (public URL + publishable key)
```

## One-time setup still needed (dashboard)

See `docs/SETUP.md`.
