// Server-only WhatsApp Business (Cloud API) sender.
// This file must never be imported by client components: it reads the token
// and phone number ID from server environment variables only. No token,
// secret or phone number ID is hardcoded here or anywhere in the app.
import 'server-only';

const GRAPH_VERSION = 'v21.0';

export function whatsappApiConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
}

/** Send an approved Meta message template (utility templates only). */
export async function sendWhatsAppTemplate(
  to: string,
  templateName: string,
  bodyParams: string[] = [],
): Promise<{ ok: boolean; messageId?: string }> {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) {
    throw new Error(
      'WhatsApp Business API not connected — add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Vercel env vars.',
    );
  }
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: 'en' },
        components: bodyParams.length
          ? [{ type: 'body', parameters: bodyParams.map((text) => ({ type: 'text', text })) }]
          : [],
      },
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
  if (!res.ok) throw new Error(data.error?.message || 'WhatsApp API request failed.');
  return { ok: true, messageId: data.messages?.[0]?.id };
}

export async function sendWhatsAppMessage(to: string, body: string): Promise<{ ok: boolean; messageId?: string }> {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) {
    throw new Error(
      'WhatsApp Business API not connected — add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Vercel env vars.',
    );
  }
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { preview_url: true, body },
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
  if (!res.ok) throw new Error(data.error?.message || 'WhatsApp API request failed.');
  return { ok: true, messageId: data.messages?.[0]?.id };
}
