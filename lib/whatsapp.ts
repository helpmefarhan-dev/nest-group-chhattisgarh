// WhatsApp lead system for Nest Group — client-safe helpers only.
// No token, secret, password or API key lives in this file. The sales number
// below is Farhan's already-published WhatsApp number (the same one used on
// his portfolio). It is a single labelled constant and can be overridden
// from Admin > Site Dashboard (browser-local override only).
import type { Enquiry, Listing } from './types';
import { priceLabel } from './types';

export const SALES_WHATSAPP_NUMBER = '917987874880';
export const SALES_WHATSAPP_LABEL = "Farhan's published WhatsApp number (portfolio)";

const WA_NUMBER_KEY = 'nestapp_whatsapp_number_v1';

export function effectiveWhatsAppNumber(override?: string | null): string {
  const digits = (override || '').replace(/\D/g, '');
  return digits || SALES_WHATSAPP_NUMBER;
}

export function loadWhatsAppOverride(): string {
  try {
    return localStorage.getItem(WA_NUMBER_KEY) || '';
  } catch {
    return '';
  }
}

export function saveWhatsAppOverride(value: string): void {
  try {
    localStorage.setItem(WA_NUMBER_KEY, value.replace(/\D/g, ''));
  } catch {}
}

/** Normalise any phone to the digits WhatsApp needs: 10-digit Indian numbers get +91. */
export function normalizePhoneForWa(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  if (digits.length === 13 && digits.startsWith('091')) return digits.slice(1);
  return digits;
}

export function waLink(phone: string, text: string): string {
  const digits = normalizePhoneForWa(phone);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export interface BuyerNeeds {
  name: string;
  phone: string;
  sector: string;
  city: string;
  budget: string;
  area: string;
  homeType: string;
  purpose: string;
  visit: string;
  source: string;
  message: string;
}

export const BUDGET_OPTIONS = [
  'Under ₹25L',
  '₹25–50L',
  '₹50L–1Cr',
  'Above ₹1Cr',
  'Price on request is fine',
];

export const SECTORS = ['Residential', 'Commercial', 'Industrial'];
export const LEAD_SOURCES = ['Site Visit', 'WhatsApp', 'Find My Home', 'Search', 'Share', 'Get in Touch'];

/** Structured needs as labelled lines at the top of the enquiry message field. */
export function needsToMessageLines(n: Partial<BuyerNeeds>): string {
  const lines: string[] = [];
  if (n.sector) lines.push(`Sector: ${n.sector}`);
  if (n.city) lines.push(`City: ${n.city}`);
  if (n.budget) lines.push(`Budget: ${n.budget}`);
  if (n.area) lines.push(`Area: ${n.area}`);
  if (n.homeType) lines.push(`Home type: ${n.homeType}`);
  if (n.purpose) lines.push(`Purpose: ${n.purpose}`);
  if (n.visit) lines.push(`Site visit: ${n.visit}`);
  if (n.source) lines.push(`Source: ${n.source}`);
  return lines.join('\n');
}

export function parseNeedsFromMessage(message: string | null | undefined): Partial<BuyerNeeds> {
  const out: Partial<BuyerNeeds> = {};
  if (!message) return out;
  const labels: (keyof BuyerNeeds)[] = ['sector', 'city', 'budget', 'area', 'homeType', 'purpose', 'visit', 'source'];
  const labelText: Record<string, keyof BuyerNeeds> = {
    Sector: 'sector', City: 'city', Budget: 'budget', Area: 'area',
    'Home type': 'homeType', Purpose: 'purpose', 'Site visit': 'visit', Source: 'source',
  };
  for (const line of message.split('\n')) {
    for (const [label, key] of Object.entries(labelText)) {
      if (line.toLowerCase().startsWith(`${label.toLowerCase()}:`)) {
        out[key] = line.slice(label.length + 1).trim();
      }
    }
  }
  void labels;
  return out;
}

function httpUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  return /^https?:\/\//i.test(u) ? u : null;
}

/**
 * Formatted WhatsApp property card. Only real URLs that exist on the listing
 * are included — Gallery / Floor plan / Master plan / Brochure lines are
 * omitted entirely when the listing has none. Never invents a link.
 */
export function buildPropertyCardMessage(
  l: Listing,
  opts: { origin: string; needs?: Partial<BuyerNeeds>; visitText?: string },
): string {
  const lines: string[] = [];
  lines.push(`*${l.name}*`);
  lines.push(`${l.locality}, ${l.city} · ${l.sector} · ${l.type}`);
  lines.push(`Price: ${priceLabel(l)} · indicative`);
  const specs = [l.config, l.areaText, l.status].filter(Boolean).join(' · ');
  if (specs) lines.push(`Specs: ${specs}`);
  if (l.rera) lines.push(`RERA: ${l.rera}`);
  const gallery = httpUrl(l.images?.[0]);
  if (gallery) lines.push(`Gallery: ${gallery}`);
  const floor = httpUrl(l.floorPlans?.[0]?.url);
  if (floor) lines.push(`Floor plan: ${floor}`);
  const master = httpUrl(l.masterPlan?.url);
  if (master) lines.push(`Master plan: ${master}`);
  const brochure = httpUrl(l.brochureUrl);
  if (brochure) lines.push(`Brochure: ${brochure}`);
  lines.push(`View property: ${opts.origin}#property=${l.id}`);
  const n = opts.needs;
  if (n && (n.sector || n.city || n.budget || n.area)) {
    lines.push('');
    lines.push('My needs:');
    const labelled = needsToMessageLines(n);
    if (labelled) lines.push(labelled);
  }
  if (opts.visitText) {
    lines.push('');
    lines.push(`I would like a site visit on ${opts.visitText} — please confirm.`);
  }
  return lines.join('\n');
}

export function buildLeadMessage(
  needs: Partial<BuyerNeeds>,
  matches: Listing[],
  origin: string,
): string {
  const lines: string[] = [];
  lines.push(`Hi Nest Group, I am ${needs.name || 'a buyer'} (${needs.phone || ''}).`);
  lines.push('I am looking for:');
  const labelled = needsToMessageLines(needs);
  if (labelled) lines.push(labelled);
  if (matches.length) {
    lines.push('');
    lines.push('Matching properties:');
    matches.slice(0, 3).forEach((l, i) => {
      lines.push(`${i + 1}. *${l.name}* — ${l.locality}, ${l.city} · ${priceLabel(l)} (indicative) — ${origin}#property=${l.id}`);
    });
  }
  lines.push('');
  lines.push('Please share details and help me plan a site visit.');
  return lines.join('\n');
}

export function buildFollowUpMessage(lead: Enquiry, listing?: Listing | null): string {
  const needs = parseNeedsFromMessage(lead.message);
  const parts = [`Hi ${lead.name}, this is Nest Group — following up on your enquiry.`];
  if (listing) parts.push(`You asked about *${listing.name}* (${listing.locality}, ${listing.city}).`);
  else if (needs.sector || needs.city) parts.push(`You were looking for ${[needs.sector, needs.city, needs.budget].filter(Boolean).join(' · ')}.`);
  parts.push('Would a quick call or a site visit help? Reply with a time that suits you and we will confirm.');
  return parts.join(' ');
}

/** Funnel stages. Older statuses (e.g. "Done") are kept under "Other" — never dropped. */
export const FUNNEL_STAGES = [
  'New',
  'Contacted',
  'Site Visit Booked',
  'Site Visit Done',
  'Negotiation',
  'Closed (Won)',
  'Closed (Lost)',
] as const;

export type ParsedLead = Enquiry & {
  needs: Partial<BuyerNeeds>;
  sector: string;
  city: string;
  budget: string;
  area: string;
  visitDate: Date | null;
  source: string;
};

export function parseLead(e: Enquiry, listings: Listing[]): ParsedLead {
  const needs = parseNeedsFromMessage(e.message);
  const linked = e.listing_id ? listings.find((l) => l.id === e.listing_id) : undefined;
  const visitDate = needs.visit ? parseVisitDate(needs.visit) : null;
  return {
    ...e,
    needs,
    sector: linked?.sector || needs.sector || 'Not specified',
    city: linked?.city || needs.city || 'Not specified',
    budget: needs.budget || 'Not specified',
    area: needs.area || linked?.locality || 'Not specified',
    visitDate,
    source: needs.source || e.kind || 'Not specified',
  };
}

export function parseVisitDate(raw: string): Date | null {
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) return d;
  // Try "10 Dec 2026, 11:00" style text the date parser may miss.
  const m = raw.match(/(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/);
  if (m) {
    const d2 = new Date(`${m[2]} ${m[1]}, ${m[3]}`);
    if (!Number.isNaN(d2.getTime())) return d2;
  }
  return null;
}

export function funnelCounts(leads: ParsedLead[]): { stage: string; count: number }[] {
  const counts: { stage: string; count: number }[] = FUNNEL_STAGES.map((stage) => ({
    stage,
    count: leads.filter((l) => l.status === stage).length,
  }));
  const other = leads.filter((l) => !FUNNEL_STAGES.includes(l.status as (typeof FUNNEL_STAGES)[number])).length;
  if (other > 0) counts.push({ stage: 'Other', count: other });
  return counts;
}

export interface AttentionItem {
  lead: ParsedLead;
  reason: string;
}

export function needsAttention(leads: ParsedLead[], now: Date = new Date()): AttentionItem[] {
  const out: AttentionItem[] = [];
  const oneDayAgo = now.getTime() - 24 * 60 * 60 * 1000;
  const threeDaysAgo = now.getTime() - 3 * 24 * 60 * 60 * 1000;
  const in48h = now.getTime() + 48 * 60 * 60 * 1000;
  for (const lead of leads) {
    const created = lead.created_at ? new Date(lead.created_at).getTime() : NaN;
    if (lead.status === 'New' && !Number.isNaN(created) && created < oneDayAgo) {
      out.push({ lead, reason: 'New lead waiting more than 1 day' });
    } else if (
      lead.status === 'Site Visit Booked' && lead.visitDate &&
      lead.visitDate.getTime() >= now.getTime() && lead.visitDate.getTime() <= in48h
    ) {
      out.push({ lead, reason: 'Site visit in the next 48 hours' });
    } else if (lead.status === 'Contacted' && !Number.isNaN(created) && created < threeDaysAgo) {
      out.push({ lead, reason: 'Contacted 3+ days ago, no newer activity recorded' });
    }
  }
  return out;
}

export function countBy<T extends string>(items: ParsedLead[], pick: (l: ParsedLead) => T): { label: string; count: number }[] {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = pick(item) || 'Not specified';
    map.set(k, (map.get(k) || 0) + 1);
  }
  return [...map.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
}

/** Segment leads in exactly Sector → City → Budget → Area order. */
export function segmentLeads(
  leads: ParsedLead[],
): Record<string, Record<string, Record<string, Record<string, ParsedLead[]>>>> {
  const tree: Record<string, Record<string, Record<string, Record<string, ParsedLead[]>>>> = {};
  for (const lead of leads) {
    const s = lead.sector, c = lead.city, b = lead.budget, a = lead.area;
    tree[s] = tree[s] || {};
    tree[s][c] = tree[s][c] || {};
    tree[s][c][b] = tree[s][c][b] || {};
    tree[s][c][b][a] = tree[s][c][b][a] || [];
    tree[s][c][b][a].push(lead);
  }
  return tree;
}

export function budgetLabelToBand(budget: string): string {
  if (/under/i.test(budget)) return 'under25';
  if (/25/i.test(budget) && /50/i.test(budget)) return '25-50';
  if (/50/i.test(budget) && /1\s*cr/i.test(budget)) return '50-100';
  if (/above/i.test(budget)) return 'above100';
  if (/request/i.test(budget)) return 'por';
  return '';
}
