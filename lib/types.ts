export type Role = 'viewer' | 'admin' | 'superadmin';

export interface Profile {
  id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  role: Role;
  created_at?: string;
  last_active?: string | null;
}

export interface Listing {
  id: string;
  name: string;
  dev: string;
  sector: 'Residential' | 'Commercial' | 'Industrial' | string;
  type: string;
  purpose: string[];
  locality: string;
  city: string;
  config: string;
  bhk: number[];
  areaText: string;
  areaMax: number | null;
  priceMin: number | null; // in lakh rupees; null = Price on request
  priceMax: number | null;
  onwards: boolean;
  status: string;
  rera: string | null;
  amenities: string[];
  featured: boolean;
  about: string;
  projectAreaAcres: number | null;
  projectAreaDisplay: string | null;
  imgKey: string;
  images: string[];
  floorPlans: { url: string; label: string }[];
  masterPlan: { url: string; caption: string } | null;
  brochureUrl: string | null;
  brochureTitle: string | null;
}

export interface Enquiry {
  id: string;
  listing_id: string | null;
  listing_name: string | null;
  name: string;
  phone: string;
  email: string | null;
  kind: string;
  message: string | null;
  status: string;
  created_at?: string;
  user_id?: string | null;
}

export interface SiteSettings {
  id: string;
  story_listing_id: string | null;
  hero_headline: string | null;
}

export const DEVELOPERS: Record<string, { name: string; short: string }> = {
  avinash: { name: 'Avinash Group', short: 'Avinash' },
  raheja: { name: 'Raheja Group', short: 'Raheja' },
  nest: { name: 'Nest Group', short: 'Nest' },
  wallfort: { name: 'Wallfort Properties', short: 'Wallfort' },
  singhania: { name: 'Singhania Buildcon Group', short: 'Singhania' },
  godrej: { name: 'Godrej Properties', short: 'Godrej' },
  rcp: { name: 'RCP Infratech', short: 'RCP' },
  rishabh: { name: 'Rishabh Builders', short: 'Rishabh' },
  lalganga: { name: 'Lalganga Group', short: 'Lalganga' },
  gt: { name: 'GT Group', short: 'GT' },
  vgr: { name: 'VGR Real Estate', short: 'VGR' },
  pioneer: { name: 'Pioneer Homes', short: 'Pioneer' },
  sumeet: { name: 'Sumeet Infracon', short: 'Sumeet' },
  aadharshila: { name: 'Aadharshila Group', short: 'Aadharshila' },
  sarthak: { name: 'Sarthak Builders', short: 'Sarthak' },
  goldbricks: { name: 'Goldbricks Infrastructure', short: 'Goldbricks' },
  shreekrishna: { name: 'Shree Krishna Builders', short: 'Shree Krishna' },
  rajat: { name: 'Rajat Buildtech', short: 'Rajat' },
  chouhan: { name: 'Chouhan Group', short: 'Chouhan' },
  laxmi: { name: 'Laxmi Builders', short: 'Laxmi' },
  shreeshyam: { name: 'Shree Shyam', short: 'Shree Shyam' },
  shreeram: { name: 'Shreeram Developers', short: 'Shreeram' },
  siddharth: { name: 'Siddharth', short: 'Siddharth' },
  shyamarealty: { name: 'Shyamarealty', short: 'Shyamarealty' },
  jaybrothers: { name: 'Jay Brothers', short: 'Jay Brothers' },
  viepl: { name: 'VIEPL', short: 'VIEPL' },
  dheeraa: { name: 'Dheeraa Group', short: 'Dheeraa' },
  firstman: { name: 'Firstman Group', short: 'Firstman' },
  rpbuilders: { name: 'R P Builders', short: 'R P Builders' },
  kapoor: { name: 'Kapoor Builders', short: 'Kapoor' },
  gayatri: { name: 'Maa Gayatri Developers', short: 'Maa Gayatri' },
  cgpartner: { name: 'Partner Developer — via Nest Group', short: 'Via Nest Group' },
};

export const CITIES = ['Raipur', 'Nava Raipur', 'Bhilai–Durg', 'Bilaspur', 'Jagdalpur'];

export function devName(slug: string): string {
  return DEVELOPERS[slug]?.name || slug || 'Developer';
}

export function priceLabel(l: Listing): string {
  if (l.priceMin == null && l.priceMax == null) return 'Price on request';
  const f = (v: number) => (v >= 100 ? `₹${(v / 100).toFixed(2).replace(/\.00$/, '')} Cr` : `₹${v} L`);
  if (l.priceMin != null && l.priceMax != null && l.priceMax !== l.priceMin) return `${f(l.priceMin)} – ${f(l.priceMax)}`;
  const v = l.priceMin ?? l.priceMax;
  return `${f(v!)}${l.onwards ? ' onwards' : ''}`;
}
