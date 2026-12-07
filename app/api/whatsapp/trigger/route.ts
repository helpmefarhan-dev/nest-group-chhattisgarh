// Auto-fire trigger for WhatsApp automation: called fire-and-forget by the
// client immediately AFTER a successful enquiry insert. Public endpoint, but
// nothing caller-supplied is trusted: no phone number, message text or
// template name is accepted — everything is derived from the stored lead +
// listing, and the lead must exist, be fresh (created within 10 minutes),
// and be in the expected status. The dedupe check (one message per lead per
// trigger) is the rate limiter. Reads use the Supabase service-role client
// when SUPABASE_SERVICE_ROLE_KEY is set, because enquiries are admin-read
// only under RLS and a visitor's own lead cannot be read with the anon key.
// Without a service key this route cannot verify a lead and refuses safely.
// No token or secret is hardcoded or returned here.
import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { logAutomation, queueAutomation, serviceSupabase } from '../../../../lib/whatsapp-admin';
import { sendWhatsAppMessage, whatsappApiConfigured } from '../../../../lib/whatsapp-server';
import {
  AUTOMATION_FLOWS,
  buildAutomationMessage,
  dedupeKey,
  isQuietHours,
  nextSendWindow,
  type AutomationTrigger,
} from '../../../../lib/whatsapp-automation';
import { normalizePhoneForWa, parseLead, type ParsedLead } from '../../../../lib/whatsapp';
import { rowToListing } from '../../../../lib/seed';
import type { Enquiry, Listing } from '../../../../lib/types';

const NOT_CONNECTED =
  'WhatsApp Business API not connected — add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Vercel env vars.';

const ALLOWED: Record<'lead_created' | 'site_visit_booked', string[]> = {
  lead_created: ['New'],
  site_visit_booked: ['Site Visit Booked', 'New'],
};

function anonSupabase(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Best-effort check: has this trigger already been logged for this lead? */
async function alreadyFired(client: SupabaseClient, leadId: string, trigger: AutomationTrigger): Promise<boolean> {
  try {
    const { data } = await client
      .from('whatsapp_logs')
      .select('id')
      .eq('enquiry_id', leadId)
      .eq('trigger', trigger)
      .in('status', ['sent', 'queued', 'deferred'])
      .limit(1);
    return Boolean(data && data.length);
  } catch {
    return false;
  }
}

async function isOptedOut(client: SupabaseClient, leadId: string): Promise<boolean> {
  try {
    const { data } = await client
      .from('whatsapp_logs')
      .select('id')
      .eq('enquiry_id', leadId)
      .eq('trigger', 'opt_out')
      .limit(1);
    return Boolean(data && data.length);
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { trigger?: unknown; leadId?: unknown };
  const trigger = body.trigger as AutomationTrigger;
  const leadId = typeof body.leadId === 'string' ? body.leadId : '';
  if ((trigger !== 'lead_created' && trigger !== 'site_visit_booked') || !leadId) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  // Everything else in the body is ignored by design: no phone, no message,
  // no template name from the caller is ever used.

  const client = serviceSupabase() || anonSupabase();
  if (!client) return NextResponse.json({ error: 'Automation is unavailable.' }, { status: 503 });

  const { data: enquiry, error: readError } = await client
    .from('enquiries')
    .select('*')
    .eq('id', leadId)
    .maybeSingle();
  if (readError || !enquiry) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 403 });
  }
  const createdAt = (enquiry as Enquiry).created_at ? new Date((enquiry as Enquiry).created_at as string).getTime() : NaN;
  const ageMs = Number.isNaN(createdAt) ? Infinity : Date.now() - createdAt;
  if (ageMs < -60_000 || ageMs > 10 * 60 * 1000) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 403 });
  }
  const status = (enquiry as Enquiry).status || '';
  const kind = (enquiry as Enquiry).kind || '';
  if (!ALLOWED[trigger].includes(status)) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 403 });
  }
  if (trigger === 'site_visit_booked' && kind !== 'Site Visit' && status !== 'Site Visit Booked') {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 403 });
  }

  if (await isOptedOut(client, leadId)) {
    return NextResponse.json({ sent: false, optedOut: true });
  }
  if (await alreadyFired(client, leadId, trigger)) {
    return NextResponse.json({ sent: false, duplicate: true, dedupeKey: dedupeKey(trigger, leadId) });
  }

  const { data: listingRows } = await client.from('listings').select('*').order('name');
  const listings: Listing[] = (listingRows as Record<string, unknown>[] | null)?.map((r) =>
    rowToListing(r as Record<string, never>),
  ) || [];
  const lead: ParsedLead = parseLead(enquiry as Enquiry, listings);
  const listing = lead.listing_id ? listings.find((l) => l.id === lead.listing_id) || null : null;
  const matches = listings
    .filter((l) => l.sector === lead.sector && l.city === lead.city && l.id !== listing?.id)
    .slice(0, 3);
  const origin = new URL(req.url).origin;
  const flow = AUTOMATION_FLOWS.find((f) => f.trigger === trigger);
  const message = buildAutomationMessage(trigger, { lead, listing, matches, origin });
  const key = dedupeKey(trigger, lead.id);
  const phone = normalizePhoneForWa(lead.phone);

  if (!whatsappApiConfigured()) {
    return NextResponse.json({
      queued: true,
      connected: false,
      trigger,
      leadId: lead.id,
      dedupeKey: key,
      template: flow?.templateName || trigger,
      message,
      note: NOT_CONNECTED + ' Preview only — nothing was sent.',
    });
  }
  if (isQuietHours()) {
    const dueAt = nextSendWindow();
    await queueAutomation(client, { enquiry_id: lead.id, trigger, payload: message, due_at: dueAt });
    await logAutomation(client, { enquiry_id: lead.id, trigger, template: flow?.templateName || trigger, status: 'deferred' });
    return NextResponse.json({
      queued: true,
      connected: true,
      trigger,
      leadId: lead.id,
      dedupeKey: key,
      deferredTo: dueAt,
      note: 'Outside 09:00–21:00 IST quiet-hours window. Queued for the next window; nothing was sent.',
    });
  }
  try {
    const sent = await sendWhatsAppMessage(phone, message);
    await logAutomation(client, { enquiry_id: lead.id, trigger, template: flow?.templateName || trigger, status: 'sent' });
    return NextResponse.json({ sent: true, connected: true, trigger, leadId: lead.id, dedupeKey: key, messageId: sent.messageId });
  } catch (err: unknown) {
    return NextResponse.json({ error: 'Send failed.' }, { status: 502 });
  }
}
