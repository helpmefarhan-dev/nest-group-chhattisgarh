import seedJson from './seed.json';
import { IMAGE_MAP as IM1 } from './images1';
import { IMAGE_MAP as IM2 } from './images2';
import type { Listing } from './types';

export const IMAGE_MAP: Record<string, string> = { ...IM1, ...IM2 };

export const SEED_LISTINGS: Listing[] = seedJson as unknown as Listing[];

export function imageFor(l: Listing): string {
  if (l.images && l.images.length) return l.images[0];
  return IMAGE_MAP[l.imgKey] || '';
}

export function galleryFor(l: Listing): string[] {
  if (l.images && l.images.length) return l.images;
  const cover = IMAGE_MAP[l.imgKey];
  return cover ? [cover] : [];
}

/** Convert a Supabase row (snake_case) to a Listing. */
export function rowToListing(r: Record<string, any>): Listing {
  return {
    id: r.id,
    name: r.name,
    dev: r.dev,
    sector: r.sector,
    type: r.type,
    purpose: r.purpose || ['Buy'],
    locality: r.locality,
    city: r.city,
    config: r.config || '',
    bhk: r.bhk || [],
    areaText: r.area_text || '',
    areaMax: r.area_max ?? null,
    priceMin: r.price_min ?? null,
    priceMax: r.price_max ?? null,
    onwards: Boolean(r.onwards),
    status: r.status || 'On request',
    rera: r.rera ?? null,
    amenities: r.amenities || [],
    featured: Boolean(r.featured),
    about: r.about || '',
    projectAreaAcres: r.project_area_acres ?? null,
    projectAreaDisplay: r.project_area_display ?? null,
    imgKey: r.img_key || '',
    images: r.images || [],
    floorPlans: r.floor_plans || [],
    masterPlan: r.master_plan || null,
    brochureUrl: r.brochure_url ?? null,
    brochureTitle: r.brochure_title ?? null,
  };
}

/** Convert a Listing to a Supabase row (snake_case) for insert/update. */
export function listingToRow(l: Partial<Listing>): Record<string, any> {
  const row: Record<string, any> = {};
  if (l.id !== undefined) row.id = l.id;
  if (l.name !== undefined) row.name = l.name;
  if (l.dev !== undefined) row.dev = l.dev;
  if (l.sector !== undefined) row.sector = l.sector;
  if (l.type !== undefined) row.type = l.type;
  if (l.purpose !== undefined) row.purpose = l.purpose;
  if (l.locality !== undefined) row.locality = l.locality;
  if (l.city !== undefined) row.city = l.city;
  if (l.config !== undefined) row.config = l.config;
  if (l.bhk !== undefined) row.bhk = l.bhk;
  if (l.areaText !== undefined) row.area_text = l.areaText;
  if (l.areaMax !== undefined) row.area_max = l.areaMax;
  if (l.priceMin !== undefined) row.price_min = l.priceMin;
  if (l.priceMax !== undefined) row.price_max = l.priceMax;
  if (l.onwards !== undefined) row.onwards = l.onwards;
  if (l.status !== undefined) row.status = l.status;
  if (l.rera !== undefined) row.rera = l.rera;
  if (l.amenities !== undefined) row.amenities = l.amenities;
  if (l.featured !== undefined) row.featured = l.featured;
  if (l.about !== undefined) row.about = l.about;
  if (l.projectAreaAcres !== undefined) row.project_area_acres = l.projectAreaAcres;
  if (l.projectAreaDisplay !== undefined) row.project_area_display = l.projectAreaDisplay;
  if (l.imgKey !== undefined) row.img_key = l.imgKey;
  if (l.images !== undefined) row.images = l.images;
  if (l.floorPlans !== undefined) row.floor_plans = l.floorPlans;
  if (l.masterPlan !== undefined) row.master_plan = l.masterPlan;
  if (l.brochureUrl !== undefined) row.brochure_url = l.brochureUrl;
  if (l.brochureTitle !== undefined) row.brochure_title = l.brochureTitle;
  return row;
}
