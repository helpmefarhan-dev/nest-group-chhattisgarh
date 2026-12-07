// WhatsApp AUTOMATION engine — client-safe flow definitions and templates.
// No token, secret, password or API key lives in this file. Sending happens
// only in lib/whatsapp-server.ts (server-only) via the API routes. Until
// Farhan connects a Meta WhatsApp Business account, every route degrades to
// a preview / wa.me fallback and sends nothing automatically.
import type { Enquiry, Listing } from './types';
import { priceLabel } from './types';
import {
  buildPropertyCardMessage,
  normalizePhoneForWa,
  parseLead,
  parseNeedsFromMessage,
  waLink,
  type ParsedLead,
} from './whatsapp';

export type AutomationTrigger =
  | 'lead_created'
  | 'site_visit_booked'
  | 'site_visit_reminder'
  | 'no_reply_24h'
  | 'site_visit_done'
  | 'reengagement_7d'
  | 'opt_out';

export interface AutomationFlow {
  trigger: AutomationTrigger;
  /** Meta template name to create/approve in the WhatsApp Business account. */
  templateName: string;
  title: string;
  when: string;
  description: string;
}

export const AUTOMATION_FLOWS: AutomationFlow[] = [
  { trigger: 'lead_created', templateName: 'nest_lead_welcome', title: 'New lead — welcome', when: 'Instant, when a lead is created', description: 'Confirms the buyer\u2019s need (sector, city, budget, area), sends up to 3 matching properties, and asks one question: a site-visit date.' },
  { trigger: 'site_visit_booked', templateName: 'nest_visit_confirmed', title: 'Site visit — confirmation', when: 'Instant, when a visit is booked', description: 'Confirms the property, date/time and locality, and says what to bring and ask. Contact is via WhatsApp only.' },
  { trigger: 'site_visit_reminder', templateName: 'nest_visit_reminder', title: 'Site visit — reminder', when: '1 day before, and on the morning of the visit', description: 'Reminds the buyer of tomorrow\u2019s / today\u2019s visit with the property and time, and asks them to confirm.' },
  { trigger: 'no_reply_24h', templateName: 'nest_followup_24h', title: 'No reply — one follow-up', when: '24 hours after a lead with no status change, once only', description: 'One polite follow-up for leads still in New or Contacted. Never repeated for the same lead.' },
  { trigger: 'site_visit_done', templateName: 'nest_visit_thanks', title: 'After the site visit', when: 'When the lead moves to Site Visit Done', description: 'Thank-you, next steps, and 2 similar properties.' },
  { trigger: 'reengagement_7d', templateName: 'nest_reengage_7d', title: 'Re-engagement — 7 days', when: '7 days after the last activity, Contacted leads only, once only', description: 'One short check-in with one fresh matching property. No marketing wording.' },
];

export const AUTOMATION_TOGGLE_KEY = 'nestapp_automation_toggles_v1';

/** Dedupe key: one automation message per lead per trigger. */
export function dedupeKey(trigger: AutomationTrigger, leadId: string): string {
  return `${trigger}:${leadId}`;
}

export const OPT_OUT_KEYWORDS = ['stop', 'unsubscribe', 'opt out', 'optout', 'stop messages', 'do not message'];

export function isOptOutText(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[^a-z ]/g, '');
  return OPT_OUT_KEYWORDS.includes(t) || t.startsWith('stop ');
}

const STOP_FOOTER = '\n\n— Nest Group. Reply STOP to stop these messages.';

/** Quiet hours: automation sends only 09:00–21:00 IST. Outside that window messages queue. */
export function isQuietHours(now: Date = new Date()): boolean {
  const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const hour = ist.getHours();
  return hour < 9 || hour >= 21;
}

/** Next 09:00 IST after `now`, as an ISO string. */
export function nextSendWindow(now: Date = new Date()): string {
  const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const next = new Date(ist);
  next.setHours(9, 0, 0, 0);
  if (next.getTime() <= ist.getTime()) next.setDate(next.getDate() + 1);
  // Convert the IST wall-clock back to an absolute instant: IST is UTC+5:30.
  const utc = new Date(next.getTime() - 5.5 * 60 * 60 * 1000);
  return utc.toISOString();
}

export interface AutomationContext {
  lead: ParsedLead;
  listing?: Listing | null;
  matches?: Listing[];
  origin: string;
}

function needsSummary(lead: ParsedLead): string {
  const n = lead.needs;
  const parts = [lead.sector, lead.city, lead.budget, lead.area].filter(
    (x) => x && x !== 'Not specified',
  );
  void n;
  return parts.join(' · ') || 'a property in Chhattisgarh';
}

function matchLines(matches: Listing[], origin: string): string {
  return matches.slice(0, 3).map((l, i) =>
    `${i + 1}. *${l.name}* — ${l.locality}, ${l.city} · ${priceLabel(l)} (indicative) — ${origin}#property=${l.id}`,
  ).join('\n');
}

/**
 * The exact message for a trigger. Short, warm, real-estate specific, one
 * question at most. Property cards reuse buildPropertyCardMessage so
 * gallery / floor plan / master plan / brochure URLs appear only when the
 * listing really has them.
 */
export function buildAutomationMessage(
  trigger: AutomationTrigger,
  ctx: AutomationContext,
): string {
  const { lead, listing, matches = [], origin } = ctx;
  const firstName = lead.name.split(' ')[0] || lead.name;
  switch (trigger) {
    case 'lead_created': {
      const lines = [
        `Hi ${firstName}, this is Nest Group — thanks for telling us what you need.`,
        `You are looking for ${needsSummary(lead)}.`,
      ];
      if (matches.length) lines.push('', 'Here are the closest matches:', matchLines(matches, origin));
      lines.push('', 'When would you like a site visit? Reply with a date and time and we will confirm.');
      return lines.join('\n') + STOP_FOOTER;
    }
    case 'site_visit_booked': {
      const lines = [
        `Hi ${firstName}, your site visit is confirmed — Nest Group.`,
        listing
          ? `*${listing.name}* — ${listing.locality}, ${listing.city} · ${priceLabel(listing)} (indicative).`
          : `Your visit for ${needsSummary(lead)} is confirmed.`,
        lead.needs.visit ? `When: ${lead.needs.visit}.` : 'We will confirm the date and time here on WhatsApp.',
        'Please bring a photo ID. Ask us about the floor plan, total project area and payment plan when you are there.',
        'Need to move it? Reply here and we will reschedule.',
      ];
      return lines.join('\n') + STOP_FOOTER;
    }
    case 'site_visit_reminder': {
      const lines = [
        `Hi ${firstName}, a quick reminder from Nest Group.`,
        listing
          ? `Your visit to *${listing.name}* (${listing.locality}, ${listing.city}) is coming up.`
          : `Your site visit for ${needsSummary(lead)} is coming up.`,
        lead.needs.visit ? `When: ${lead.needs.visit}.` : '',
        'Please reply YES to confirm, or tell us a better time.',
      ].filter(Boolean);
      return lines.join('\n') + STOP_FOOTER;
    }
    case 'no_reply_24h': {
      const lines = [
        `Hi ${firstName}, this is Nest Group — just checking in on your enquiry for ${needsSummary(lead)}.`,
        'Would you like details, photos or a site visit for one of the matches we shared?',
        'Reply with the property name and we will send the full details.',
      ];
      if (matches.length) lines.push('', matchLines(matches.slice(0, 2), origin));
      return lines.join('\n') + STOP_FOOTER;
    }
    case 'site_visit_done': {
      const lines = [
        `Hi ${firstName}, thank you for visiting — Nest Group.`,
        listing ? `We hope *${listing.name}* felt right. The next step is a payment plan and document check — reply and we will walk you through it.` : 'The next step is a payment plan and document check — reply and we will walk you through it.',
      ];
      if (matches.length) {
        lines.push('', 'Two similar properties you may also like:', matchLines(matches.slice(0, 2), origin));
      }
      lines.push('', 'What did you think of the visit? Reply and tell us.');
      return lines.join('\n') + STOP_FOOTER;
    }
    case 'reengagement_7d': {
      const lines = [
        `Hi ${firstName}, this is Nest Group — still looking for ${needsSummary(lead)}?`,
      ];
      if (matches.length) lines.push('', 'One fresh match since we last spoke:', matchLines(matches.slice(0, 1), origin));
      lines.push('', 'Reply YES and we will arrange a site visit.');
      return lines.join('\n') + STOP_FOOTER;
    }
    case 'opt_out':
      return 'You have been opted out of Nest Group WhatsApp messages. Reply START any time to hear from us again.';
  }
}

export interface DueMessage {
  trigger: AutomationTrigger;
  leadId: string;
  leadName: string;
  phone: string;
  dedupeKey: string;
  dueAt: string;
  deferredTo: string | null;
  message: string;
  waFallback: string;
}

/**
 * Evaluate the time-based triggers from shared enquiries. Pure function over
 * ParsedLead rows: reminders from the visit date, 24h follow-up from
 * created_at (no updated_at column exists, so created_at is the proxy and
 * the message is sent only for leads still in New/Contacted), and 7-day
 * re-engagement for Contacted leads. Opted-out leads are excluded only when
 * the caller passes their ids (from whatsapp_logs, once that table exists).
 */
export function evaluateDueMessages(
  leads: ParsedLead[],
  origin: string,
  optedOutIds: string[] = [],
  now: Date = new Date(),
): DueMessage[] {
  const out: DueMessage[] = [];
  const quiet = isQuietHours(now);
  const deferredTo = quiet ? nextSendWindow(now) : null;
  const dayMs = 24 * 60 * 60 * 1000;
  for (const lead of leads) {
    if (optedOutIds.includes(lead.id)) continue;
    const created = lead.created_at ? new Date(lead.created_at).getTime() : NaN;
    const age = Number.isNaN(created) ? 0 : now.getTime() - created;
    const phone = normalizePhoneForWa(lead.phone);

    // Site-visit reminders: visit date within the next 24h, or today.
    if (lead.visitDate && (lead.status === 'Site Visit Booked' || lead.status === 'Contacted')) {
      const untilVisit = lead.visitDate.getTime() - now.getTime();
      if (untilVisit >= 0 && untilVisit <= dayMs) {
        const message = buildAutomationMessage('site_visit_reminder', { lead, origin });
        out.push({
          trigger: 'site_visit_reminder', leadId: lead.id, leadName: lead.name, phone,
          dedupeKey: dedupeKey('site_visit_reminder', lead.id),
          dueAt: now.toISOString(), deferredTo, message,
          waFallback: waLink(lead.phone, message),
        });
      }
    }
    // One 24h follow-up for leads still New/Contacted.
    if ((lead.status === 'New' || lead.status === 'Contacted') && age > dayMs && age <= 3 * dayMs) {
      const message = buildAutomationMessage('no_reply_24h', { lead, origin });
      out.push({
        trigger: 'no_reply_24h', leadId: lead.id, leadName: lead.name, phone,
        dedupeKey: dedupeKey('no_reply_24h', lead.id),
        dueAt: now.toISOString(), deferredTo, message,
        waFallback: waLink(lead.phone, message),
      });
    }
    // 7-day re-engagement, Contacted only.
    if (lead.status === 'Contacted' && age > 7 * dayMs && age <= 14 * dayMs) {
      const message = buildAutomationMessage('reengagement_7d', { lead, origin });
      out.push({
        trigger: 'reengagement_7d', leadId: lead.id, leadName: lead.name, phone,
        dedupeKey: dedupeKey('reengagement_7d', lead.id),
        dueAt: now.toISOString(), deferredTo, message,
        waFallback: waLink(lead.phone, message),
      });
    }
  }
  return out;
}

export type IncomingIntent =
  | 'stop'
  | 'greeting'
  | 'price'
  | 'visit'
  | 'brochure'
  | 'floorplan'
  | 'location'
  | 'property'
  | 'unknown';

/** Match an incoming WhatsApp message to an intent, then a property by name/locality. */
export function matchIncoming(
  text: string,
  listings: Listing[],
): { intent: IncomingIntent; listing?: Listing } {
  const t = text.toLowerCase();
  if (isOptOutText(text)) return { intent: 'stop' };
  if (/\b(hi|hello|hey|namaste|good morning|good evening)\b/.test(t)) return { intent: 'greeting' };
  if (/\bvisit\b|\bsite visit\b|\bschedule\b/.test(t)) return { intent: 'visit' };
  if (/\bbrochure\b/.test(t)) return { intent: 'brochure' };
  if (/\bfloor plan\b|\bfloorplan\b/.test(t)) return { intent: 'floorplan' };
  if (/\blocation\b|\bwhere\b|\baddress\b|\bdirection/.test(t)) return { intent: 'location' };
  if (/\bprice\b|\bcost\b|\brate\b|\bbudget\b/.test(t)) return { intent: 'price' };
  const byName = listings.find(
    (l) => t.includes(l.name.toLowerCase()) || (l.locality && t.includes(l.locality.toLowerCase())),
  );
  if (byName) return { intent: 'property', listing: byName };
  return { intent: 'unknown' };
}

/** Automated reply for an incoming message. Never invents a link or a price. */
export function buildKeywordReply(
  text: string,
  listings: Listing[],
  origin: string,
): { reply: string; listing?: Listing } {
  const { intent, listing } = matchIncoming(text, listings);
  const lead: ParsedLead | null = null;
  void lead;
  if (intent === 'stop') {
    return { reply: 'You have been opted out of Nest Group WhatsApp messages. Reply START any time to hear from us again. Thank you.' };
  }
  if (intent === 'greeting') {
    return {
      reply: [
        'Hi, this is Nest Group — homes, offices and industrial spaces across Chhattisgarh.',
        'Tell us: sector (Residential / Commercial / Industrial), city, budget and area — or reply with a property name.',
        'You can also reply VISIT to book a site visit, PRICE for a price, or BROCHURE for the brochure.',
      ].join('\n') + STOP_FOOTER,
    };
  }
  const target = listing || listings[0];
  if (intent === 'property' && target) {
    return {
      reply: buildPropertyCardMessage(target, { origin }) + '\n\nReply VISIT to book a site visit, or PRICE for the price details.' + STOP_FOOTER,
      listing: target,
    };
  }
  if (intent === 'price' && target) {
    return {
      reply: `*${target.name}* — ${target.locality}, ${target.city}: ${priceLabel(target)} (indicative). Reply VISIT to see it, or BROCHURE for the full details.` + STOP_FOOTER,
      listing: target,
    };
  }
  if (intent === 'brochure' && target) {
    const url = target.brochureUrl && /^https?:\/\//i.test(target.brochureUrl) ? target.brochureUrl : null;
    return {
      reply: url
        ? `Brochure for *${target.name}*: ${url}` + STOP_FOOTER
        : `The brochure for *${target.name}* is on request — reply here and we will send it on WhatsApp.` + STOP_FOOTER,
      listing: target,
    };
  }
  if (intent === 'floorplan' && target) {
    const url = target.floorPlans?.[0]?.url && /^https?:\/\//i.test(target.floorPlans[0].url) ? target.floorPlans[0].url : null;
    return {
      reply: url
        ? `Floor plan for *${target.name}*: ${url}` + STOP_FOOTER
        : `The floor plan for *${target.name}* is on request — reply here and we will send it on WhatsApp.` + STOP_FOOTER,
      listing: target,
    };
  }
  if (intent === 'location' && target) {
    return {
      reply: `*${target.name}* is in ${target.locality}, ${target.city}. Reply VISIT and we will share the exact meeting point for the site visit.` + STOP_FOOTER,
      listing: target,
    };
  }
  if (intent === 'visit') {
    return {
      reply: 'To book a site visit, reply with the property name, your preferred date and time, and your name — we will confirm here on WhatsApp. Or open the Nest Group site and tap Site Visit on any property.' + STOP_FOOTER,
    };
  }
  return {
    reply: [
      'Thanks for writing to Nest Group. Reply with a property name or locality, or tell us the sector, city, budget and area you are looking for.',
      'You can also reply PRICE, VISIT, BROCHURE, FLOOR PLAN or LOCATION.',
    ].join('\n') + STOP_FOOTER,
  };
}

/** Re-export for callers that only have a raw Enquiry row. */
export function parsedLeadFromEnquiry(e: Enquiry, listings: Listing[]): ParsedLead {
  return parseLead(e, listings);
}

export function needsFromMessage(message: string | null | undefined) {
  return parseNeedsFromMessage(message);
}
