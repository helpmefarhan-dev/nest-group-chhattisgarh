// Trigger one automation flow for one lead. Admin-only: the caller's
// Supabase session is verified server-side and the role is re-read from
// the profiles table. When the WhatsApp Business API is not connected, the
// message is returned as a preview ({queued:true, connected:false}) with a
// wa.me fallback link — nothing is claimed as sent and no token is exposed.
import { NextResponse } from 'next/server';
import { requireAdmin, serverSupabaseFor, logAutomation, queueAutomation } from  '../../../../lib/whatsapp-admin';
import { sendWhatsAppMessage, whatsappApiConfigured } from  '../../../../lib/whatsapp-server';
import {
  AUTOMATION_FLOWS,
  buildAutomationMessage,
  dedupeKey,
  isQuietHours,
  nextSendWindow,
  type AutomationTrigger,
} from  '../../../../lib/whatsapp-automation';
import { parseLead, waLink, type ParsedLead } from  '../../../../lib/whatsapp';
import { rowToListing } from  '../../../../lib/seed';
import { normalizePhoneForWa } from  '../../../../lib/whatsapp';
import type { Enquiry, Listing } from  '../../../../lib/types';

const NOT_CONNECTED =
  'WhatsApp Business API not connected — add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Vercel env vars.';

const TRIGGERS: AutomationTrigger[] = [
  'lead_created',
  'site_visit_booked',
  'site_visit_reminder',
  'no_reply_24h',
  'site_visit_done',
  'reengagement_7d',
];

export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if (auth.ok === false) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = (await req.json().catch(() => ({}))) as { trigger?: string; leadId?: string };
  const trigger = body.trigger as AutomationTrigger;
  const leadId = String(body.leadId || '');
  if (!TRIGGERS.includes(trigger) || !leadId) {
    return NextResponse.json({ error: 'Provide a valid "trigger" and "leadId".' }, { status: 400 });
  }
  const token = (req.headers.get('authorization') || '').replace(/^Bearer /i, '');
  const client = serverSupabaseFor(token);
  if (!client) return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  const { data: enquiry } = await client.from('enquiries').select('*').eq('id', leadId).maybeSingle();
  if (!enquiry) return NextResponse.json({ error: 'Lead not found.' }, { status: 404 });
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
      waFallback: waLink(lead.phone, message),
      note: NOT_CONNECTED + ' Preview only — send it from Admin via the wa.me fallback link.',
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
      deferredTo: nextSendWindow(),
      message,
      note: 'Outside 09:00–21:00 IST quiet-hours window. Queued for the next window; nothing was sent.',
    });
  }
  try {
    const sent = await sendWhatsAppMessage(phone, message);
    await logAutomation(client, { enquiry_id: lead.id, trigger, template: flow?.templateName || trigger, status: 'sent' });
    return NextResponse.json({ sent: true, connected: true, trigger, leadId: lead.id, dedupeKey: key, messageId: sent.messageId });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Send failed.' }, { status: 502 });
  }
}
