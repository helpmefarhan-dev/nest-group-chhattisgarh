// Server-only admin / cron authorisation for the WhatsApp API routes.
// No token or secret is hardcoded here. The caller's Supabase access token
// (from the signed-in browser session) is verified against the shared
// profiles table — a role is never trusted from a client header alone.
// Vercel Cron calls send the CRON_SECRET env value as a Bearer token
// automatically when CRON_SECRET is set in Vercel env vars.
import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export function serverSupabaseFor(token: string): SupabaseClient | null {
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

export function serviceSupabase(): SupabaseClient | null {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

function bearerToken(req: Request): string | null {
  const h = req.headers.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
}

/** True when the request carries the Vercel cron secret. */
export function isCronRequest(req: Request): boolean {
  const secret = process.env.CRON_SECRET || '';
  if (!secret) return false;
  return bearerToken(req) === secret;
}

/** Verify the caller is an admin/superadmin from the profiles table. */
export async function requireAdmin(
  req: Request,
): Promise<{ ok: true; userId: string; role: string } | { ok: false; status: number; error: string }> {
  const token = bearerToken(req);
  if (!token) return { ok: false, status: 401, error: 'Sign in as an admin to use this endpoint.' };
  const client = serverSupabaseFor(token);
  if (!client) return { ok: false, status: 503, error: 'Supabase is not configured.' };
  const { data: userData, error: userError } = await client.auth.getUser(token);
  const userId = userData?.user?.id;
  if (userError || !userId) return { ok: false, status: 401, error: 'Session is not valid. Sign in again.' };
  const { data: profile } = await client
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();
  const role = (profile as { role?: string } | null)?.role;
  if (role !== 'admin' && role !== 'superadmin') {
    return { ok: false, status: 403, error: 'Admin access only.' };
  }
  return { ok: true, userId, role };
}

/** Best-effort automation log write. Silently skipped when the
 *  whatsapp_logs table has not been created yet (see
 *  supabase/whatsapp_automation.sql) — the routes must never crash for it. */
export async function logAutomation(
  client: SupabaseClient | null,
  row: { enquiry_id: string | null; trigger: string; template: string; status: string },
): Promise<void> {
  if (!client) return;
  try {
    await client.from('whatsapp_logs').insert({ ...row, sent_at: new Date().toISOString() });
  } catch {
    // Table not created yet — log view reports this honestly in Admin.
  }
}

/** Best-effort deferred-queue write (quiet hours). Silently skipped when
 *  the automation_queue table has not been created yet — routes must never
 *  crash for it. The followups cron re-evaluates due messages from the
 *  shared enquiries table, so no second scheduler reads this queue. */
export async function queueAutomation(
  client: SupabaseClient | null,
  row: { enquiry_id: string; trigger: string; payload: string; due_at: string },
): Promise<void> {
  if (!client) return;
  try {
    await client.from('automation_queue').insert({ ...row, status: 'pending' });
  } catch {
    // Table not created yet — the deferral is still reported in the response.
  }
}
