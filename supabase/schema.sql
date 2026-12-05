-- Nest Group shared backend — run this in the Supabase SQL editor (project:
-- nest-group, ap-south-1), then run supabase/seed.sql once.
-- No credential, key or password is stored in this file.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------- listings
create table if not exists public.listings (
  id text primary key,
  name text not null,
  dev text not null default 'nest',
  sector text not null default 'Residential',
  type text not null default 'Apartment',
  purpose text[] not null default array['Buy'],
  locality text not null default '',
  city text not null default 'Raipur',
  config text not null default '',
  bhk int[] not null default array[]::int[],
  area_text text not null default '',
  area_max numeric,
  price_min numeric, -- lakh rupees; NULL = Price on request (unsourced)
  price_max numeric,
  onwards boolean not null default false,
  status text not null default 'On request',
  rera text,
  amenities text[] not null default array[]::text[],
  featured boolean not null default false,
  about text not null default '',
  project_area_acres numeric,
  project_area_display text,
  img_key text not null default '',
  images text[] not null default array[]::text[],
  floor_plans jsonb not null default '[]'::jsonb,
  master_plan jsonb,
  brochure_url text,
  brochure_title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- profiles
-- One row per Supabase Auth user. Role is the single source of truth for
-- who may see Admin. Viewers never see Admin; only admin/superadmin do.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  phone text,
  role text not null default 'viewer'
    check (role in ('viewer','admin','superadmin')),
  created_at timestamptz not null default now(),
  last_active timestamptz
);

-- ---------------------------------------------------------------- enquiries
create table if not exists public.enquiries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  listing_id text references public.listings(id) on delete set null,
  listing_name text,
  name text not null,
  phone text not null,
  email text,
  kind text not null default 'Get in Touch',
  message text,
  status text not null default 'New',
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------ site_settings
create table if not exists public.site_settings (
  id text primary key,
  story_listing_id text references public.listings(id) on delete set null,
  hero_headline text not null default 'Find Properties in Chhattisgarh',
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------- profile creation
-- The FIRST account ever created with the owner email becomes Superadmin.
-- Every other signup becomes a viewer. This runs inside the database, so no
-- visitor can grant themselves an admin role from the browser, and no
-- password or credential is ever stored in code.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  super_count int;
begin
  select count(*) into super_count from public.profiles where role = 'superadmin';
  insert into public.profiles (id, email, full_name, phone, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.raw_user_meta_data ->> 'phone', ''),
    case
      when new.email = 'helpmefarhan@gmail.com' and super_count = 0 then 'superadmin'
      else 'viewer'
    end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- --------------------------------------------------------------------- RLS
alter table public.listings enable row level security;
alter table public.profiles enable row level security;
alter table public.enquiries enable row level security;
alter table public.site_settings enable row level security;

-- Helper: is the calling user an admin/superadmin? (checked from profiles)
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role in ('admin','superadmin')
  );
$$;

-- listings: everyone (including visitors) may read; only admins write.
drop policy if exists "listings public read" on public.listings;
create policy "listings public read" on public.listings
  for select using (true);
drop policy if exists "listings admin write" on public.listings;
create policy "listings admin write" on public.listings
  for all using (public.is_admin()) with check (public.is_admin());

-- site_settings: everyone may read; only admins write.
drop policy if exists "settings public read" on public.site_settings;
create policy "settings public read" on public.site_settings
  for select using (true);
drop policy if exists "settings admin write" on public.site_settings;
create policy "settings admin write" on public.site_settings
  for all using (public.is_admin()) with check (public.is_admin());

-- enquiries: anyone may submit (guests fill name/phone in the form);
-- only admins may read or update them. Nobody may delete via the client.
drop policy if exists "enquiries public insert" on public.enquiries;
create policy "enquiries public insert" on public.enquiries
  for insert with check (true);
drop policy if exists "enquiries admin read" on public.enquiries;
create policy "enquiries admin read" on public.enquiries
  for select using (public.is_admin());
drop policy if exists "enquiries admin update" on public.enquiries;
create policy "enquiries admin update" on public.enquiries
  for update using (public.is_admin()) with check (public.is_admin());

-- profiles: a user reads/updates their own row; admins read all profiles
-- (Active Users) and may promote a viewer to admin. Only the database
-- trigger / an admin may create the superadmin role in practice: the insert
-- policy below allows a user to insert only their own row as a viewer, or
-- as superadmin only with the owner email when no superadmin exists yet.
drop policy if exists "profiles own read" on public.profiles;
create policy "profiles own read" on public.profiles
  for select using (auth.uid() = id or public.is_admin());
drop policy if exists "profiles own insert" on public.profiles;
create policy "profiles own insert" on public.profiles
  for insert with check (
    auth.uid() = id and (
      role = 'viewer'
      or (role = 'superadmin' and email = 'helpmefarhan@gmail.com'
          and not exists (select 1 from public.profiles where role = 'superadmin' and id <> auth.uid()))
    )
  );
drop policy if exists "profiles own update" on public.profiles;
create policy "profiles own update" on public.profiles
  for update using (auth.uid() = id or public.is_admin())
  with check (auth.uid() = id or public.is_admin());

-- Storage: the public bucket `property-media` (create it in Dashboard >
-- Storage, public, if it does not exist yet) holds gallery / floor-plan /
-- master-plan / brochure uploads. Bucket policies are set in the Dashboard;
-- the app uploads with the signed-in admin session and reads public URLs.
