# Draco Core — one-time setup (Phase 1)

The database is built and tested. These dashboard steps switch on sign-in and hosting.
Project ref: `lxpbnkqxwfqdjzgbtrrk` · Callback URL used below:
`https://lxpbnkqxwfqdjzgbtrrk.supabase.co/auth/v1/callback`

## 1. GitHub
1. Create an **empty private** repo `jdhorton1982/draco-core` (no README, no .gitignore).
2. Tell Claude — it pushes this code there.

## 2. Supabase → Authentication → URL Configuration
- **Site URL:** `https://app.dracoisg.com`
- **Redirect URLs:** `https://app.dracoisg.com/**`, `http://localhost:5173/**`
  (add the Netlify preview URL too once the site exists)

## 3. Supabase → Authentication → Sign In / Providers → Email
- Confirm email: **on**
- Minimum password length: **12**
- Leaked password protection: **on**
- Secure password change / secure email change: **on**

## 4. Supabase → Authentication → Multi-Factor
- TOTP (authenticator app): **enabled** (verify enrollment + verification are on)

## 5. Microsoft Entra (Draco tenant, signed in as jake@dracoisg.com)
1. Entra admin center → **App registrations → New registration**
   - Name: `Draco Industrial Software Group`
   - Supported account types: **Accounts in any organizational directory (Multitenant)**
   - Redirect URI (Web): the callback URL above
2. **Certificates & secrets → New client secret** — copy the *Value* (shown once). Set a calendar reminder before it expires.
3. **Token configuration → Add optional claim → ID → `email`** (accept the Graph permission prompt).
4. **Branding & properties:** publisher domain `dracoisg.com`, add terms/privacy URLs. Publisher verification (blue check) needs the business identity — do after the LLC.
5. Copy the **Application (client) ID**.
6. Supabase → Authentication → Providers → **Azure**: enable, paste client ID + secret,
   Azure Tenant URL: `https://login.microsoftonline.com/organizations` (work/school accounts from any company).

## 6. Google
1. Google Cloud console (dracoisg.com Workspace) → APIs & Services → **OAuth consent screen**: External, app name Draco, support email jake@dracoisg.com, authorized domain `dracoisg.com` and `supabase.co`.
2. **Credentials → Create OAuth client ID → Web application**, authorized redirect URI = the callback URL above.
3. Supabase → Providers → **Google**: enable, paste client ID + secret.

## 7. Email sending
Supabase's built-in mailer is rate-limited and not for production. Supabase → Authentication → **SMTP Settings**: use a sender such as `no-reply@dracoisg.com` through Resend or Google Workspace SMTP. Customize the confirm / reset / invite templates with Draco branding.

## 8. Netlify + DNS
1. Netlify → Add new site → import `jdhorton1982/draco-core` (it reads `netlify.toml`: base `app`, publish `dist`).
2. Domain management → add custom domain **app.dracoisg.com**.
3. At the DNS host for dracoisg.com add: `CNAME  app  →  <your-site>.netlify.app`
4. Wait for HTTPS certificate, then sign in at https://app.dracoisg.com.

## 9. First run checks
- Create your account → confirm email → sign in
- Account security → set up authenticator → sign out/in, confirm the code is asked
- Create "Draco Industrial Software Group" org → Security settings → require MFA → save
- Invite a second email as inspector → sign in as them → Join
- Audit log shows: org.created, member.invited, member.joined, org.updated
- Sign in with Microsoft using a work account
