// Meta WhatsApp webhook: verification + incoming-message automation.
// GET verifies with WHATSAPP_VERIFY_TOKEN from env only — never a hardcoded
// token. POST replies to incoming messages with the matching automated
// template/property card. When the Cloud API is not connected, nothing is
// sent and the reply that WOULD be sent is returned for preview. No token
// or message secret is ever stored or returned.
import { NextResponse } from 'next/server';
import { sendWhatsAppMessage, whatsappApiConfigured } from  '../../../../lib/whatsapp-server';
import { buildKeywordReply, isOptOutText } from  '../../../../lib/whatsapp-automation';
import { SEED_LISTINGS, rowToListing } from  '../../../../lib/seed';
import { logAutomation, serviceSupabase } from  '../../../../lib/whatsapp-admin';
import type { Listing } from  '../../../../lib/types';

const NOT_CONNECTED =
  'WhatsApp Business API not connected — add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Vercel env vars.';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || '';
  if (mode === 'subscribe' && verifyToken && token === verifyToken && challenge) {
    return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  return NextResponse.json({ error: 'Webhook verification failed.' }, { status: 403 });
}

async function loadListings(): Promise<Listing[]> {
  const client = serviceSupabase();
  if (!client) return SEED_LISTINGS;
  try {
    const { data } = await client.from('listings').select('*').order('name');
    if (data && data.length) return (data as Record<string, never>[]).map((r) => rowToListing(r as Record<string, unknown>));
  } catch {
    // Fall through to the seed listings for keyword matching only.
  }
  return SEED_LISTINGS;
}

interface IncomingMessage { from?: string; text?: { body?: string }; type?: string }

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    entry?: { changes?: { value?: { messages?: IncomingMessage[] } }[] }[];
  };
  const messages: IncomingMessage[] = [];
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      for (const m of change.value?.messages || []) messages.push(m);
    }
  }
  if (!messages.length) return NextResponse.json({ received: true, messages: 0 });
  const listings = await loadListings();
  const origin = new URL(req.url).origin;
  const results = [];
  for (const m of messages) {
    const from = String(m.from || '').replace(/\D/g, '');
    const text = String(m.text?.body || '');
    if (!from || !text) continue;
    // STOP / opt-out: persist the opt-out (service-role client only, when
    // configured) so the trigger route and the follow-up evaluation exclude
    // this number's leads. Best-effort: never crash, never require the key.
    if (isOptOutText(text)) {
      try {
        const svc = serviceSupabase();
        if (svc) {
          const last10 = from.slice(-10);
          const { data: rows } = await svc.from('enquiries').select('id, phone').limit(200);
          const matched = ((rows as { id: string; phone: string }[] | null) || []).filter(
            (r) => String(r.phone || '').replace(/\D/g, '').slice(-10) === last10,
          );
          if (matched.length) {
            for (const r of matched) {
              await logAutomation(svc, { enquiry_id: r.id, trigger: 'opt_out', template: 'opt_out', status: 'opted_out' });
            }
          } else {
            await logAutomation(svc, { enquiry_id: null, trigger: 'opt_out', template: 'opt_out', status: 'opted_out' });
          }
        }
      } catch {
        // Opt-out persistence is best-effort; the reply below still honours it.
      }
      results.push({ from, intent: 'stop', sent: false, connected: whatsappApiConfigured(), note: 'Opt-out recorded. No further automation messages will be sent to this number.' });
      continue;
    }
    const { reply } = buildKeywordReply(text, listings, origin);
    if (!whatsappApiConfigured()) {
      results.push({ from, connected: false, sent: false, replyPreview: reply, note: NOT_CONNECTED });
      continue;
    }
    try {
      const sent = await sendWhatsAppMessage(from, reply);
      results.push({ from, connected: true, sent: true, messageId: sent.messageId });
    } catch (err: unknown) {
      results.push({ from, connected: true, sent: false, error: err instanceof Error ? err.message : 'Send failed.' });
    }
  }
  // Always 200 so Meta does not retry the webhook delivery.
  return NextResponse.json({ received: true, messages: results.length, results });
}
