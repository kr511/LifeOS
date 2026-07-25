# Supabase

LifeOS runs completely without Supabase. This directory only matters when you
want cloud auth and sync between the desktop app and the mobile PWA.

Everything here fits in the **free tier**. No credit card is required.

## What is synced — and what never is

| Synced (normalised)                                | Never leaves the device                     |
| -------------------------------------------------- | ------------------------------------------- |
| Tasks, projects, habits, goals                      | Full Obsidian vault contents                |
| Timeline events (metadata)                          | Images, videos, other binaries              |
| Metric samples (numbers only)                       | Browser history                             |
| Calendar events (title/time; no description)        | Full e-mail bodies                          |
| Document **index** (path, title, tags, checksum)    | Financial transactions                      |
| Development activity                                | AI memories                                 |
| Daily summary headline                              | OAuth tokens and API keys                   |
| Automation rules                                    | Raw upstream payloads, audit log            |

The locked entities have no table in this schema at all — see
`packages/core/src/privacy.ts` for the master list and
`migrations/20260101000000_initial_schema.sql` for the schema that mirrors it.
`document_index` has no column for note contents, and `events` /
`metric_samples` / `document_index` carry a CHECK constraint rejecting rows
classified `sensitive`, so a client bug cannot push them.

## Setup

1. Create a free project at <https://supabase.com/dashboard>.
2. Copy the project URL and the **anon/publishable** key into `.env.local`:

   ```
   VITE_SUPABASE_URL=https://<ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon key>
   ```

   The anon key is public by design. Row Level Security is what protects the
   data — never put a service-role key in the app.

3. Apply the migrations:

   ```bash
   supabase link --project-ref <ref>
   supabase db push
   ```

   Or locally: `supabase start && supabase db reset`.

## Edge function (optional)

`oauth-exchange` is only needed when an OAuth provider requires a client
secret — for example a Google "Web application" client. If you register a
Google **Desktop app** client instead, PKCE works without a secret and you can
skip this entirely.

```bash
supabase functions deploy oauth-exchange
supabase secrets set \
  GOOGLE_CLIENT_ID=... \
  GOOGLE_CLIENT_SECRET=... \
  ALLOWED_ORIGINS=http://localhost:5173,https://your-app.vercel.app
```

The function verifies the caller's Supabase session, checks the redirect URI
against `ALLOWED_ORIGINS`, rate-limits per user and returns only the token
fields — provider error bodies are never echoed back.

## Deleting everything

```sql
select public.delete_all_my_data();
```

Removes every cloud row belonging to the caller. Local data is untouched; the
desktop app remains the source of truth.
