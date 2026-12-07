import { NextResponse } from 'next/server';
import { sendWhatsAppMessage, whatsappApiConfigured } from '../../../lib/whatsapp-server';

// Honest status endpoint: never exposes a token. Until the owner adds the
// WhatsApp Business credentials in Vercel env vars, every call reports
// "not connected" and no API message is attempted.
const NOT_CONNECTED =
  'WhatsApp Business API not connected — add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Vercel env vars.';

export async function GET() {
  if (!whatsappApiConfigured()) {
    return NextResponse.json({ connected: false, message: NOT_CONNECTED }, { status: 503 });
  }
  return NextResponse.json({ connected: true, message: 'WhatsApp Business API is configured.' });
}

export async function POST(req: Request) {
  if (!whatsappApiConfigured()) {
    return NextResponse.json({ connected: false, message: NOT_CONNECTED }, { status: 503 });
  }
  const body = (await req.json().catch(() => ({}))) as { to?: string; message?: string };
  const to = String(body.to || '').replace(/\D/g, '');
  const message = String(body.message || '').trim();
  if (!to || !message) {
    return NextResponse.json({ error: 'Provide "to" (phone digits) and "message".' }, { status: 400 });
  }
  try {
    const result = await sendWhatsAppMessage(to, message);
    return NextResponse.json({ ok: true, messageId: result.messageId });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'WhatsApp API request failed.';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
