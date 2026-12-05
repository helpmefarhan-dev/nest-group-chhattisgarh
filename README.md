# Nest Group — Chhattisgarh Property Platform (shared backend)

Next.js (App Router, TypeScript) + Supabase. Listings, enquiries, viewer
profiles and site settings live in Supabase, so an edit made by the admin
shows for every visitor and every viewer sign-in appears in Admin > Active
Users. localStorage is only a read-through cache for listings and for
personal preferences (city, theme, favourites) — never the source of truth.

## Login that works

- **One central account per person, via Supabase Auth (email + password).**
  Sign in on any device with the same email/password; the session persists
  across reloads and the role is re-read from the `profiles` table.
- **First account with `helpmefarhan@gmail.com` becomes Superadmin.**
  This is decided by the database trigger in `supabase/schema.sql`
  (`handle_new_user`): it becomes Superadmin only when no Superadmin exists
  yet. Every other signup becomes a viewer and never sees Admin.
- **No setup/generate-admin path is offered to the public.** There is no
  baked-in username, password, Admin ID or secret anywhere in this code.
  Admins are created only by signing up through Supabase Auth; the
  Superadmin (once signed in) is the only role that can manage the site.
- **Forgot password:** the sign-in sheet has "Forgot password", which sends
  a Supabase Auth reset email linking to `/auth/reset`, where the user sets
  a new password. Passwords are never stored in this app.
- **Admin gating:** the Admin tab, Edit/Delete/Add, enquiries inbox, Active
  Users and Story picker render only when the signed-in profile's role is
  `admin`/`superadmin`, checked from Supabase — not from localStorage.

## Setup (owner only — no secrets in this repo)

1. In Supabase (project `nest-group`, region ap-south-1), run
   `supabase/schema.sql` in the SQL editor, then `supabase/seed.sql` once
   to load the 88 sourced listings.
2. In Supabase Dashboard > Storage, make sure a **public** bucket named
   `property-media` exists (uploads for gallery / floor plan / master plan /
   brochure).
3. In Supabase Dashboard > Authentication, confirm **Email** provider is
   enabled. Decide on email confirmation: if "Confirm email" is on, the
   owner must click the confirmation email after the first signup before
   signing in; turning it off lets the first signup sign in immediately.
   Either way, the first `helpmefarhan@gmail.com` signup becomes Superadmin.
4. In Vercel (project `nest-group-chhattisgarh`, team `nest-group1`),
   set environment variables (Production + Preview):
   - `NEXT_PUBLIC_SUPABASE_URL` = the Supabase project URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = the Supabase anon/public key
   Never commit these values. `.env.example` shows only the names.
5. Deploy from the `main` branch of `helpmefarhan-dev/nest-group-chhattisgarh`.
   Framework: Next.js. No build command override is needed.

## Data & content rules

- 88 listings seeded from the previous site (Raipur 62, Nava Raipur 4,
  Bhilai–Durg 9, Bilaspur 11, Jagdalpur 2). Prices are indicative; unsourced
  prices are `NULL` and display as "Price on request". No developer/builder
  contact details anywhere — every card/detail leads with Get in Touch.
- Photos are the representative images from the previous site, compressed
  and bundled in `lib/images1.ts` / `lib/images2.ts` (19 distinct photos).
  New uploads go to the `property-media` Storage bucket and their public
  URLs are stored on the listing.
- RLS policies are in `supabase/schema.sql`: public read for listings and
  settings, admin-only writes, enquiries insertable by anyone but readable
  only by admins, profiles readable by their owner or by admins.

## Local development

```bash
npm install
npm run build   # must pass before pushing
npm run dev     # http://localhost:3000 (needs .env.local with the two vars)
```

## Files

- `app/page.tsx` — Home, sector pages, detail sheets, Insights, Map, Admin.
- `app/auth/reset/page.tsx` — password-reset landing page.
- `lib/supabase.ts` — Supabase client from env vars only.
- `lib/seed.ts`, `lib/seed.json`, `lib/images1.ts`, `lib/images2.ts` — built-in fallback data.
- `supabase/schema.sql`, `supabase/seed.sql` — database schema/RLS and seed data.
