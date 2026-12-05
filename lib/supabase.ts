import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// All Supabase access goes through these two environment variables only.
// No URL, key, password or other secret is hardcoded anywhere in this app.
// Values are set in Vercel (Project Settings > Environment Variables) by the owner.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export const supabaseConfigured = Boolean(url && anonKey);

// A single shared client. Supabase Auth persists the session in localStorage
// and restores it across reloads; the profile/role is always re-read from the
// profiles table, never trusted from localStorage alone.
export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;

export const OWNER_EMAIL = 'helpmefarhan@gmail.com';
