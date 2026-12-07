// Scheduled follow-up evaluation: reminders, 24h follow-ups and 7-day
// re-engagement, computed from the shared enquiries table.
// Access: Vercel Cron (CRON_SECRET Bearer token, sent automatically by
// Vercel when CRON_SECRET is set in env vars), a signed-in admin's
// Supabase token, or the Supabase service-role key. When the WhatsApp
// Business API is not connected, due messages are returned without sending.
// When connected, they are sent unless ?dry_run=1 — and never outside
// 09:00–21:00 IST (quiet hours defer them to the next window).
import { NextResponse } from 'next/server';
import { isCronRequest, requireAdmin, serverSupabaseFor, serviceSupabase, logAutomation } from  '../../../../lib/whatsapp-admin';
import { sendWhatsAppMessage, whatsappApiConfigured } from  '../../../../lib/whatsapp-server';
import { evaluateDueMessages, isQuietHours, nextSendWindow } from  '../../../../lib/whatsapp-automation';
import { parseLead } from  '../../../../lib/whatsapp';
import { rowToListing } from  '../../../../lib/seed';
import type { Enquiry, Listing } from  '../../../../lib/types';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const dryRun = url.searchParams.get('dry_run') === '1';
  let client = serviceSupabase();
  if (!client) {
    if (isCronRequest(req)) {
      return NextResponse.json(
        { error: 'Cron is authorised, but no Supabase service key is set, so enquiries cannot be read on a schedule. Add SUPABASE_SERVICE_ROLE_KEY in Vercel env vars, or trigger this from Admin instead.' },
        { status: 503 },
      );
    }
    const auth = await requireAdmin(req);
    if (auth.ok === false) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const token = (req.headers.get('authorization') || '').replace(/^Bearer /i, '');
    client = serverSupabaseFor(token);
    if (!client) return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  const { data: enquiryRows } = await client.from('enquiries').select('*').order('created_at', { ascending: false }).limit(200);
  const { data: listingRows } = await client.from('listings').select('*').order('name');
  const listings: Listing[] = (listingRows as Record<string, unknown>[] | null)?.map((r) =>
    rowToListing(r as Record<string, never>),
  ) || [];
  const enquiries = (enquiryRows || []) as Enquiry[];
  const origin = url.origin;
  // Opted-out leads: read from whatsapp_logs when the table exists.
  let optedOutIds: string[] = [];
  try {
    const { data: logs } = await client.from('whatsapp_logs').select('enquiry_id').eq('trigger', 'opt_out');
    optedOutIds = ((logs as { enquiry_id: string }[] | null) || []).map((l) => l.enquiry_id);
  } catch {
    optedOutIds = [];
  }
  const due = evaluateDueMessages(enquiries.map((e) => parseLead(e, listings)), origin, optedOutIds);
  const connected = whatsappApiConfigured();
  if (!connected || dryRun) {
    return NextResponse.json({
      connected,
      sent: 0,
      dryRun: dryRun || !connected,
      due,
      note: connected
        ? 'Dry run — nothing was sent.'
        : 'WhatsApp Business API not connected — add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Vercel env vars. Due messages are listed above; send them from Admin via wa.me.',
    });
  }
  if (isQuietHours()) {
    return NextResponse.json({
      connected,
      sent: 0,
      deferredTo: nextSendWindow(),
      due,
      note: 'Outside 09:00–21:00 IST. Due messages are queued for the next window; nothing was sent.',
    });
  }
  let sent = 0;
  const failures: { leadId: string; error: string }[] = [];
  for (const item of due) {
    try {
      await sendWhatsAppMessage(item.phone, item.message);
      sent += 1;
      await logAutomation(client, { enquiry_id: item.leadId, trigger: item.trigger, template: item.trigger, status: 'sent' });
    } catch (err: unknown) {
      failures.push({ leadId: item.leadId, error: err instanceof Error ? err.message : 'Send failed.' });
    }
  }
  return NextResponse.json({ connected, sent, due: due.length, failures });
}
