'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, supabaseConfigured, OWNER_EMAIL } from '../lib/supabase';
import { SEED_LISTINGS, IMAGE_MAP, galleryFor, imageFor, rowToListing, listingToRow } from '../lib/seed';
import { CITIES, devName, priceLabel, type Enquiry, type Listing, type Profile, type SiteSettings } from '../lib/types';
import { KACHNA_YOY, MICRO_MARKETS, INSIGHT_NOTES } from '../lib/insights';
import {
  AUTOMATION_FLOWS,
  AUTOMATION_TOGGLE_KEY,
  buildAutomationMessage,
  dedupeKey,
  isQuietHours,
  nextSendWindow,
  type AutomationTrigger,
} from '../lib/whatsapp-automation';
import {
  BUDGET_OPTIONS, FUNNEL_STAGES, SALES_WHATSAPP_NUMBER, buildFollowUpMessage, buildLeadMessage,
  buildPropertyCardMessage, budgetLabelToBand, countBy, effectiveWhatsAppNumber, funnelCounts,
  loadWhatsAppOverride, needsAttention, needsToMessageLines, normalizePhoneForWa, parseLead,
  parseNeedsFromMessage, saveWhatsAppOverride, segmentLeads, waLink, type BuyerNeeds, type ParsedLead,
} from '../lib/whatsapp';

type View = 'home' | 'Residential' | 'Commercial' | 'Industrial' | 'insights' | 'map' | 'favourites' | 'admin' | 'compare' | 'findmyhome';
const CACHE_KEY = 'nestapp_listings_cache_v1';
const CITY_KEY = 'nestgroup_city_v1';
const THEME_KEY = 'nestgroup_theme_v1';

function escId() { return 'l-' + Math.random().toString(36).slice(2, 9); }

export default function Home() {
  const [listings, setListings] = useState<Listing[]>(SEED_LISTINGS);
  const [fromDb, setFromDb] = useState(false);
  const [view, setView] = useState<View>('home');
  const [city, setCity] = useState<string>(() => (typeof window !== 'undefined' ? localStorage.getItem(CITY_KEY) || 'Raipur' : 'Raipur'));
  const [dark, setDark] = useState(false);
  const [q, setQ] = useState('');
  const [sectorFilter, setSectorFilter] = useState<string>('All');
  const [sort, setSort] = useState<'name' | 'priceAsc' | 'priceDesc'>('name');
  const [benefitIdx, setBenefitIdx] = useState(0);
  const [planFilter, setPlanFilter] = useState('All');
  const benefitsRef = useRef<HTMLDivElement>(null);
  const [detail, setDetail] = useState<Listing | null>(null);
  const [sharedMode, setSharedMode] = useState(false);
  const [favs, setFavs] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('nestapp_favs') || '[]'); } catch { return []; } });
  const [storyId, setStoryId] = useState<string | null>(null);
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [cityOpen, setCityOpen] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [imgOverrides, setImgOverrides] = useState<Record<string, string>>(() => { try { return JSON.parse(localStorage.getItem('nestapp_site_images_v1') || '{}'); } catch { return {}; } });
  const [layoutToggles, setLayoutToggles] = useState<{ showCollections: boolean; showDivisions: boolean; compactCards: boolean }>(() => { try { return JSON.parse(localStorage.getItem('nestapp_layout_v1') || 'null') || { showCollections: true, showDivisions: true, compactCards: false }; } catch { return { showCollections: true, showDivisions: true, compactCards: false }; } });
  useEffect(() => { try { localStorage.setItem('nestapp_site_images_v1', JSON.stringify(imgOverrides)); } catch {} }, [imgOverrides]);
  useEffect(() => { try { localStorage.setItem('nestapp_layout_v1', JSON.stringify(layoutToggles)); } catch {} }, [layoutToggles]);
  const siteImg = (slot: string, fallback: string) => imgOverrides[slot] || fallback;

  // ---- Auth (Supabase Auth, session persists across reloads) ----
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [authMsg, setAuthMsg] = useState('');
  const [authErr, setAuthErr] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const isAdmin = profile?.role === 'admin' || profile?.role === 'superadmin';
  const isSuper = profile?.role === 'superadmin';

  const [enquiries, setEnquiries] = useState<Enquiry[]>([]);
  const [allProfiles, setAllProfiles] = useState<Profile[]>([]);
  const [notice, setNotice] = useState('');

  const [enquiry, setEnquiry] = useState<{ open: boolean; listing: Listing | null; kind: string }>({ open: false, listing: null, kind: 'Get in Touch' });
  const [waOverride, setWaOverride] = useState<string>(() => loadWhatsAppOverride());
  const waNumber = effectiveWhatsAppNumber(waOverride);
  const [leadSheet, setLeadSheet] = useState<{ open: boolean; listing: Listing | null; kind: 'Site Visit' | 'WhatsApp Lead'; preset: Partial<BuyerNeeds> }>({ open: false, listing: null, kind: 'Site Visit', preset: {} });
  const openLead = useCallback((listing: Listing | null, kind: 'Site Visit' | 'WhatsApp Lead', preset: Partial<BuyerNeeds> = {}) => {
    setLeadSheet({ open: true, listing, kind, preset });
  }, []);
  const [finder, setFinder] = useState({ sector: 'All', city: 'Raipur', budget: '', area: '' });
  const [finderDone, setFinderDone] = useState(false);
  const [editing, setEditing] = useState<Listing | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => { document.documentElement.classList.toggle('dark', dark); try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch {} }, [dark]);
  useEffect(() => { try { setDark(localStorage.getItem(THEME_KEY) === 'dark'); } catch {} }, []);
  useEffect(() => { try { localStorage.setItem(CITY_KEY, city); } catch {} }, [city]);
  useEffect(() => { try { localStorage.setItem('nestapp_favs', JSON.stringify(favs)); } catch {} }, [favs]);
  useEffect(() => { saveWhatsAppOverride(waOverride); }, [waOverride]);

  const loadProfile = useCallback(async (uid: string, email: string | null) => {
    if (!supabase) return null;
    const { data } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle();
    if (data) {
      const p = data as Profile;
      setProfile(p);
      await supabase.from('profiles').update({ last_active: new Date().toISOString() }).eq('id', uid);
      return p;
    }
    // Profile row missing (e.g. trigger not yet run / older account): create it.
    // Role can only become superadmin for the owner email when none exists;
    // RLS + the database trigger enforce this — the browser cannot grant admin.
    let role: Profile['role'] = 'viewer';
    if (email === OWNER_EMAIL) {
      const { data: supers } = await supabase.from('profiles').select('id').eq('role', 'superadmin').limit(1);
      if (!supers || supers.length === 0) role = 'superadmin';
    }
    const { data: inserted, error } = await supabase.from('profiles').insert({ id: uid, email, role }).select().maybeSingle();
    if (!error && inserted) { setProfile(inserted as Profile); return inserted as Profile; }
    return null;
  }, []);

  const loadShared = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from('listings').select('*').order('name');
    if (!error && data && data.length) {
      const rows = (data as Record<string, any>[]).map(rowToListing);
      setListings(rows); setFromDb(true);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(rows)); } catch {}
    }
    const { data: sdata } = await supabase.from('site_settings').select('*').eq('id', 'main').maybeSingle();
    if (sdata) { setSettings(sdata as SiteSettings); setStoryId((sdata as SiteSettings).story_listing_id); }
  }, []);

  useEffect(() => {
    try { const raw = localStorage.getItem(CACHE_KEY); if (raw) setListings(JSON.parse(raw)); } catch {}
    loadShared();
    if (!supabase) return;
    supabase.auth.getSession().then(async ({ data }) => {
      const u = data.session?.user;
      if (u) { setUserId(u.id); setUserEmail(u.email ?? null); await loadProfile(u.id, u.email ?? null); }
    });
    const { data: sub } = supabase.auth.onAuthStateChange(async (_ev, session) => {
      const u = session?.user;
      if (u) { setUserId(u.id); setUserEmail(u.email ?? null); await loadProfile(u.id, u.email ?? null); }
      else { setUserId(null); setUserEmail(null); setProfile(null); }
    });
    return () => sub.subscription.unsubscribe();
  }, [loadShared, loadProfile]);

  // Shared-link view: #property=<id> opens that property view-only.
  useEffect(() => {
    const h = window.location.hash;
    const m = h.match(/#property=([A-Za-z0-9-]+)/);
    if (m) {
      const found = listings.find((l) => l.id === m[1]);
      if (found) { setDetail(found); setSharedMode(true); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listings.length]);

  const loadAdminData = useCallback(async () => {
    if (!supabase || !isAdmin) return;
    const { data: eq } = await supabase.from('enquiries').select('*').order('created_at', { ascending: false }).limit(100);
    if (eq) setEnquiries(eq as Enquiry[]);
    const { data: pf } = await supabase.from('profiles').select('*').order('last_active', { ascending: false }).limit(200);
    if (pf) setAllProfiles(pf as Profile[]);
  }, [isAdmin]);
  useEffect(() => { if (isAdmin) loadAdminData(); }, [isAdmin, loadAdminData]);

  async function updateEnquiryStatus(id: string, status: string) {
    if (!supabase || !isAdmin) { setNotice('Admin sign-in is required.'); return; }
    const { error } = await supabase.from('enquiries').update({ status }).eq('id', id);
    if (error) { setNotice('Could not update: ' + error.message); return; }
    await loadAdminData();
    setNotice(`Lead moved to ${status}.`);
  }

  async function signOut() {
    if (supabase) await supabase.auth.signOut();
    setProfile(null); setUserId(null); setUserEmail(null); setView('home');
  }

  async function submitAuth(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!supabase) { setAuthErr('Supabase is not configured yet. Ask the owner to add the Supabase URL and anon key in Vercel.'); return; }
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get('email') || '').trim().toLowerCase();
    const password = String(fd.get('password') || '');
    const name = String(fd.get('name') || '').trim();
    const phone = String(fd.get('phone') || '').trim();
    setAuthBusy(true); setAuthErr(''); setAuthMsg('');
    try {
      if (authMode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/reset` });
        if (error) throw error;
        setAuthMsg('Reset email sent. Check your inbox (and spam) for the link.');
      } else if (authMode === 'signup') {
        if (phone && !/^\d{10}$/.test(phone.replace(/\s/g, ''))) throw new Error('Phone must be 10 digits.');
        const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: name, phone } } });
        if (error) throw error;
        if (data.session) { await loadProfile(data.session.user.id, email); setAuthOpen(false); setNotice('Signed in. Welcome to Nest Group.'); }
        else setAuthMsg('Account created. If email confirmation is on, check your inbox and confirm, then sign in. The first account with the owner email becomes Superadmin; every other account is a viewer.');
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        if (data.session) { await loadProfile(data.session.user.id, email); setAuthOpen(false); setNotice('Signed in.'); }
      }
    } catch (err: any) { setAuthErr(err?.message || 'Something went wrong. Please try again.'); }
    setAuthBusy(false);
  }

  const filtered = useMemo(() => {
    let list = listings;
    if (city !== 'All Chhattisgarh') list = list.filter((l) => l.city === city);
    if (view === 'Residential' || view === 'Commercial' || view === 'Industrial') list = list.filter((l) => l.sector === view);
    if (sectorFilter !== 'All') list = list.filter((l) => l.sector === sectorFilter);
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      list = list.filter((l) => [l.name, l.locality, l.city, devName(l.dev), l.config, l.type].join(' ').toLowerCase().includes(needle));
    }
    return list;
  }, [listings, city, view, sectorFilter, q]);

  const sortedFiltered = useMemo(() => {
    const arr = [...filtered];
    if (sort === 'priceAsc') arr.sort((a, b) => (a.priceMin ?? Infinity) - (b.priceMin ?? Infinity));
    if (sort === 'priceDesc') arr.sort((a, b) => (b.priceMin ?? -1) - (a.priceMin ?? -1));
    if (sort === 'name') arr.sort((a, b) => a.name.localeCompare(b.name));
    return arr;
  }, [filtered, sort]);
  const finderMatches = useMemo(() => {
    if (!finderDone) return [];
    const answers: QuizAnswers = {
      city: finder.city === 'All Chhattisgarh' ? 'Anywhere in Chhattisgarh' : finder.city,
      sector: finder.sector === 'All' ? null : finder.sector,
      purpose: null,
      homeType: 'Any',
      budget: finder.budget ? budgetLabelToBand(finder.budget) : null,
    };
    return listings
      .map((l) => ({ listing: l, ...scoreListing(l, answers) }))
      .filter((r) => {
        if (finder.area.trim()) {
          const a = finder.area.trim().toLowerCase();
          if (!(l_locality_match(r.listing, a))) return false;
        }
        return r.pct >= 40;
      })
      .sort((a, b) => b.pct - a.pct || a.listing.name.localeCompare(b.listing.name))
      .slice(0, 6);
    function l_locality_match(l: Listing, a: string) {
      return `${l.locality} ${l.city}`.toLowerCase().includes(a);
    }
  }, [finderDone, finder, listings]);

  const planListings = useMemo(() => {
    if (planFilter === 'All') return listings;
    if (planFilter === 'Plots') return listings.filter((l) => (l.type || '').includes('Plot') || (l.config || '').toLowerCase().includes('plot'));
    if (planFilter === 'Offices') return listings.filter((l) => (l.type || '').includes('Office') || (l.config || '').includes('Office'));
    const bhk = parseInt(planFilter, 10);
    return listings.filter((l) => (l.bhk || []).includes(bhk));
  }, [listings, planFilter]);
  const planPick = planListings[0] || null;

  const story = storyId ? listings.find((l) => l.id === storyId) || null : (listings.find((l) => l.featured) || listings[0] || null);
  const HERO_KEY = '05aab6a0';
  const heroImg = siteImg('hero', IMAGE_MAP[HERO_KEY] || '');
  const storyImg = siteImg('story', imageFor(story || listings[0]) === heroImg ? (IMAGE_MAP['eaba1401'] || imageFor(story || listings[0])) : imageFor(story || listings[0]));
  const COLLECTIONS: { label: string; key: string; slot: string; query: string }[] = [
    { label: 'Luxury Villas', key: 'f47ec0b1', slot: 'col-villas', query: 'villa' },
    { label: 'Residential Plots', key: '2ab7d13c', slot: 'col-plots', query: 'plot' },
    { label: 'Sky Penthouses', key: 'f805e269', slot: 'col-penthouses', query: 'penthouse' },
    { label: 'Modern Offices', key: 'd378f3b4', slot: 'col-offices', query: 'office' },
    { label: 'Large Warehouses', key: '898d5d85', slot: 'col-warehouses', query: 'warehouse' },
  ];
  const SECTOR_COVERS: Record<string, { key: string; slot: string }> = {
    Residential: { key: '64378335', slot: 'sector-Residential' },
    Commercial: { key: 'e78a1f13', slot: 'sector-Commercial' },
    Industrial: { key: '900f0d0a', slot: 'sector-Industrial' },
  };
  const cityCounts = (c: string) => c === 'All Chhattisgarh' ? listings.length : listings.filter((l) => l.city === c).length;
  const areas = useMemo(() => [...new Set(filtered.map((l) => l.locality))].sort(), [filtered]);

  function shareListing(l: Listing) {
    const link = `${window.location.origin}${window.location.pathname}#property=${l.id}`;
    const text = `${l.name} — ${l.locality}, ${l.city} · ${priceLabel(l)} (indicative)`;
    if (navigator.share) navigator.share({ title: l.name, text, url: link }).catch(() => {});
    else { navigator.clipboard?.writeText(link); setNotice('Link copied.'); }
  }

  async function submitEnquiry(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // Client-generated id: the insert returns no rows under RLS (enquiries
    // are admin-read only), so the id is needed to auto-fire automation.
    const enquiryId = (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `lead-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const payload = {
      id: enquiryId,
      listing_id: enquiry.listing?.id ?? null,
      listing_name: enquiry.listing?.name ?? null,
      name: String(fd.get('name') || '').trim(),
      phone: String(fd.get('phone') || '').trim(),
      email: String(fd.get('email') || '').trim() || null,
      kind: enquiry.kind,
      message: String(fd.get('message') || '').trim() || null,
      user_id: userId,
    };
    if (supabase) {
      const { error } = await supabase.from('enquiries').insert(payload);
      if (error) { setNotice('Could not send enquiry: ' + error.message); return; }
      // Auto-fire the welcome automation: fire-and-forget, never blocks the
      // UI and never fails the lead save. The server derives everything
      // from the stored lead; nothing is shown to the visitor.
      void fetch('/api/whatsapp/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trigger: 'lead_created', leadId: enquiryId }),
      }).catch(() => {});
    }
    setEnquiry({ open: false, listing: null, kind: 'Get in Touch' });
    setNotice('Thank you. Nest Group will get in touch — no developer details are shared directly.');
    if (isAdmin) loadAdminData();
  }

  async function saveListing(l: Listing) {
    if (!supabase || !isAdmin) { setNotice('Admin sign-in is required to save.'); return; }
    const row = listingToRow(l);
    const exists = listings.some((x) => x.id === l.id);
    const { error } = exists
      ? await supabase.from('listings').update(row).eq('id', l.id)
      : await supabase.from('listings').insert(row);
    if (error) { setNotice('Could not save: ' + error.message); return; }
    setEditorOpen(false); setEditing(null); await loadShared(); setNotice('Saved — visible to every visitor now.');
  }

  async function deleteListing(id: string) {
    if (!supabase || !isAdmin) return;
    if (!confirm('Delete this listing for everyone?')) return;
    const { error } = await supabase.from('listings').delete().eq('id', id);
    if (error) { setNotice('Could not delete: ' + error.message); return; }
    await loadShared(); setNotice('Deleted.');
  }

  async function setStory(id: string | null) {
    setStoryId(id);
    if (supabase && isAdmin) {
      const { error } = await supabase.from('site_settings').upsert({ id: 'main', story_listing_id: id, hero_headline: settings?.hero_headline || 'Find Properties in Chhattisgarh' });
      if (error) setNotice('Story not saved: ' + error.message);
      else setNotice('Story of the Week updated for everyone.');
    }
  }

  const similar = (l: Listing): { listing: Listing; reasons: string[] }[] => {
    const same = listings.filter((x) => x.id !== l.id && x.sector === l.sector);
    const scored = same.map((x) => {
      let s = 0; const reasons: string[] = [];
      if (x.locality === l.locality) { s += 3; reasons.push('Same area'); }
      else if (x.city === l.city) { s += 1; reasons.push('Same city'); }
      if (l.priceMin && x.priceMin && Math.abs(x.priceMin - l.priceMin) / l.priceMin <= 0.25) { s += 2; reasons.push('Similar price'); }
      if (x.type === l.type) reasons.push(x.type);
      return { x, s, reasons: reasons.length ? reasons : ['More in this sector'] };
    }).sort((a, b) => b.s - a.s).slice(0, 3).map((r) => ({ listing: r.x, reasons: r.reasons }));
    return scored;
  };

  function toggleCompare(l: Listing) {
    setCompareIds((ids) => {
      if (ids.includes(l.id)) return ids.filter((x) => x !== l.id);
      if (ids.length >= 3) { setNotice('Compare holds up to 3 properties. Remove one first.'); return ids; }
      return [...ids, l.id];
    });
  }

  async function saveHeadline(headline: string) {
    if (!supabase || !isAdmin) { setNotice('Admin sign-in is required.'); return; }
    const { error } = await supabase.from('site_settings').upsert({ id: 'main', story_listing_id: storyId, hero_headline: headline });
    if (error) { setNotice('Headline not saved: ' + error.message); return; }
    setSettings((prev) => ({ id: 'main', story_listing_id: storyId, hero_headline: headline } as SiteSettings));
    setNotice('Headline updated for everyone.');
  }

  return (
    <div className={layoutToggles.compactCards ? 'compact' : ''} style={{ maxWidth: 1080, margin: '0 auto', padding: '12px 14px 140px' }}>
      <header className="topbar">
        <button className="wordmark" onClick={() => { setView('home'); setSharedMode(false); }}>
          {imgOverrides['logo'] ? <img src={imgOverrides['logo']} alt="Nest Group logo" style={{ width: 32, height: 32, borderRadius: 11, objectFit: 'cover' }} /> : <span className="wordmark-mark">n</span>}
          NEST&nbsp;GROUP
        </button>
        <span style={{ flex: 1 }} />
        <button className="chip" onClick={() => setDark(!dark)}>{dark ? 'Light' : 'Dark'} mode</button>
        {profile ? (
          <button className="chip" onClick={() => { if (confirm('Sign out?')) signOut(); }}>Hello, {profile.full_name || profile.email} · Sign out</button>
        ) : (
          <button className="chip" onClick={() => { setAuthMode('signin'); setAuthErr(''); setAuthMsg(''); setAuthOpen(true); }}>Sign in</button>
        )}
        <button className="btn terra" style={{ padding: '10px 16px' }} onClick={() => setEnquiry({ open: true, listing: null, kind: 'Get in Touch' })}>Get in Touch</button>
      </header>

      {sharedMode && detail && (
        <div className="glass" style={{ padding: '10px 14px', marginBottom: 12, fontSize: 14 }}>
          Shared property — view only. <button className="chip" onClick={() => { setSharedMode(false); setDetail(null); history.replaceState(null, '', window.location.pathname); }}>Back to Nest Group</button>
        </div>
      )}

      {!supabaseConfigured && (
        <div className="glass" style={{ padding: '10px 14px', marginBottom: 12, fontSize: 14 }}>
          Shared backend is not connected yet — showing the built-in listings. The owner adds the Supabase URL and anon key in Vercel to enable shared sign-in and sync.
        </div>
      )}
      {notice && <div className="glass" style={{ padding: '10px 14px', marginBottom: 12, fontSize: 14 }}>{notice} <button className="chip" onClick={() => setNotice('')}>Dismiss</button></div>}


      {view === 'home' && !sharedMode && (
        <div className="glass shine" style={{ padding: '9px 14px', marginBottom: 14, fontSize: 14, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {profile ? (<><span><strong>Hello, {profile.full_name || profile.email}</strong>{profile.phone ? ` · ${profile.phone}` : ''}</span><span style={{ flex: 1 }} /><button className="chip" onClick={() => { if (confirm('Sign out?')) signOut(); }}>Sign out</button></>)
          : (<><span>Welcome to Nest Group — sign in to save favourites and see your enquiries.</span><span style={{ flex: 1 }} /><button className="chip" onClick={() => { setAuthMode('signin'); setAuthOpen(true); }}>Sign in</button></>)}
        </div>
      )}

      {view === 'home' && (
        <section>
          <div className="hero2">
            <div className="hero2-photo">{heroImg && <img src={heroImg} alt="Homes across Chhattisgarh — representative image" />}</div>
            <span className="watermark" aria-hidden="true">NEST</span>
            <div className="hero2-copy">
              <span className="status-chip">Chhattisgarh · {listings.length} properties</span>
              <h1>{settings?.hero_headline || 'Find Properties in Chhattisgarh'}</h1>
              <p>Residential, commercial and industrial — one stop for buying, selling, leasing and renting across Chhattisgarh.</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn terra" onClick={() => setEnquiry({ open: true, listing: null, kind: 'Get in Touch' })}>Get in Touch</button>
                <button className="btn terra" style={{ background: '#fff', color: '#2B1D16' }} onClick={() => setView('findmyhome')}>✦ Find My Home</button>
                <button className="chip" style={{ background: 'rgba(250,246,239,.92)', color: '#2B1D16' }} onClick={() => setView('Residential')}>Browse properties</button>
              </div>
            </div>
            <div className="hero-sheet2">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search locality, project or developer…" aria-label="Search properties" />
              <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <button className="chip" onClick={() => setCityOpen(true)} aria-haspopup="dialog">City: {city} ▾</button>
                <span className="small muted">{cityCounts(city)} properties in {city}</span>
              </div>
            </div>
          </div>

          <section className="section">
            <span className="eyebrow">Overview</span>
            <h2>One stop for every<br />kind of property.</h2>
            <p className="lede">Nest Group brings residential, commercial and industrial property across Chhattisgarh into one place — with Nest Realty, Nest Constructions and Vision Nest behind it.</p>
            <table className="fact-table"><tbody>
              <tr><td>Properties listed</td><td>{listings.length}</td></tr>
              <tr><td>Cities covered</td><td>{CITIES.join(', ')}</td></tr>
              <tr><td>Sectors</td><td>Residential · Commercial · Industrial</td></tr>
              <tr><td>In {city}</td><td>{cityCounts(city)} properties</td></tr>
            </tbody></table>
          </section>

          <section className="section">
            <span className="eyebrow">Why Nest Group</span>
            <h2>Three divisions.<br />One conversation.</h2>
            <div className="benefits-wrap">
              <div className="benefits-photo">{(IMAGE_MAP['59eefa4e'] || heroImg) && <img src={IMAGE_MAP['59eefa4e'] || heroImg} alt="Chhattisgarh — representative image" loading="lazy" />}</div>
              <div className="benefits-row" ref={benefitsRef}>
                {([
                  { n: '01', t: 'Nest Realty', d: 'Residential, commercial and industrial property — buying, selling, leasing and renting, guided from first conversation to closure.' },
                  { n: '02', t: 'Nest Constructions', d: 'Turnkey homes, fit-outs and interiors — built and finished with the same care as the search.' },
                  { n: '03', t: 'Vision Nest', d: 'Launch marketing, sales and CRM support for developers and builders across Chhattisgarh.' },
                ]).map((b) => (
                  <article key={b.n} className="benefit-card">
                    <div className="benefit-num">{b.n}</div>
                    <h3 style={{ marginTop: 10 }}>{b.t}</h3>
                    <p className="muted">{b.d}</p>
                    <button className="btn terra" onClick={() => setEnquiry({ open: true, listing: null, kind: 'Get in Touch' })}>Get in Touch</button>
                  </article>
                ))}
              </div>
            </div>
            <div className="carousel-nav">
              <button aria-label="Previous" onClick={() => { setBenefitIdx((i) => Math.max(0, i - 1)); benefitsRef.current?.scrollBy({ left: -360, behavior: 'smooth' }); }}>←</button>
              <button aria-label="Next" onClick={() => { setBenefitIdx((i) => Math.min(2, i + 1)); benefitsRef.current?.scrollBy({ left: 360, behavior: 'smooth' }); }}>→</button>
              <span className="small muted" style={{ alignSelf: 'center' }}>{String(benefitIdx + 1).padStart(2, '0')} / 03 — swipe or use the arrows</span>
            </div>
          </section>

          <section className="section">
            <span className="eyebrow">Floor-plan explorer</span>
            <h2>Start with the plan<br />that fits your life.</h2>
            <div className="plan-explorer">
              <div className="plan-pills">
                {['All', '2 BHK', '3 BHK', '4 BHK', 'Plots', 'Offices'].map((t) => (
                  <button key={t} className={'chip' + (planFilter === t ? ' on' : '')} onClick={() => setPlanFilter(t)}>{t}</button>
                ))}
              </div>
              <div className="plan-stage">
                {planPick && planPick.floorPlans.length > 0 ? (
                  <img src={planPick.floorPlans[0].url} alt={planPick.floorPlans[0].label || 'Floor plan'} />
                ) : (
                  <div>
                    <p style={{ fontWeight: 800, fontSize: 18, margin: '0 0 6px' }}>Floor plan on request</p>
                    <p className="muted" style={{ margin: '0 0 12px' }}>{planPick ? `${planPick.name} — ${planPick.locality}, ${planPick.city}.` : 'No properties match this filter yet.'} Plans are shown only when a project provides one; nothing here is drawn or invented.</p>
                    <button className="btn terra" onClick={() => setEnquiry({ open: true, listing: planPick, kind: 'Get in Touch' })}>Get in Touch</button>
                  </div>
                )}
              </div>
              {planPick && (
                <div className="plan-summary">
                  <div><div className="big">{planPick.name}</div><div className="muted small">{planPick.locality}, {planPick.city} · {planPick.config || planPick.type}</div></div>
                  <div><div className="big">{planPick.areaText || 'On request'}</div><div className="muted small">Area size</div></div>
                  <div><div className="big">{priceLabel(planPick)}</div><div className="muted small">Indicative</div></div>
                  <button className="btn terra" onClick={() => setDetail(planPick)}>View Property</button>
                </div>
              )}
            </div>
          </section>

          {layoutToggles.showCollections && (
          <section style={{ marginTop: 22 }}>
            <span className="eyebrow">Collections</span>
            <h2>Collections</h2>
            <div className="collection-row">
              {COLLECTIONS.map((c) => (
                <button key={c.label} className="collection-tile" onClick={() => { setQ(c.query); }}>
                  <img src={siteImg(c.slot, IMAGE_MAP[c.key] || '')} alt={`${c.label} — representative image`} loading="lazy" />
                  <span className="collection-label">{c.label}</span>
                </button>
              ))}
            </div>
          </section>
          )}

          <section className="section needs-strip" id="needs-finder">
            <span className="eyebrow">What do you need?</span>
            <h2>Tell us what you need.<br />We find it, then WhatsApp you.</h2>
            <p className="lede">Pick sector, city and budget — in that order — and we will show the closest real listings, then send your needs straight to Nest Group on WhatsApp.</p>
            <div className="needs-pills">
              <span className="needs-label">Sector</span>
              {['All', 'Residential', 'Commercial', 'Industrial'].map((x) => (
                <button key={x} className={'chip' + (finder.sector === x ? ' on' : '')} onClick={() => setFinder((f) => ({ ...f, sector: x }))}>{x}</button>
              ))}
            </div>
            <div className="needs-pills">
              <span className="needs-label">City</span>
              {[...CITIES, 'All Chhattisgarh'].map((x) => (
                <button key={x} className={'chip' + (finder.city === x ? ' on' : '')} onClick={() => setFinder((f) => ({ ...f, city: x }))}>{x}</button>
              ))}
            </div>
            <div className="needs-pills">
              <span className="needs-label">Budget</span>
              {BUDGET_OPTIONS.map((x) => (
                <button key={x} className={'chip' + (finder.budget === x ? ' on' : '')} onClick={() => setFinder((f) => ({ ...f, budget: x }))}>{x}</button>
              ))}
            </div>
            <div className="needs-pills">
              <span className="needs-label">Area</span>
              <input value={finder.area} onChange={(e) => setFinder((f) => ({ ...f, area: e.target.value }))} placeholder="Area / locality, e.g. Kachna (optional)" style={{ maxWidth: 320 }} />
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
              <button className="btn terra" onClick={() => setFinderDone(true)}>Find matches &amp; WhatsApp us</button>
              {finderDone && <button className="btn ghost" onClick={() => setFinderDone(false)}>Change needs</button>}
            </div>
            {finderDone && (
              <div style={{ marginTop: 18 }}>
                {finderMatches.length === 0 ? (
                  <p className="muted">No close matches for {finder.sector} in {finder.city}{finder.budget ? ` at ${finder.budget}` : ''} yet. Send your needs on WhatsApp and Nest Group will look for you — nothing here is invented.</p>
                ) : (
                  <>
                    <p><strong>{finderMatches.length} closest matches</strong> <span className="muted small">— scored from your needs, top matches only.</span></p>
                    <div className="grid">{finderMatches.map(({ listing: l, pct, reasons }) => (
                      <div key={l.id}>
                        <ListingCard l={l} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing} onEnquire={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })} onSiteVisit={() => openLead(l, 'Site Visit')} isAdmin={isAdmin && !sharedMode} onEdit={() => { setEditing(l); setEditorOpen(true); }} onDelete={() => deleteListing(l.id)} comparing={compareIds.includes(l.id)} onCompare={() => toggleCompare(l)} />
                        <p className="small" style={{ marginTop: 6 }}><span className="reason-chip">{pct}% match</span>{reasons.map((r) => <span key={r} className="reason-chip">{r}</span>)}</p>
                      </div>
                    ))}</div>
                  </>
                )}
                <p style={{ marginTop: 12 }}>
                  <button className="btn terra" onClick={() => {
                    const needs: Partial<BuyerNeeds> = { sector: finder.sector, city: finder.city, budget: finder.budget, area: finder.area, source: 'Search' };
                    const msg = buildLeadMessage(needs, finderMatches.map((m) => m.listing), window.location.origin);
                    window.open(waLink(waNumber, msg), '_blank', 'noopener');
                  }}>Send my needs &amp; matches on WhatsApp</button>{' '}
                  <button className="btn ghost" onClick={() => openLead(null, 'WhatsApp Lead', { sector: finder.sector, city: finder.city, budget: finder.budget, area: finder.area, source: 'Search' })}>Tell us what you need</button>
                </p>
              </div>
            )}
          </section>

          <section className="section" style={{ marginTop: 56 }}>
            <span className="eyebrow">Browse by sector</span>
            <h2>Every kind of property,<br />in one place.</h2>
          </section>
          {(['Residential', 'Commercial', 'Industrial'] as const).map((sector) => {
            const preview = listings.filter((l) => l.sector === sector && (city === 'All Chhattisgarh' || l.city === city)).slice(0, 4);
            return (
              <section key={sector} style={{ marginTop: 22 }}>
                <div className="sector-cover">
                  <img src={siteImg(SECTOR_COVERS[sector].slot, IMAGE_MAP[SECTOR_COVERS[sector].key] || '')} alt={`${sector} properties — representative image`} loading="lazy" />
                  <span className="sector-cover-label">{sector}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <h2>{sector}</h2>
                  <button className="chip" onClick={() => setView(sector)}>See all ({listings.filter((l) => l.sector === sector).length})</button>
                </div>
                <div className="grid">{preview.map((l) => <ListingCard key={l.id} l={l} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing} onEnquire={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })} isAdmin={isAdmin && !sharedMode} onEdit={() => { setEditing(l); setEditorOpen(true); }} onDelete={() => deleteListing(l.id)} comparing={compareIds.includes(l.id)} onCompare={() => toggleCompare(l)}  onSiteVisit={() => openLead(l, 'Site Visit')} />)}</div>
                {preview.length === 0 && <p className="muted">No {sector.toLowerCase()} listings in {city} yet — try All Chhattisgarh.</p>}
              </section>
            );
          })}

          <section className="section">
            <span className="eyebrow">Location</span>
            <h2>Across Chhattisgarh,<br />starting in {city}.</h2>
            <div className="map-panel">
              <p className="lede" style={{ marginBottom: 0 }}>Pick a city to see what Nest Group lists there. The card below shows a real listing from the city you pick.</p>
              <div className="map-dots">
                {[...CITIES, 'All Chhattisgarh'].map((c) => (
                  <button key={c} className={'map-pin' + (city === c ? ' on' : '')} onClick={() => setCity(c)}>{c} · {cityCounts(c)}</button>
                ))}
              </div>
              {(() => { const pick = listings.find((l) => city === 'All Chhattisgarh' || l.city === city); return pick ? (
                <article className="map-popup">
                  <img src={imageFor(pick)} alt={`${pick.name} — representative image`} loading="lazy" />
                  <div style={{ padding: 14 }}>
                    <span className="tag">{city}</span>
                    <h3 style={{ marginTop: 8 }}>{pick.name}</h3>
                    <p className="muted small">{pick.locality} · {priceLabel(pick)} · indicative</p>
                    <button className="btn" onClick={() => setDetail(pick)}>View Property</button>
                  </div>
                </article>
              ) : <p className="muted">No listings in {city} yet.</p>; })()}
            </div>
          </section>

          <div className="band band-dark" style={{ marginTop: 56 }}>
            <div style={{ maxWidth: 1080, margin: '0 auto', padding: '0 14px' }}>
              <span className="eyebrow">At a glance</span>
              <div className="specs-grid">
                <div><div className="spec-big">{listings.length}</div><div className="spec-label">Properties listed</div></div>
                <div><div className="spec-big">{CITIES.length}</div><div className="spec-label">Cities covered</div></div>
                <div><div className="spec-big">3</div><div className="spec-label">Sectors — Residential, Commercial, Industrial</div></div>
                <div><div className="spec-big">{cityCounts('Raipur')}</div><div className="spec-label">Properties in Raipur</div></div>
              </div>
              <p className="small" style={{ color: 'rgba(245,237,227,.68)', marginTop: 18 }}>Prices are indicative. Verify RERA and registered prices. Representative images unless stated otherwise.</p>
            </div>
          </div>

          <section className="section">
          {story && (
            <section style={{ marginTop: 0 }}>
              <span className="eyebrow">Featured</span>
              <h2>Story of the Week</h2>
              <article className="card" onClick={() => setDetail(story)} style={{ cursor: 'pointer' }}>
                <img className="cover" src={storyImg} alt={`${story.name} — representative image`} style={{ height: 200 }} />
                <div style={{ padding: 14 }}>
                  <span className="tag">Featured</span>
                  <h3 style={{ margin: '8px 0 4px' }}>{story.name}</h3>
                  <p className="muted small">{story.locality}, {story.city} · {priceLabel(story)} · indicative</p>
                </div>
              </article>
            </section>
          )}

          </section>

          {layoutToggles.showDivisions && (
          <div className="band band-dark closing" style={{ marginTop: 56 }}>
            <p className="closing-giant" aria-hidden="true">NEST</p>
            <div style={{ maxWidth: 1080, margin: '0 auto', padding: '0 14px', position: 'relative' }}>
              <span className="eyebrow">Start with Nest Group</span>
              <h2>Find the place<br />that fits.</h2>
              <p className="lede">Tell Nest Group what you are looking for. One conversation covers Nest Realty, Nest Constructions and Vision Nest.</p>
              <p><strong>Nest Realty</strong> — Residential · Commercial · Industrial &nbsp;·&nbsp; <strong>Nest Constructions</strong> — Turnkey homes · Fit-outs · Interiors &nbsp;·&nbsp; <strong>Vision Nest</strong> — Launch marketing · Sales · CRM</p>
              <button className="btn terra" onClick={() => setEnquiry({ open: true, listing: null, kind: 'Get in Touch' })}>Get in Touch</button>
            </div>
          </div>
          )}
        </section>
      )}

      {(view === 'Residential' || view === 'Commercial' || view === 'Industrial') && (
        <section>
          <span className="eyebrow">{view}</span>
          <h1>{view} in {city}</h1>
          <p className="muted">{filtered.length} listings · Prices indicative · Representative images unless stated otherwise.</p>
          <div className="sector-cover">
            <img src={siteImg(SECTOR_COVERS[view].slot, IMAGE_MAP[SECTOR_COVERS[view].key] || '')} alt={`${view} — representative image`} loading="lazy" />
            <span className="sector-cover-label">{view}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
            <button className="chip" onClick={() => setCityOpen(true)} aria-haspopup="dialog">City: {city} ▾</button>
            {['All', 'Residential', 'Commercial', 'Industrial'].map((s) => <button key={s} className={'chip' + (sectorFilter === s ? ' on' : '')} onClick={() => setSectorFilter(s)}>{s}</button>)}
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" style={{ maxWidth: 260 }} />
            <label style={{ margin: 0 }}>Sort</label>
            <select value={sort} onChange={(e) => setSort(e.target.value as 'name' | 'priceAsc' | 'priceDesc')} style={{ width: 'auto' }}>
              <option value="name">Name A–Z</option>
              <option value="priceAsc">Price: low to high</option>
              <option value="priceDesc">Price: high to low</option>
            </select>
          </div>
          <div className="grid">{sortedFiltered.map((l) => <ListingCard key={l.id} l={l} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing} onEnquire={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })} isAdmin={isAdmin && !sharedMode} onEdit={() => { setEditing(l); setEditorOpen(true); }} onDelete={() => deleteListing(l.id)} comparing={compareIds.includes(l.id)} onCompare={() => toggleCompare(l)}  onSiteVisit={() => openLead(l, 'Site Visit')} />)}</div>
          {sortedFiltered.length === 0 && <p className="muted">No listings match. Try another city or clear the search.</p>}
          {isAdmin && <p><button className="btn" onClick={() => { setEditing(null); setEditorOpen(true); }}>+ Add Property</button></p>}
        </section>
      )}

      {view === 'favourites' && (
        <section>
          <span className="eyebrow">Saved</span>
          <h1>Favourites</h1>
          {favs.length === 0 ? <p className="muted">No favourites yet. Tap the heart on a property to save it on this device.</p> : (
            <div className="grid">{listings.filter((l) => favs.includes(l.id)).map((l) => <ListingCard key={l.id} l={l} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing} onEnquire={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })} isAdmin={false} onEdit={() => {}} onDelete={() => {}} comparing={compareIds.includes(l.id)} onCompare={() => toggleCompare(l)}  onSiteVisit={() => openLead(l, 'Site Visit')} />)}</div>
          )}
        </section>
      )}

      {view === 'map' && (
        <section>
          <span className="eyebrow">Location</span>
          <h1>Map — Chhattisgarh</h1>
          <p className="muted">List-first map. Pick a city, then an area.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="chip" onClick={() => setCityOpen(true)} aria-haspopup="dialog">City: {city} ▾</button>
            <span className="small muted">{cityCounts(city)} properties</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            {areas.map((a) => <button key={a} className="chip" onClick={() => setQ(a)}>{a}</button>)}
          </div>
          <div className="grid" style={{ marginTop: 14 }}>{filtered.map((l) => <ListingCard key={l.id} l={l} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing} onEnquire={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })} isAdmin={false} onEdit={() => {}} onDelete={() => {}} comparing={compareIds.includes(l.id)} onCompare={() => toggleCompare(l)}  onSiteVisit={() => openLead(l, 'Site Visit')} />)}</div>
        </section>
      )}

      {view === 'insights' && <InsightsView onOpen={(l) => setDetail(l)} listings={listings} headerImg={siteImg('insights', IMAGE_MAP['26c250be'] || '')} />}

      {view === 'findmyhome' && !sharedMode && (
        <FindMyHomeView
          listings={listings} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing}
          onEnquire={(l) => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })}
          onSiteVisit={(l) => openLead(l, 'Site Visit')}
          isAdmin={isAdmin && !sharedMode}
          onEdit={(l) => { setEditing(l); setEditorOpen(true); }} onDelete={(id) => deleteListing(id)}
          comparing={compareIds} onCompare={toggleCompare} onBrowse={(v) => setView(v)}
        />
      )}

      {view === 'compare' && (
        <section>
          <span className="eyebrow">Side by side</span>
          <h1>Compare</h1>
          {compareIds.length < 2 ? <p className="muted">Select 2–3 properties with Compare on any card to see them side by side.</p> : (
            <div className="compare-table">
              <div className="cmp-head">Property</div>
              {compareIds.map((id) => { const l = listings.find((x) => x.id === id)!; return <div key={id}><img src={imageFor(l)} alt={l.name} style={{ borderRadius: 10, height: 90, width: '100%', objectFit: 'cover' }} /><strong>{l.name}</strong></div>; })}
              <div className="cmp-head">Area</div>
              {compareIds.map((id) => { const l = listings.find((x) => x.id === id)!; return <div key={id}>{l.locality}, {l.city}</div>; })}
              <div className="cmp-head">Price</div>
              {compareIds.map((id) => { const l = listings.find((x) => x.id === id)!; return <div key={id}><strong>{priceLabel(l)}</strong> · indicative</div>; })}
              <div className="cmp-head">Configuration</div>
              {compareIds.map((id) => { const l = listings.find((x) => x.id === id)!; return <div key={id}>{l.config || 'On request'}</div>; })}
              <div className="cmp-head">Area size</div>
              {compareIds.map((id) => { const l = listings.find((x) => x.id === id)!; return <div key={id}>{l.areaText || 'On request'}</div>; })}
              <div className="cmp-head">Total Project Area</div>
              {compareIds.map((id) => { const l = listings.find((x) => x.id === id)!; return <div key={id}>{l.projectAreaDisplay || (l.projectAreaAcres ? `${l.projectAreaAcres} acres` : 'On request')}</div>; })}
              <div className="cmp-head">Status</div>
              {compareIds.map((id) => { const l = listings.find((x) => x.id === id)!; return <div key={id}>{l.status}</div>; })}
              <div className="cmp-head">RERA</div>
              {compareIds.map((id) => { const l = listings.find((x) => x.id === id)!; return <div key={id}>{l.rera || 'On request'}</div>; })}
              <div className="cmp-head"></div>
              {compareIds.map((id) => { const l = listings.find((x) => x.id === id)!; return <div key={id}><button className="btn terra" onClick={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })}>Get in Touch</button></div>; })}
            </div>
          )}
          <p><button className="chip" onClick={() => setCompareIds([])}>Clear comparison</button></p>
        </section>
      )}

      {view === 'admin' && isAdmin && (
        <AdminView
          listings={listings} enquiries={enquiries} profiles={allProfiles} profile={profile}
          onRefresh={() => { loadShared(); loadAdminData(); }}
          onEdit={(l) => { setEditing(l); setEditorOpen(true); }}
          onDelete={deleteListing}
          onAdd={() => { setEditing(null); setEditorOpen(true); }}
          onStory={setStory} storyId={storyId}
          imgOverrides={imgOverrides} onImgOverride={(slot, url) => setImgOverrides((o) => ({ ...o, [slot]: url }))}
          onResetImages={() => setImgOverrides({})}
          onSaveHeadline={saveHeadline} headline={settings?.hero_headline || 'Find Properties in Chhattisgarh'}
          layoutToggles={layoutToggles} onLayoutToggle={(k) => setLayoutToggles((t) => ({ ...t, [k]: !t[k] }))}
          onEnquiryDone={async (id) => { if (supabase) { await supabase.from('enquiries').update({ status: 'Done' }).eq('id', id); loadAdminData(); } }}
          waNumber={waNumber} onWaNumber={(v) => setWaOverride(v.replace(/\D/g, ''))} onStatus={updateEnquiryStatus} onOpenListing={(l) => setDetail(l)}
        />
      )}
      {view === 'admin' && !isAdmin && (
        <section><span className="eyebrow">Restricted</span><h1>Admin</h1><p>Admin is only visible after signing in with an admin account. <button className="btn" onClick={() => setAuthOpen(true)}>Sign in</button></p></section>
      )}

      {detail && (
        <DetailSheet
          l={detail} similar={similar(detail)} shared={sharedMode}
          onClose={() => { setDetail(null); setSharedMode(false); history.replaceState(null, '', window.location.pathname); }}
          onOpen={setDetail} onShare={shareListing}
          onEnquire={(kind) => setEnquiry({ open: true, listing: detail, kind })}
          onSiteVisit={() => openLead(detail, 'Site Visit')}
          isAdmin={isAdmin && !sharedMode}
          onEdit={() => { setEditing(detail); setEditorOpen(true); }}
          onDelete={() => { const id = detail.id; setDetail(null); deleteListing(id); }}
          userName={profile?.full_name || ''} userPhone={profile?.phone || ''} userEmail={userEmail || ''}
        />
      )}

      {authOpen && (
        <div className="sheet" onClick={() => setAuthOpen(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginTop: 0 }}>{authMode === 'signin' ? 'Sign in' : authMode === 'signup' ? 'Create account' : 'Forgot password'}</h2>
            <p className="muted small">One central Supabase account. Sign in on any device with the same email and password — your role and session travel with the account, not the browser. The first account created with {OWNER_EMAIL} becomes Superadmin; every other account is a viewer and never sees Admin. No admin setup is offered to the public.</p>
            {!supabaseConfigured && <p style={{ color: '#b3261e' }}>Supabase is not configured yet (URL / anon key missing in Vercel).</p>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="chip" onClick={() => setAuthMode('signin')}>Sign in</button>
              <button className="chip" onClick={() => setAuthMode('signup')}>Create account</button>
              <button className="chip" onClick={() => setAuthMode('forgot')}>Forgot password</button>
            </div>
            <form onSubmit={submitAuth}>
              {authMode === 'signup' && (<><label>Full name</label><input name="name" required placeholder="Your name" /><label>Phone (10 digits)</label><input name="phone" inputMode="numeric" placeholder="98XXXXXXXX" /></>)}
              <label>Email</label>
              <input name="email" type="email" required placeholder="you@example.com" />
              {authMode !== 'forgot' && (<><label>Password</label><input name="password" type="password" required minLength={8} placeholder="At least 8 characters" /></>)}
              {authErr && <p style={{ color: '#b3261e' }}>{authErr}</p>}
              {authMsg && <p>{authMsg}</p>}
              <p><button className="btn" disabled={authBusy}>{authBusy ? 'Please wait…' : authMode === 'signin' ? 'Sign in' : authMode === 'signup' ? 'Create account' : 'Send reset email'}</button></p>
            </form>
            <p className="small muted">Forgot your password? Use “Forgot password” above — Supabase emails you a reset link. Your password is never stored in this site.</p>
            <p><button className="btn ghost" onClick={() => setAuthOpen(false)}>Close</button></p>
          </div>
        </div>
      )}

      {enquiry.open && (
        <div className="sheet" onClick={() => setEnquiry({ open: false, listing: null, kind: 'Get in Touch' })}>
          <div onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginTop: 0 }}>{enquiry.kind}{enquiry.listing ? ` — ${enquiry.listing.name}` : ''}</h2>
            <p className="muted small">Your enquiry goes to Nest Group only. No developer or builder contact details are shared on this platform.</p>
            <form onSubmit={submitEnquiry}>
              <label>Your name</label><input name="name" required defaultValue={profile?.full_name || ''} />
              <label>Phone (10 digits)</label><input name="phone" required inputMode="numeric" defaultValue={profile?.phone || ''} />
              <label>Email (optional)</label><input name="email" type="email" defaultValue={userEmail || ''} />
              <label>Message</label><textarea name="message" rows={3} placeholder="Tell us what you are looking for…" />
              <p><button className="btn terra">Send enquiry</button> <button type="button" className="btn ghost" onClick={() => setEnquiry({ open: false, listing: null, kind: 'Get in Touch' })}>Cancel</button></p>
            </form>
          </div>
        </div>
      )}

      {leadSheet.open && (
        <LeadSheet
          listing={leadSheet.listing} kind={leadSheet.kind} preset={leadSheet.preset}
          listings={listings} waNumber={waNumber}
          defaultName={profile?.full_name || ''} defaultPhone={profile?.phone || ''}
          onClose={() => setLeadSheet({ open: false, listing: null, kind: 'Site Visit', preset: {} })}
          onSaved={(msg) => { setNotice(msg); if (isAdmin) loadAdminData(); }}
        />
      )}

      {editorOpen && isAdmin && (
        <ListingEditor
          initial={editing}
          onClose={() => { setEditorOpen(false); setEditing(null); }}
          onSave={saveListing}
        />
      )}

      {cityOpen && (
        <div className="sheet" role="dialog" aria-label="Choose city" onClick={() => setCityOpen(false)}>
          <div className="glass shine" onClick={(e) => e.stopPropagation()} style={{ padding: 20 }}>
            <h2 style={{ marginTop: 0 }}>Choose city</h2>
            <p className="small muted">Raipur is shown by default.</p>
            {[...CITIES, 'All Chhattisgarh'].map((c) => (
              <button key={c} className={'chip' + (city === c ? ' on' : '')} onClick={() => { setCity(c); setCityOpen(false); }} style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 8 }}>{c} · {cityCounts(c)} properties</button>
            ))}
            <p><button className="btn" onClick={() => { setCity('Raipur'); setCityOpen(false); }}>Reset to Raipur</button> <button className="btn ghost" onClick={() => setCityOpen(false)}>Close</button></p>
          </div>
        </div>
      )}

      {!sharedMode && compareIds.length > 0 && (
        <div className="glass compare-tray">
          <span><strong>Compare ({compareIds.length}/3)</strong></span>
          <button className="btn" onClick={() => setView('compare')}>View comparison</button>
          <button className="chip" onClick={() => setCompareIds([])}>Clear</button>
        </div>
      )}

      {!sharedMode && (
        <nav className="bottomnav" aria-label="Main navigation">
          {([
            { v: 'home' as View, label: 'Home', ico: '⌂', raised: true },
            { v: 'Residential' as View, label: 'Residential', ico: '▦' },
            { v: 'Commercial' as View, label: 'Commercial', ico: '▤' },
            { v: 'Industrial' as View, label: 'Industrial', ico: '⚒' },
            { v: 'insights' as View, label: 'Insights', ico: '◈' },
            { v: 'findmyhome' as View, label: 'Find My Home', ico: '✦' },
            { v: 'map' as View, label: 'Map', ico: '◎' },
            { v: 'favourites' as View, label: 'Favourites', ico: '♥' },
          ]).map((n) => (
            <button key={n.v} className={(view === n.v ? 'on ' : '') + (n.raised ? 'home-raised' : '')} onClick={() => setView(n.v)}><span className="nav-ico">{n.ico}</span>{n.label}</button>
          ))}
          {isAdmin && <button className={view === 'admin' ? 'on' : ''} onClick={() => { setView('admin'); loadAdminData(); }}><span className="nav-ico">✦</span>Admin</button>}
        </nav>
      )}

      <footer className="site-footer">
        <p style={{ margin: '0 0 6px', fontWeight: 800, fontSize: 20 }}>Nest Group — Chhattisgarh</p>
        <p className="small muted" style={{ margin: '0 0 10px' }}>Prices are indicative. Verify RERA and registered prices. Representative images unless stated otherwise.</p>
        <button className="btn terra" onClick={() => setEnquiry({ open: true, listing: null, kind: 'Get in Touch' })}>Get in Touch</button>{' '}
        <button className="chip" onClick={() => { setAuthMode('signin'); setAuthOpen(true); }}>Admin sign-in</button>
        <p className="small muted">{fromDb ? 'Shared data: live from Supabase.' : 'Shared data: built-in listings (Supabase not connected or empty).'}</p>
      </footer>
    </div>
  );
}
type QuizAnswers = { city: string | null; sector: string | null; purpose: string | null; homeType: string | null; budget: string | null };

const QUIZ_STEPS: { key: keyof QuizAnswers; title: string; sub: string; options: { label: string; value: string }[] }[] = [
  { key: 'city', title: 'Where in Chhattisgarh?', sub: 'Pick the city you want to live or work in.', options: [...CITIES.map((c) => ({ label: c, value: c })), { label: 'Anywhere in Chhattisgarh', value: 'Anywhere in Chhattisgarh' }] },
  { key: 'sector', title: 'What kind of property?', sub: 'One conversation covers all three.', options: ['Residential', 'Commercial', 'Industrial'].map((s) => ({ label: s, value: s })) },
  { key: 'purpose', title: 'What are you planning?', sub: 'Buy, lease or rent — we will only match what a listing actually offers.', options: ['Buy', 'Lease', 'Rent'].map((s) => ({ label: s, value: s })) },
  { key: 'homeType', title: 'What type of place?', sub: 'Choose the closest fit. Any works too.', options: ['Apartment', 'Villa', 'Plot', 'Office', 'Warehouse', 'Any'].map((s) => ({ label: s, value: s })) },
  { key: 'budget', title: 'What is your budget?', sub: 'Prices are indicative. Where no sourced price exists, we say Price on request — never a guess.', options: [
    { label: 'Under ₹25L', value: 'under25' }, { label: '₹25–50L', value: '25-50' }, { label: '₹50L–1Cr', value: '50-100' },
    { label: 'Above ₹1Cr', value: 'above100' }, { label: 'Price on request is fine', value: 'por' },
  ] },
];

const BUDGET_BANDS: Record<string, [number, number]> = { under25: [0, 25], '25-50': [25, 50], '50-100': [50, 100], above100: [100, Infinity] };

function scoreListing(l: Listing, a: QuizAnswers): { pct: number; reasons: string[] } {
  let score = 0; let max = 0; const reasons: string[] = [];
  if (a.city) {
    max += 30;
    if (a.city === 'Anywhere in Chhattisgarh') score += 10;
    else if (l.city === a.city || (a.city === 'Bhilai–Durg' && l.city === 'Durg')) { score += 30; reasons.push('Same city'); }
  }
  if (a.sector) { max += 25; if (l.sector === a.sector) { score += 25; reasons.push(l.sector); } }
  if (a.purpose) { max += 20; if ((l.purpose || []).includes(a.purpose)) { score += 20; reasons.push(a.purpose); } }
  if (a.homeType && a.homeType !== 'Any') {
    max += 15;
    const hay = `${l.type} ${l.config}`.toLowerCase();
    if (hay.includes(a.homeType.toLowerCase())) { score += 15; reasons.push(l.type); }
  }
  if (a.budget) {
    max += 20;
    if (a.budget === 'por') { if (l.priceMin == null && l.priceMax == null) { score += 20; reasons.push('Price on request'); } }
    else {
      const [lo, hi] = BUDGET_BANDS[a.budget];
      const mn = l.priceMin ?? l.priceMax; const mx = l.priceMax ?? l.priceMin;
      if (mn != null && mx != null) {
        if (mn <= hi && mx >= lo) { score += 20; reasons.push('In your budget'); }
        else if ((hi < mn && mn - hi <= 20) || (mx < lo && lo - mx <= 20)) score += 8;
      }
    }
  }
  return { pct: max ? Math.round((score / max) * 100) : 0, reasons: reasons.slice(0, 2) };
}

function FindMyHomeView({ listings, favs, setFavs, onOpen, onShare, onEnquire, onSiteVisit, isAdmin, onEdit, onDelete, comparing, onCompare, onBrowse }: {
  listings: Listing[]; favs: string[]; setFavs: (f: string[]) => void; onOpen: (l: Listing) => void; onShare: (l: Listing) => void;
  onEnquire: (l: Listing) => void; onSiteVisit: (l: Listing) => void; isAdmin: boolean; onEdit: (l: Listing) => void; onDelete: (id: string) => void;
  comparing: string[]; onCompare: (l: Listing) => void; onBrowse: (v: View) => void;
}) {
  const [step, setStep] = useState(0);
  const [phase, setPhase] = useState<'quiz' | 'results'>('quiz');
  const [answers, setAnswers] = useState<QuizAnswers>({ city: null, sector: null, purpose: null, homeType: null, budget: null });
  const [deckIndex, setDeckIndex] = useState(0);
  const [passed, setPassed] = useState<string[]>([]);
  const [shortlist, setShortlist] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('nestapp_shortlist_v1') || '[]'); } catch { return []; } });
  const [celebrate, setCelebrate] = useState(false);
  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  const [exiting, setExiting] = useState<null | 'left' | 'right'>(null);
  const [shownCount, setShownCount] = useState(0);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const advanceTimer = useRef<number | null>(null);
  const celebrateTimer = useRef<number | null>(null);

  useEffect(() => { try { localStorage.setItem('nestapp_shortlist_v1', JSON.stringify(shortlist)); } catch {} }, [shortlist]);
  // Scroll to top when Find My Home opens so the sticky top bar cannot cover its heading or first question.
  useEffect(() => { window.scrollTo(0, 0); }, []);
  useEffect(() => () => { if (advanceTimer.current) window.clearTimeout(advanceTimer.current); if (celebrateTimer.current) window.clearTimeout(celebrateTimer.current); }, []);

  const ranked = useMemo(() => {
    if (phase !== 'results') return [];
    return listings
      .map((l) => ({ listing: l, ...scoreListing(l, answers) }))
      .sort((a, b) => b.pct - a.pct || a.listing.name.localeCompare(b.listing.name));
  }, [listings, answers, phase]);
  const exact = useMemo(() => ranked.filter((r) => r.pct >= 60), [ranked]);
  const isExact = exact.length > 0;
  const deck = useMemo(() => (isExact ? exact.slice(0, 12) : ranked.slice(0, 5)), [exact, ranked, isExact]);
  const matchCount = isExact ? exact.length : 0;

  useEffect(() => {
    if (phase !== 'results') return;
    setShownCount(0);
    const start = Date.now();
    const t = window.setInterval(() => {
      const p = Math.min(1, (Date.now() - start) / 900);
      setShownCount(Math.round(matchCount * p));
      if (p >= 1) window.clearInterval(t);
    }, 30);
    return () => window.clearInterval(t);
  }, [phase, matchCount]);

  const current = deck[deckIndex] || null;
  const shortlistedListings = useMemo(() => shortlist.map((id) => listings.find((l) => l.id === id)).filter(Boolean) as Listing[], [shortlist, listings]);
  const deckDone = phase === 'results' && deckIndex >= deck.length;

  function goNext() {
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    if (step < QUIZ_STEPS.length - 1) setStep(step + 1);
    else { setDeckIndex(0); setPassed([]); setPhase('results'); }
  }
  function choose(value: string) {
    const key = QUIZ_STEPS[step].key;
    setAnswers((a) => ({ ...a, [key]: value }));
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    advanceTimer.current = window.setTimeout(goNext, 220);
  }
  function skipStep() {
    const key = QUIZ_STEPS[step].key;
    setAnswers((a) => ({ ...a, [key]: null }));
    goNext();
  }
  function backStep() {
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    setStep(Math.max(0, step - 1));
  }
  function startAgain() {
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    setAnswers({ city: null, sector: null, purpose: null, homeType: null, budget: null });
    setStep(0); setDeckIndex(0); setPassed([]); setPhase('quiz');
  }
  function advanceDeck(dir: 'left' | 'right') {
    if (exiting || !current) return;
    setExiting(dir);
    window.setTimeout(() => { setDeckIndex((i) => i + 1); setDrag({ x: 0, y: 0, active: false }); setExiting(null); }, 240);
  }
  function passCurrent() { if (!current) return; setPassed((p) => [...p, current.listing.id]); advanceDeck('left'); }
  function shortlistCurrent() {
    if (!current) return;
    const first = shortlist.length === 0;
    if (!shortlist.includes(current.listing.id)) setShortlist((s) => [...s, current.listing.id]);
    if (first) {
      setCelebrate(true);
      if (celebrateTimer.current) window.clearTimeout(celebrateTimer.current);
      celebrateTimer.current = window.setTimeout(() => setCelebrate(false), 1400);
    }
    advanceDeck('right');
  }
  function onGrabDown(e: React.PointerEvent<HTMLDivElement>) {
    dragStart.current = { x: e.clientX, y: e.clientY };
    setDrag({ x: 0, y: 0, active: true });
  }
  function onGrabMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragStart.current || !drag.active) return;
    setDrag({ x: e.clientX - dragStart.current.x, y: (e.clientY - dragStart.current.y) * 0.4, active: true });
  }
  function onGrabUp() {
    if (!dragStart.current) return;
    dragStart.current = null;
    if (drag.x > 110) shortlistCurrent();
    else if (drag.x < -110) passCurrent();
    else setDrag({ x: 0, y: 0, active: false });
  }

  const quizStep = QUIZ_STEPS[step];

  return (
    <section className="findmyhome-top">
      <span className="eyebrow">Find My Home</span>
      <h1>Five taps.<br />Your shortlist.</h1>
      <p className="lede">Answer five quick questions and swipe through the homes that actually fit — scored honestly from the listings already on this site.</p>

      {phase === 'quiz' && (
        <div className="quiz-wrap">
          <div className="quiz-progress" aria-label={`Step ${step + 1} of ${QUIZ_STEPS.length}`}>
            <span>Step {step + 1} of {QUIZ_STEPS.length}</span>
            <div className="quiz-bar"><div style={{ width: `${((step + 1) / QUIZ_STEPS.length) * 100}%` }} /></div>
          </div>
          <div className="quiz-step" key={step}>
            <h2>{quizStep.title}</h2>
            <p className="muted">{quizStep.sub}</p>
            <div className="quiz-options">
              {quizStep.options.map((o) => (
                <button key={o.value} className={'quiz-pill' + (answers[quizStep.key] === o.value ? ' on' : '')} onClick={() => choose(o.value)}>{o.label}</button>
              ))}
            </div>
            <div className="quiz-nav">
              <button className="btn ghost" onClick={backStep} disabled={step === 0}>← Back</button>
              <button className="chip" onClick={skipStep}>Skip this question</button>
              <span className="small muted">You can skip any question.</span>
            </div>
          </div>
        </div>
      )}

      {phase === 'results' && (
        <div>
          {isExact ? (
            <h2 aria-live="polite"><span className="count-up">{shownCount}</span> {shownCount === 1 ? 'home matches' : 'homes match'} you</h2>
          ) : (
            <div>
              <h2>No exact matches — here are the closest{answers.city && answers.city !== 'Anywhere in Chhattisgarh' ? ` in ${answers.city}` : ''}</h2>
              <p className="muted">Nothing scored a strong match for every answer, so these are the closest from the listings on this site — no invented homes, no stretched prices.</p>
            </div>
          )}
          <p className="small muted">Match % is a simple, honest score from your answers: city, sector, purpose, type and budget — budget only where a sourced price exists. Shortlist is saved on this device only.</p>

          {celebrate && (
            <div className="confetti" aria-hidden="true">
              {Array.from({ length: 28 }).map((_, i) => <span key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 7) * 0.07}s`, background: ['#B4552D', '#2B1D16', '#F3E3D3', '#7C8B7A', '#E8A87E'][i % 5] }} />)}
            </div>
          )}

          {!deckDone && current && (
            <div className="deck-wrap">
              <div className="deck-count small muted">{deckIndex + 1} of {deck.length} · Shortlisted: {shortlist.length}</div>
              <div
                className={'deck-card' + (exiting ? ` exiting-${exiting}` : '')}
                style={{ transform: exiting ? undefined : `translate(${drag.x}px, ${drag.y}px) rotate(${drag.x / 18}deg)`, transition: drag.active ? 'none' : 'transform .25s cubic-bezier(.2,.9,.3,1.3)' }}
              >
                <div className="deck-grab" onPointerDown={onGrabDown} onPointerMove={onGrabMove} onPointerUp={onGrabUp} onPointerCancel={onGrabUp} style={{ touchAction: 'pan-y' }}>
                  <img src={imageFor(current.listing)} alt={`${current.listing.name} — representative image`} />
                  <span className="match-badge">{current.pct}% match</span>
                  <div style={{ padding: 16 }}>
                    <h3 style={{ marginBottom: 4 }}>{current.listing.name}</h3>
                    <p className="muted small" style={{ margin: '0 0 6px' }}>{current.listing.locality}, {current.listing.city} · {devName(current.listing.dev)}</p>
                    <p style={{ fontWeight: 800, margin: '0 0 6px' }}>{priceLabel(current.listing)} <span className="muted small" style={{ fontWeight: 400 }}>· indicative</span></p>
                    <p className="small muted" style={{ margin: '0 0 10px' }}>{current.listing.config || current.listing.type}{current.listing.areaText ? ` · ${current.listing.areaText}` : ''}</p>
                    <div>{current.reasons.map((r) => <span key={r} className="reason-chip">{r}</span>)}{current.listing.priceMin == null && current.listing.priceMax == null && <span className="reason-chip">Price on request</span>}</div>
                  </div>
                </div>
                <div className="deck-actions">
                  <button className="btn ghost" onClick={passCurrent} aria-label="Pass this property">✕ Pass</button>
                  <button className="btn" onClick={() => onOpen(current.listing)}>View Property</button>
                  <button className="btn terra" onClick={shortlistCurrent} aria-label="Shortlist this property">♥ Shortlist</button>
                </div>
                <p className="small muted" style={{ textAlign: 'center', margin: '10px 0 0' }}>Drag the photo left to pass, right to shortlist — or use the buttons.</p>
              </div>
              {deck[deckIndex + 1] && <div className="deck-next" aria-hidden="true"><img src={imageFor(deck[deckIndex + 1].listing)} alt="" /></div>}
            </div>
          )}

          {deckDone && (
            <div className="glass" style={{ padding: 18, marginBottom: 18 }}>
              <h3 style={{ marginTop: 0 }}>Deck finished</h3>
              <p className="muted">You went through every match. Your shortlist is below — saved on this device only.</p>
              <button className="btn terra" onClick={startAgain}>Start again</button>{' '}
              <button className="btn ghost" onClick={() => onBrowse('Residential')}>Browse all properties</button>
            </div>
          )}

          {shortlistedListings.length > 0 && (
            <div style={{ marginTop: 22 }}>
              <h2>Your shortlist <span className="small muted" style={{ fontWeight: 400 }}>· on this device</span></h2>
              <div className="grid">{shortlistedListings.map((l) => (
                <ListingCard key={l.id} l={l} favs={favs} setFavs={setFavs} onOpen={onOpen} onShare={onShare} onEnquire={() => onEnquire(l)} onSiteVisit={() => onSiteVisit(l)} isAdmin={isAdmin} onEdit={() => onEdit(l)} onDelete={() => onDelete(l.id)} comparing={comparing.includes(l.id)} onCompare={() => onCompare(l)} />
              ))}</div>
              <p><button className="chip" onClick={() => setShortlist([])}>Clear shortlist</button></p>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 22 }}>
            <button className="btn ghost" onClick={startAgain}>↺ Start again</button>
            <button className="btn ghost" onClick={() => { setStep(0); setPhase('quiz'); }}>Change my answers</button>
            <button className="btn terra" onClick={() => onEnquire(shortlistedListings[0] || deck[0]?.listing || listings[0])}>Get in Touch</button>
            <button className="btn ghost" onClick={() => onSiteVisit(shortlistedListings[0] || deck[0]?.listing || listings[0])}>Site Visit</button>
          </div>
          {passed.length > 0 && <p className="small muted" style={{ marginTop: 10 }}>Passed: {passed.length} — they stay passed for this run only.</p>}
        </div>
      )}
    </section>
  );
}


function LeadSheet({ listing, kind, preset, listings, waNumber, defaultName, defaultPhone, onClose, onSaved }: {
  listing: Listing | null; kind: 'Site Visit' | 'WhatsApp Lead'; preset: Partial<BuyerNeeds>;
  listings: Listing[]; waNumber: string; defaultName: string; defaultPhone: string;
  onClose: () => void; onSaved: (msg: string) => void;
}) {
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(defaultPhone);
  const [sector, setSector] = useState(preset.sector || listing?.sector || 'Residential');
  const [city, setCity] = useState(preset.city || listing?.city || 'Raipur');
  const [budget, setBudget] = useState(preset.budget || '');
  const [area, setArea] = useState(preset.area || listing?.locality || '');
  const [homeType, setHomeType] = useState(preset.homeType || listing?.type || '');
  const [purpose, setPurpose] = useState(preset.purpose || 'Buy');
  const [visitDate, setVisitDate] = useState('');
  const [visitTime, setVisitTime] = useState('');
  const [message, setMessage] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const areas = useMemo(() => [...new Set(listings.map((l) => l.locality))].sort(), [listings]);
  const needs: Partial<BuyerNeeds> = {
    name, phone, sector, city, budget, area, homeType, purpose,
    visit: [visitDate, visitTime].filter(Boolean).join(' '),
    source: kind === 'Site Visit' ? 'Site Visit' : 'WhatsApp', message,
  };
  const visitText = needs.visit || undefined;

  async function saveLead(): Promise<string | false> {
    if (!name.trim()) { setErr('Please add your name.'); return false; }
    if (!/^\d{10}$/.test(phone.replace(/\s/g, ''))) { setErr('Phone must be 10 digits.'); return false; }
    setErr(''); setBusy(true);
    const labelled = needsToMessageLines(needs);
    const fullMessage = message.trim() ? `${labelled}\n\n${message.trim()}` : labelled;
    // Client-generated id: the insert returns no rows under RLS, so the id
    // is needed to auto-fire automation after the save succeeds.
    const leadId = (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `lead-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const trigger = kind === 'Site Visit' ? 'site_visit_booked' : 'lead_created';
    if (supabase) {
      const { error } = await supabase.from('enquiries').insert({
        id: leadId,
        listing_id: listing?.id ?? null,
        listing_name: listing?.name ?? null,
        name: name.trim(), phone: phone.replace(/\s/g, ''),
        email: null, kind, message: fullMessage,
        status: kind === 'Site Visit' ? 'Site Visit Booked' : 'New',
      });
      setBusy(false);
      if (error) { setErr('Could not save: ' + error.message); return false; }
      // Auto-fire automation: fire-and-forget, never blocks the UI and
      // never fails the lead save. The server derives everything from the
      // stored lead; nothing automation-related is shown to the visitor.
      void fetch('/api/whatsapp/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trigger, leadId }),
      }).catch(() => {});
    } else {
      setBusy(false);
    }
    return leadId;
  }

  async function confirmOnWhatsApp() {
    const ok = await saveLead();
    if (!ok) return;
    const origin = window.location.origin;
    const text = listing
      ? buildPropertyCardMessage(listing, { origin, needs, visitText })
      : buildLeadMessage(needs, [], origin);
    window.open(waLink(waNumber, text), '_blank', 'noopener');
    onSaved(kind === 'Site Visit' ? 'Site visit request saved. WhatsApp opened to confirm with Nest Group.' : 'Lead saved. WhatsApp opened to continue with Nest Group.');
    onClose();
  }

  async function saveOnly() {
    const ok = await saveLead();
    if (!ok) return;
    onSaved('Saved. Nest Group will get in touch — no developer details are shared directly.');
    onClose();
  }

  return (
    <div className="sheet" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: 680 }}>
        <h2 style={{ marginTop: 0 }}>{kind === 'Site Visit' ? 'Book a site visit' : 'Tell us what you need'}</h2>
        {listing && <p className="muted small" style={{ marginTop: 0 }}>{listing.name} — {listing.locality}, {listing.city} · {priceLabel(listing)} (indicative)</p>}
        <p className="muted small">Your needs go to Nest Group only, saved as a shared lead. Confirming on WhatsApp opens a pre-filled message — nothing is sent until you tap Send in WhatsApp.</p>
        <label>Your name *</label>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
        <label>Phone (10 digits) *</label>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="numeric" placeholder="98XXXXXXXX" />
        <label>Sector</label>
        <select value={sector} onChange={(e) => setSector(e.target.value)}>{['Residential', 'Commercial', 'Industrial'].map((x) => <option key={x}>{x}</option>)}</select>
        <label>City</label>
        <select value={city} onChange={(e) => setCity(e.target.value)}>{CITIES.map((x) => <option key={x}>{x}</option>)}</select>
        <label>Budget</label>
        <select value={budget} onChange={(e) => setBudget(e.target.value)}>
          <option value="">Select a budget band</option>
          {BUDGET_OPTIONS.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <label>Preferred area / locality</label>
        <input value={area} onChange={(e) => setArea(e.target.value)} list="lead-areas" placeholder="e.g. Kachna" />
        <datalist id="lead-areas">{areas.map((a) => <option key={a} value={a} />)}</datalist>
        <label>Home type</label>
        <select value={homeType} onChange={(e) => setHomeType(e.target.value)}>
          <option value="">Any</option>
          {['Apartment', 'Villa', 'Plot', 'Office', 'Warehouse', 'Shop', 'Penthouse'].map((x) => <option key={x}>{x}</option>)}
        </select>
        <label>Purpose</label>
        <select value={purpose} onChange={(e) => setPurpose(e.target.value)}>{['Buy', 'Lease', 'Rent'].map((x) => <option key={x}>{x}</option>)}</select>
        <label>Preferred site-visit date</label>
        <input type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} />
        <label>Preferred time</label>
        <input type="time" value={visitTime} onChange={(e) => setVisitTime(e.target.value)} />
        <label>Message (optional)</label>
        <textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Anything else Nest Group should know?" />
        {err && <p style={{ color: '#b3261e' }}>{err}</p>}
        <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn terra" disabled={busy} onClick={confirmOnWhatsApp}>Confirm on WhatsApp</button>
          <button className="btn" disabled={busy} onClick={saveOnly}>Save lead only</button>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        </p>
      </div>
    </div>
  );
}

function ListingCard({ l, favs, setFavs, onOpen, onShare, onEnquire, onSiteVisit, isAdmin, onEdit, onDelete, comparing, onCompare }: {
  l: Listing; favs: string[]; setFavs: (f: string[]) => void; onOpen: (l: Listing) => void; onShare: (l: Listing) => void;
  onEnquire: () => void; onSiteVisit?: () => void; isAdmin: boolean; onEdit: () => void; onDelete: () => void;
  comparing: boolean; onCompare: () => void;
}) {
  const fav = favs.includes(l.id);
  return (
    <article className="card">
      <img className="cover" src={imageFor(l)} alt={`${l.name} — representative image`} onClick={() => onOpen(l)} style={{ cursor: 'pointer' }} loading="lazy" />
      <div style={{ padding: 13 }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 18 }} onClick={() => onOpen(l)}>{l.name}</h3>
        <p className="muted small" style={{ margin: '0 0 6px' }}>{l.locality}, {l.city}</p>
        <p style={{ margin: '0 0 6px', fontWeight: 800 }}>{priceLabel(l)} <span className="muted small" style={{ fontWeight: 400 }}>· indicative</span></p>
        <p className="small muted" style={{ margin: '0 0 10px' }}>{l.config || l.type}{l.bhk?.length ? ` · ${l.bhk.join(', ')} BHK` : ''}{l.areaText ? ` · ${l.areaText}` : ''}</p>
        <div className="card-actions">
          <button className="btn view-btn" onClick={() => onOpen(l)}>View Property</button>
          <button className="btn ghost" onClick={() => onShare(l)}>Share</button>
          <button className="btn ghost heart" aria-label="Favourite" onClick={() => setFavs(fav ? favs.filter((x) => x !== l.id) : [...favs, l.id])}>{fav ? '♥' : '♡'}</button>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn terra card-foot-cta" style={{ flex: 1 }} onClick={onEnquire}>Get in Touch</button>
          {onSiteVisit && <button className="btn ghost card-foot-cta" style={{ flex: 1 }} onClick={onSiteVisit}>Site Visit</button>}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <button className="chip" onClick={onCompare}>{comparing ? '✓ In comparison' : '+ Compare'}</button>
          {isAdmin && (<><button className="chip" onClick={onEdit}>Edit</button><button className="chip" onClick={onDelete}>Delete</button></>)}
        </div>
      </div>
    </article>
  );
}

function DetailSheet({ l, similar, shared, onClose, onOpen, onShare, onEnquire, onSiteVisit, isAdmin, onEdit, onDelete, userName, userPhone, userEmail }: {
  l: Listing; similar: { listing: Listing; reasons: string[] }[]; shared: boolean; onClose: () => void; onOpen: (l: Listing) => void; onShare: (l: Listing) => void;
  onEnquire: (kind: string) => void; onSiteVisit: () => void; isAdmin: boolean; onEdit: () => void; onDelete: () => void;
  userName: string; userPhone: string; userEmail: string;
}) {
  const [big, setBig] = useState<string | null>(null);
  const gallery = galleryFor(l);
  const emi = l.priceMin ? Math.round((l.priceMin * 100000 * 0.8 * (8.5 / 1200) * Math.pow(1 + 8.5 / 1200, 240)) / (Math.pow(1 + 8.5 / 1200, 240) - 1)) : null;
  const isPdf = (u: string) => /\.pdf(\?|$)/i.test(u);
  return (
    <div className="sheet" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: 760 }}>
        <button className="chip" onClick={onClose}>← Back</button>
        <span className="eyebrow">Property details</span>
        <h2>{l.name}</h2>
        <p className="muted">{l.locality}, {l.city} · {devName(l.dev)} · {l.sector} · {l.type}</p>
        <p style={{ fontWeight: 800, fontSize: 20 }}>{priceLabel(l)} <span className="muted small">· indicative</span></p>
        {gallery[0] && <img src={gallery[0]} alt={`${l.name} — representative image`} style={{ borderRadius: 16, cursor: 'zoom-in', width: '100%', maxHeight: 340, objectFit: 'cover' }} onClick={() => setBig(gallery[0])} />}
        {big && <div className="sheet" onClick={() => setBig(null)}><div><img src={big} alt="Enlarged property" /><p><button className="btn" onClick={() => setBig(null)}>Close</button> <a className="btn ghost" href={big} target="_blank" rel="noreferrer" download>Download</a></p></div></div>}
        <div className="spec-tiles">
          <div className="glass spec-tile"><div className="spec-k">Configuration</div><div className="spec-v">{l.config || 'On request'}</div></div>
          <div className="glass spec-tile"><div className="spec-k">Area</div><div className="spec-v">{l.areaText || 'On request'}</div></div>
          <div className="glass spec-tile"><div className="spec-k">Status</div><div className="spec-v">{l.status}</div></div>
          <div className="glass spec-tile"><div className="spec-k">Total Project Area</div><div className="spec-v">{l.projectAreaDisplay || (l.projectAreaAcres ? `${l.projectAreaAcres} acres` : 'On request')}</div></div>
          {l.rera && <div className="glass spec-tile"><div className="spec-k">RERA</div><div className="spec-v">{l.rera}</div></div>}
        </div>
        <p>{l.about}</p>
        {l.amenities?.length > 0 && <p className="small"><strong>Amenities:</strong> {l.amenities.join(', ')}</p>}
        {emi && <p className="small"><strong>Indicative EMI (80% loan, 8.5%, 20 yrs):</strong> ₹{emi.toLocaleString('en-IN')}/month — estimate only.</p>}

        <h3>Gallery</h3>
        {gallery.length > 1 ? (
          <div className="detail-gallery">
            {gallery.slice(1).map((src, i) => <img key={i} src={src} alt={`${l.name} photo ${i + 2} — representative image`} onClick={() => setBig(src)} loading="lazy" />)}
          </div>
        ) : <p className="small muted">{gallery.length ? 'Tap the photo above to zoom. Representative images.' : 'Photos on request — Get in Touch.'}</p>}

        <h3>Floor Plan</h3>
        {l.floorPlans?.length ? l.floorPlans.map((f, i) => (
          <div key={i} className="glass plan-card">
            <strong>{f.label || `Floor plan ${i + 1}`}</strong>
            {!isPdf(f.url) && <img src={f.url} alt={f.label || 'Floor plan'} onClick={() => setBig(f.url)} loading="lazy" style={{ marginTop: 8 }} />}
            <p style={{ marginBottom: 0 }}><a href={f.url} target="_blank" rel="noreferrer">View</a> · <a href={f.url} download>Download</a></p>
          </div>
        )) : <p className="small muted">Floor plan on request — Get in Touch.</p>}

        <h3>Master Plan</h3>
        {l.masterPlan ? (
          <div className="glass master-plan" style={{ padding: 12 }}>
            {!isPdf(l.masterPlan.url) && <img src={l.masterPlan.url} alt={l.masterPlan.caption || 'Master plan'} onClick={() => setBig(l.masterPlan.url)} loading="lazy" />}
            <p style={{ marginBottom: 0 }}><strong>{l.masterPlan.caption || 'Master plan'}</strong> · <a href={l.masterPlan.url} target="_blank" rel="noreferrer">View</a> · <a href={l.masterPlan.url} download>Download</a></p>
          </div>
        ) : <p className="small muted">Master plan on request — Get in Touch.</p>}

        <h3>Brochure</h3>
        {l.brochureUrl ? (
          <div className="glass" style={{ padding: 12 }}>
            <strong>{l.brochureTitle || 'Brochure'}</strong>
            <p style={{ marginBottom: 0 }}><a href={l.brochureUrl} target="_blank" rel="noreferrer">View</a> · <a href={l.brochureUrl} download>Download</a></p>
          </div>
        ) : <p className="small muted">Brochure on request — Get in Touch.</p>}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
          <button className="btn terra" onClick={() => onEnquire('Get in Touch')}>Get in Touch</button>
          <button className="btn" onClick={() => onEnquire('Schedule a Visit')}>Schedule a Visit</button>
          <button className="btn terra" onClick={onSiteVisit}>Site Visit</button>
          <button className="btn ghost" onClick={() => onShare(l)}>Share</button>
          {isAdmin && <><button className="chip" onClick={onEdit}>Edit this property</button><button className="chip" onClick={onDelete}>Delete</button></>}
        </div>
        {!shared && <p className="small muted">Signed in as {userName || userEmail || 'guest'}{userPhone ? ` · ${userPhone}` : ''}.</p>}
        <h3>Similar Projects</h3>
        {similar.length === 0 && <p className="muted small">No similar projects found.</p>}
        <div className="grid">{similar.map(({ listing: s, reasons }) => (
          <article key={s.id} className="card" onClick={() => onOpen(s)} style={{ cursor: 'pointer' }}>
            <img className="cover" src={imageFor(s)} alt={s.name} style={{ height: 130 }} />
            <div style={{ padding: 10 }}><strong>{s.name}</strong><p className="small muted">{s.locality}, {s.city} · {priceLabel(s)}</p>{reasons.map((r) => <span key={r} className="reason-chip">{r}</span>)}</div>
          </article>
        ))}</div>
      </div>
    </div>
  );
}

function InsightsView({ listings, onOpen, headerImg }: { listings: Listing[]; onOpen: (l: Listing) => void; headerImg: string }) {
  const [loan, setLoan] = useState(40); const [rate, setRate] = useState(8.5); const [years, setYears] = useState(20);
  const [price, setPrice] = useState(50); const [rent, setRent] = useState(15000); const [costs, setCosts] = useState(20000);
  const [total, setTotal] = useState(50); const [area, setArea] = useState(1200);
  const r = rate / 1200, n = years * 12, princ = loan * 100000;
  const emi = Math.round((princ * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
  const maxV = Math.max(...KACHNA_YOY.map((d) => d.v));
  return (
    <section>
      {headerImg && <div className="sector-cover" style={{ height: 150 }}><img src={headerImg} alt="Chhattisgarh property market — representative image" /><span className="sector-cover-label">Insights</span></div>}
      <span className="eyebrow">Market</span>
      <h1>Insights</h1>
      <p className="muted small">Sources: MagicBricks · ghar.tv · CG RERA. Asking-price trackers differ by method. Past appreciation is not a promise of future returns.</p>
      <h2>Kachna Road — YoY (₹/sq ft)</h2>
      <p className="small muted">Source: MagicBricks listing data, Kachna Road, Raipur.</p>
      {KACHNA_YOY.map((d) => (
        <div key={d.year} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
          <span style={{ width: 110, fontSize: 13 }}>{d.year}</span>
          <div style={{ height: 18, background: 'var(--pine)', borderRadius: 6, width: `${(d.v / maxV) * 70}%` }} />
          <span style={{ fontSize: 13 }}>₹{d.v.toLocaleString('en-IN')}</span>
        </div>
      ))}
      <h2>Micro-Market Ranges (₹/sq ft)</h2>
      <p className="small muted">Source: ghar.tv Chhattisgarh trackers, 2026. Tap a row for listings in that area.</p>
      {MICRO_MARKETS.map((m) => (
        <button key={m.name} className="chip" style={{ display: 'block', marginBottom: 6, textAlign: 'left' }} onClick={() => { onOpen(listings.find((l) => l.locality === m.name) || listings[0]); }}>
          {m.name}: ₹{m.lo.toLocaleString('en-IN')}–₹{m.hi.toLocaleString('en-IN')} · {m.note} · Yield {m.yield}
        </button>
      ))}
      <h2>Calculators — estimates only</h2>
      <div className="grid">
        <div className="glass" style={{ padding: 14 }}>
          <h3>EMI calculator</h3>
          <label>Loan (₹ lakh)</label><input type="number" value={loan} onChange={(e) => setLoan(Number(e.target.value))} />
          <label>Rate (% / year)</label><input type="number" step="0.1" value={rate} onChange={(e) => setRate(Number(e.target.value))} />
          <label>Tenure (years)</label><input type="number" value={years} onChange={(e) => setYears(Number(e.target.value))} />
          <p><strong>EMI: ₹{emi.toLocaleString('en-IN')}/month</strong></p>
        </div>
        <div className="glass" style={{ padding: 14 }}>
          <h3>Yield calculator</h3>
          <label>Price (₹ lakh)</label><input type="number" value={price} onChange={(e) => setPrice(Number(e.target.value))} />
          <label>Rent (₹ / month)</label><input type="number" value={rent} onChange={(e) => setRent(Number(e.target.value))} />
          <label>Yearly costs (₹)</label><input type="number" value={costs} onChange={(e) => setCosts(Number(e.target.value))} />
          <p><strong>Gross yield: {(((rent * 12 - costs) / (price * 100000)) * 100).toFixed(2)}%</strong></p>
        </div>
        <div className="glass" style={{ padding: 14 }}>
          <h3>Price / sq ft</h3>
          <label>Total price (₹ lakh)</label><input type="number" value={total} onChange={(e) => setTotal(Number(e.target.value))} />
          <label>Area (sq ft)</label><input type="number" value={area} onChange={(e) => setArea(Number(e.target.value))} />
          <p><strong>₹{area ? Math.round((total * 100000) / area).toLocaleString('en-IN') : 0} / sq ft</strong></p>
        </div>
      </div>
      <h2>Notes</h2>
      <ul>{INSIGHT_NOTES.map((t, i) => <li key={i} className="small">{t}</li>)}</ul>
    </section>
  );
}


function matchingForLead(lead: ParsedLead, listings: Listing[]) {
  const answers: QuizAnswers = {
    city: lead.city === 'Not specified' ? 'Anywhere in Chhattisgarh' : lead.city,
    sector: lead.sector === 'Not specified' ? null : lead.sector,
    purpose: lead.needs.purpose || null,
    homeType: lead.needs.homeType || 'Any',
    budget: lead.budget === 'Not specified' ? null : budgetLabelToBand(lead.budget),
  };
  return listings
    .map((l) => ({ listing: l, ...scoreListing(l, answers) }))
    .sort((a, b) => b.pct - a.pct || a.listing.name.localeCompare(b.listing.name));
}

function WhatsAppLeadsView({ enquiries, listings, waNumber, onStatus, onOpenListing }: {
  enquiries: Enquiry[]; listings: Listing[]; waNumber: string;
  onStatus: (id: string, status: string) => void; onOpenListing: (l: Listing) => void;
}) {
  const [stage, setStage] = useState('All');
  const [sectorF, setSectorF] = useState('All');
  const [cityF, setCityF] = useState('All');
  const [budgetF, setBudgetF] = useState('All');
  const [search, setSearch] = useState('');
  const [showMatchesFor, setShowMatchesFor] = useState<string | null>(null);
  const [buyerListingId, setBuyerListingId] = useState('');
  const [apiStatus, setApiStatus] = useState<string>('Checking WhatsApp Business API status…');
  useEffect(() => {
    fetch('/api/whatsapp').then((r) => r.json()).then((d) => setApiStatus(d.message || 'WhatsApp Business API status unknown.')).catch(() => setApiStatus('WhatsApp Business API not connected — add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Vercel env vars.'));
  }, []);
  const parsed = useMemo(() => enquiries.map((e) => parseLead(e, listings)), [enquiries, listings]);
  const attention = useMemo(() => needsAttention(parsed), [parsed]);
  const counts = useMemo(() => funnelCounts(parsed), [parsed]);
  const filtered = useMemo(() => parsed.filter((l) => {
    if (stage !== 'All' && l.status !== stage) return false;
    if (sectorF !== 'All' && l.sector !== sectorF) return false;
    if (cityF !== 'All' && l.city !== cityF) return false;
    if (budgetF !== 'All' && l.budget !== budgetF) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      if (![l.name, l.phone, l.listing_name, l.city, l.area, l.source].join(' ').toLowerCase().includes(q)) return false;
    }
    return true;
  }), [parsed, stage, sectorF, cityF, budgetF, search]);
  const tree = useMemo(() => segmentLeads(filtered), [filtered]);
  const budgets = useMemo(() => [...new Set(parsed.map((l) => l.budget))], [parsed]);
  const buyerListing = buyerListingId ? listings.find((l) => l.id === buyerListingId) || null : null;
  const interestedBuyers = useMemo(() => {
    if (!buyerListing) return [];
    return parsed.map((lead) => {
      const answers: QuizAnswers = {
        city: lead.city === 'Not specified' ? 'Anywhere in Chhattisgarh' : lead.city,
        sector: lead.sector === 'Not specified' ? null : lead.sector,
        purpose: lead.needs.purpose || null,
        homeType: lead.needs.homeType || 'Any',
        budget: lead.budget === 'Not specified' ? null : budgetLabelToBand(lead.budget),
      };
      return { lead, ...scoreListing(buyerListing, answers) };
    }).filter((r) => r.pct >= 60).sort((a, b) => b.pct - a.pct);
  }, [buyerListing, parsed]);

  return (
    <div style={{ marginTop: 14 }}>
      <h3 style={{ marginTop: 0 }}>WhatsApp setup</h3>
      <p className="small muted">{apiStatus}</p>
      <p className="small">Simple setup, when you are ready: (1) create a Meta WhatsApp Business account and verify a business number, (2) add <code>WHATSAPP_TOKEN</code> and <code>WHATSAPP_PHONE_NUMBER_ID</code> in Vercel env vars, (3) optional webhook for incoming messages. Until then, everything below works through <code>wa.me</code> links — no token is stored in this site.</p>

      <h3>Needs attention today ({attention.length})</h3>
      {attention.length === 0 ? <p className="small muted">Nothing needs attention right now.</p> : attention.map(({ lead, reason }) => (
        <div key={lead.id} className="glass wa-row">
          <div style={{ flex: 1 }}><strong>{lead.name}</strong> · {lead.phone} · {lead.listing_name || 'General enquiry'}<br /><span className="small muted">{reason}</span></div>
          <button className="btn terra" onClick={() => window.open(waLink(lead.phone, buildFollowUpMessage(lead, listings.find((x) => x.id === lead.listing_id) || null)), '_blank', 'noopener')}>WhatsApp follow-up</button>
        </div>
      ))}

      <h3>Funnel pipeline</h3>
      <div className="funnel-strip">
        <button className={'chip' + (stage === 'All' ? ' on' : '')} onClick={() => setStage('All')}>All · {parsed.length}</button>
        {counts.map((c) => (
          <button key={c.stage} className={'chip' + (stage === c.stage ? ' on' : '')} onClick={() => setStage(c.stage)}>{c.stage} · {c.count}</button>
        ))}
      </div>
      <p className="small muted">Stages use the existing enquiry status field. Older statuses are kept under “Other” — no lead is ever dropped.</p>

      <h3>Leads — Sector → City → Budget → Area</h3>
      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone, property, area…" />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <span className="small muted" style={{ alignSelf: 'center' }}>Sector</span>
        {['All', 'Residential', 'Commercial', 'Industrial'].map((x) => <button key={x} className={'chip' + (sectorF === x ? ' on' : '')} onClick={() => setSectorF(x)}>{x}</button>)}
        <span className="small muted" style={{ alignSelf: 'center' }}>City</span>
        {['All', ...CITIES].map((x) => <button key={x} className={'chip' + (cityF === x ? ' on' : '')} onClick={() => setCityF(x)}>{x}</button>)}
        <span className="small muted" style={{ alignSelf: 'center' }}>Budget</span>
        {['All', ...budgets].map((x) => <button key={x} className={'chip' + (budgetF === x ? ' on' : '')} onClick={() => setBudgetF(x)}>{x}</button>)}
      </div>

      {filtered.length === 0 && <p className="muted" style={{ marginTop: 12 }}>No leads match these filters. Leads without a parseable value appear under “Not specified”.</p>}
      {Object.entries(tree).map(([sector, cities]) => (
        <details key={sector} className="wa-group" open>
          <summary>{sector} · {Object.values(cities).flatMap((bs) => Object.values(bs).flatMap((as) => Object.values(as).flat())).length} leads</summary>
          {Object.entries(cities).map(([cityName, bs]) => (
            <details key={cityName} className="wa-group" open>
              <summary>{cityName} · {Object.values(bs).flatMap((as) => Object.values(as).flat()).length} leads</summary>
              {Object.entries(bs).map(([budget, as]) => (
                <details key={budget} className="wa-group" open>
                  <summary>{budget} · {Object.values(as).flat().length} leads</summary>
                  {Object.entries(as).map(([area, leads]) => (
                    <div key={area}>
                      <p style={{ margin: '10px 0 4px' }}><strong>{area}</strong> <span className="muted small">· {leads.length} lead{leads.length === 1 ? '' : 's'}</span></p>
                      {leads.map((lead) => {
                        const matches = matchingForLead(lead, listings).slice(0, 3);
                        const linked = listings.find((x) => x.id === lead.listing_id);
                        return (
                          <div key={lead.id} className="glass wa-row">
                            <div style={{ flex: 1 }}>
                              <strong>{lead.name}</strong> · {lead.phone} · <span className="tag">{lead.status}</span><br />
                              <span className="small muted">{lead.sector} · {lead.city} · {lead.budget} · {lead.area} · {lead.needs.homeType || 'Any type'} · {lead.needs.purpose || ''} · {lead.kind} · Source: {lead.source}</span><br />
                              <span className="small">{linked ? <>Property: <button className="chip" onClick={() => onOpenListing(linked)}>{linked.name}</button></> : (lead.listing_name || 'General enquiry')}</span>
                              {lead.needs.visit && <><br /><span className="small">Site visit: {lead.needs.visit}</span></>}
                              {lead.message && <><br /><span className="small muted">{lead.message}</span></>}
                              <span className="small muted"><br />{lead.created_at ? new Date(lead.created_at).toLocaleString('en-IN') : ''}</span>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                                {FUNNEL_STAGES.map((st) => (
                                  <button key={st} className={'chip' + (lead.status === st ? ' on' : '')} onClick={() => onStatus(lead.id, st)}>{st}</button>
                                ))}
                              </div>
                              {showMatchesFor === lead.id && (
                                <div style={{ marginTop: 10 }}>
                                  {matches.map(({ listing: m, pct, reasons }) => (
                                    <p key={m.id} className="small" style={{ margin: '4px 0' }}><strong>{m.name}</strong> — {m.locality}, {m.city} · {priceLabel(m)} · {pct}% · {reasons.join(', ') || 'Closest match'}</p>
                                  ))}
                                  <button className="btn terra" onClick={() => {
                                    const msg = buildLeadMessage(lead.needs, matches.map((m) => m.listing), window.location.origin);
                                    window.open(waLink(lead.phone, msg), '_blank', 'noopener');
                                  }}>Send matches on WhatsApp</button>
                                </div>
                              )}
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              <button className="btn terra" onClick={() => {
                                const msg = buildFollowUpMessage(lead, linked || null);
                                window.open(waLink(lead.phone, msg), '_blank', 'noopener');
                              }}>Message on WhatsApp</button>
                              <button className="btn ghost" onClick={() => setShowMatchesFor(showMatchesFor === lead.id ? null : lead.id)}>Show matching properties</button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </details>
              ))}
            </details>
          ))}
        </details>
      ))}

      <h3>Interested buyers — pick a listing</h3>
      <select value={buyerListingId} onChange={(e) => setBuyerListingId(e.target.value)}>
        <option value="">Choose a property…</option>
        {listings.map((l) => <option key={l.id} value={l.id}>{l.name} — {l.locality}, {l.city}</option>)}
      </select>
      {buyerListing && (
        interestedBuyers.length === 0
          ? <p className="small muted" style={{ marginTop: 8 }}>No leads score a strong match for {buyerListing.name} yet.</p>
          : interestedBuyers.map(({ lead, pct, reasons }) => (
            <div key={lead.id} className="glass wa-row">
              <div style={{ flex: 1 }}><strong>{lead.name}</strong> · {lead.phone} · {pct}% match · {reasons.join(', ') || 'Closest match'}<br /><span className="small muted">{lead.sector} · {lead.city} · {lead.budget} · {lead.area} · {lead.status}</span></div>
              <button className="btn terra" onClick={() => window.open(waLink(lead.phone, buildFollowUpMessage(lead, buyerListing)), '_blank', 'noopener')}>Message on WhatsApp</button>
            </div>
          ))
      )}
      <p className="small muted" style={{ marginTop: 12 }}>WhatsApp number used: +{waNumber} (Farhan&apos;s published number; override in Site Dashboard is browser-local only).</p>
    </div>
  );
}

function AutomationView({ enquiries, listings }: { enquiries: Enquiry[]; listings: Listing[] }) {
  const [toggles, setToggles] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(AUTOMATION_TOGGLE_KEY) || '{}'); } catch { return {}; }
  });
  const [trigger, setTrigger] = useState<AutomationTrigger>('lead_created');
  const [leadId, setLeadId] = useState('');
  const [logs, setLogs] = useState<{ id: string; trigger: string; template: string; status: string; sent_at: string }[] | null>(null);
  const [logMsg, setLogMsg] = useState('Loading automation log…');
  const [apiStatus, setApiStatus] = useState<string>('Checking WhatsApp Business API status…');
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  const [dueList, setDueList] = useState('');
  useEffect(() => {
    try { localStorage.setItem(AUTOMATION_TOGGLE_KEY, JSON.stringify(toggles)); } catch {}
  }, [toggles]);
  useEffect(() => {
    fetch('/api/whatsapp').then((r) => r.json()).then((d) => setApiStatus(d.message || '')).catch(() => setApiStatus('WhatsApp Business API status unknown.'));
    if (!supabase) { setLogMsg('Log table check needs Supabase configured.'); return; }
    supabase.from('whatsapp_logs').select('*').order('sent_at', { ascending: false }).limit(50).then(({ data, error }) => {
      if (error) { setLogs(null); setLogMsg('Log table not created yet — run supabase/whatsapp_automation.sql in the Supabase SQL editor, then refresh. Until then, automation sends are preview-only and are not persisted.'); return; }
      setLogs((data as typeof logs) || []);
      setLogMsg('');
    });
  }, []);
  const enabled = (t: AutomationTrigger) => toggles[t] !== false;
  const parsed = useMemo(() => enquiries.map((e) => parseLead(e, listings)), [enquiries, listings]);
  const sampleLead: ParsedLead = parsed[0] || {
    id: 'sample', listing_id: null, listing_name: null, name: 'Sample Buyer', phone: '9876543210', email: null,
    kind: 'WhatsApp Lead', message: 'Sector: Residential\nCity: Raipur\nBudget: ₹25–50L\nArea: Kachna\nHome type: Apartment\nPurpose: Buy\nSite visit: Tomorrow, 11:00 AM\nSource: Sample preview',
    status: 'New', created_at: new Date().toISOString(),
    needs: { sector: 'Residential', city: 'Raipur', budget: '₹25–50L', area: 'Kachna', homeType: 'Apartment', purpose: 'Buy', visit: 'Tomorrow, 11:00 AM', source: 'Sample preview' },
    sector: 'Residential', city: 'Raipur', budget: '₹25–50L', area: 'Kachna', visitDate: null, source: 'Sample preview',
  };
  const selectedLead = parsed.find((l) => l.id === leadId) || sampleLead;
  const selectedListing = selectedLead.listing_id ? listings.find((l) => l.id === selectedLead.listing_id) || null : null;
  const matches = matchingForLead(selectedLead, listings).slice(0, 3).map((m) => m.listing);
  const preview = buildAutomationMessage(trigger, { lead: selectedLead, listing: selectedListing, matches, origin: typeof window !== 'undefined' ? window.location.origin : '' });
  const flow = AUTOMATION_FLOWS.find((f) => f.trigger === trigger);

  async function sendViaAutomation() {
    if (!supabase) { setResult('Supabase is not configured.'); return; }
    setBusy(true); setResult('');
    const { data: session } = await supabase.auth.getSession();
    const token = session?.session?.access_token;
    if (!token) { setResult('Sign in as an admin first — the automation endpoint verifies your session server-side.'); setBusy(false); return; }
    try {
      const res = await fetch('/api/whatsapp/automation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ trigger, leadId: selectedLead.id }),
      });
      const d = await res.json();
      setResult(d.sent ? `Sent. Message id: ${d.messageId || '—'}` : d.queued ? `Queued / preview only. ${d.note || ''}` : `Not sent: ${d.error || 'Unknown error.'}`);
    } catch {
      setResult('Request failed. Check the connection and try again.');
    }
    setBusy(false);
  }

  async function runFollowUpCheck() {
    if (!supabase) { setDueList('Supabase is not configured.'); return; }
    setDueList('Checking due follow-ups…');
    const { data: session } = await supabase.auth.getSession();
    const token = session?.session?.access_token;
    if (!token) { setDueList('Sign in as an admin first.'); return; }
    try {
      const res = await fetch('/api/whatsapp/followups?dry_run=1', { headers: { Authorization: `Bearer ${token}` } });
      const d = await res.json();
      setDueList(d.error ? `Error: ${d.error}` : `Connected: ${d.connected ? 'yes' : 'no'}. Due messages: ${(d.due || []).length}. ${(d.due || []).map((x: { trigger: string; leadName: string }) => `${x.trigger} → ${x.leadName}`).join('; ') || 'None due right now.'}`);
    } catch {
      setDueList('Request failed.');
    }
  }

  return (
    <div style={{ marginTop: 14 }}>
      <h3 style={{ marginTop: 0 }}>WhatsApp automation</h3>
      <p className="small muted">{apiStatus}</p>
      <p className="small">Real automation, not manual links: when the WhatsApp Business API is connected, these flows send themselves. Until then, every flow shows its exact preview and can be sent in one tap through wa.me. Toggles below are saved in this browser only and are labelled as such. Quiet hours 09:00–21:00 IST are enforced server-side — messages outside that window queue for 09:00 IST{isQuietHours() ? ` (it is quiet hours now; next window ${nextSendWindow()}).` : '.'}</p>

      <h3>Flows — on / off (this browser only)</h3>
      {AUTOMATION_FLOWS.map((f) => (
        <label key={f.trigger} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', textTransform: 'none', letterSpacing: 0, fontSize: 14, color: 'var(--ink)', marginTop: 8 }}>
          <input type="checkbox" checked={enabled(f.trigger)} onChange={() => setToggles((t) => ({ ...t, [f.trigger]: !enabled(f.trigger) }))} style={{ width: 'auto', marginTop: 4 }} />
          <span><strong>{f.title}</strong> · <code>{f.templateName}</code><br /><span className="small muted">{f.when}. {f.description}</span></span>
        </label>
      ))}

      <h3>Template preview — live variables</h3>
      <p className="small muted">Preview uses {parsed.length ? 'your first lead' : 'a clearly-labelled sample lead (no real leads yet)'} and its matching properties. Pick any flow and any lead to see the exact message.</p>
      <select value={trigger} onChange={(e) => setTrigger(e.target.value as AutomationTrigger)}>
        {AUTOMATION_FLOWS.map((f) => <option key={f.trigger} value={f.trigger}>{f.title}</option>)}
      </select>
      <select value={selectedLead.id} onChange={(e) => setLeadId(e.target.value)} style={{ marginTop: 8 }}>
        {parsed.length === 0 && <option value="sample">Sample Buyer (preview only)</option>}
        {parsed.map((l) => <option key={l.id} value={l.id}>{l.name} · {l.sector} · {l.city} · {l.status}</option>)}
      </select>
      <div className="glass" style={{ padding: 12, marginTop: 10, whiteSpace: 'pre-wrap' }}>{preview}</div>
      <p className="small muted">Template: <code>{flow?.templateName}</code> · Dedupe key: <code>{dedupeKey(trigger, selectedLead.id)}</code> · Flow {enabled(trigger) ? 'ON' : 'OFF'} in this browser.</p>
      <p>
        <button className="btn terra" disabled={busy || selectedLead.id === 'sample'} onClick={sendViaAutomation}>Test automation (send / preview via API)</button>{' '}
        <button className="btn ghost" disabled={selectedLead.id === 'sample'} onClick={() => window.open(waLink(selectedLead.phone, preview), '_blank', 'noopener')}>Send via wa.me instead</button>
      </p>
      {result && <p className="small">{result}</p>}
      <p><button className="chip" onClick={runFollowUpCheck}>Run follow-up check (dry run — sends nothing)</button></p>
      {dueList && <p className="small">{dueList}</p>}

      <h3>Automation log</h3>
      {logMsg && <p className="small muted">{logMsg}</p>}
      {logs && logs.length === 0 && <p className="small muted">No automation messages logged yet.</p>}
      {logs && logs.map((l) => (
        <p key={l.id} className="small"><strong>{l.trigger}</strong> · {l.template} · {l.status} · {l.sent_at ? new Date(l.sent_at).toLocaleString('en-IN') : ''}</p>
      ))}

      <h3>Setup checklist — connect the real automation</h3>
      <ol className="small">
        <li>Create a Meta WhatsApp Business account and verify a business number.</li>
        <li>In Meta, create and get approved these utility templates: {AUTOMATION_FLOWS.map((f) => f.templateName).join(', ')} — use the wording shown in the previews above (confirmations, reminders and follow-ups only, never marketing wording).</li>
        <li>Add in Vercel env vars: <code>WHATSAPP_TOKEN</code>, <code>WHATSAPP_PHONE_NUMBER_ID</code>, <code>WHATSAPP_VERIFY_TOKEN</code> (a phrase you choose), plus <code>CRON_SECRET</code> and <code>SUPABASE_SERVICE_ROLE_KEY</code> for the daily 09:00 IST follow-up cron. Never put these values in code.</li>
        <li>Set the Meta webhook URL to your site address + <code>/api/whatsapp/webhook</code> and verify it with your chosen verify token.</li>
        <li>Run <code>supabase/whatsapp_automation.sql</code> once in the Supabase SQL editor so the automation log and queue persist.</li>
        <li>Send STOP from a test number and confirm no further automation follows. No Meta account has been connected from this site, and no automated message has been sent.</li>
      </ol>
    </div>
  );
}

function AdminView({ listings, enquiries, profiles, profile, onRefresh, onEdit, onDelete, onAdd, onStory, storyId, onEnquiryDone, imgOverrides, onImgOverride, onResetImages, onSaveHeadline, headline, layoutToggles, onLayoutToggle, waNumber, onWaNumber, onStatus, onOpenListing }: {
  listings: Listing[]; enquiries: Enquiry[]; profiles: Profile[]; profile: Profile | null;
  onRefresh: () => void; onEdit: (l: Listing) => void; onDelete: (id: string) => void; onAdd: () => void;
  onStory: (id: string | null) => void; storyId: string | null; onEnquiryDone: (id: string) => void;
  imgOverrides: Record<string, string>; onImgOverride: (slot: string, url: string) => void; onResetImages: () => void;
  onSaveHeadline: (h: string) => void; headline: string;
  layoutToggles: { showCollections: boolean; showDivisions: boolean; compactCards: boolean }; onLayoutToggle: (k: 'showCollections' | 'showDivisions' | 'compactCards') => void;
  waNumber: string; onWaNumber: (v: string) => void; onStatus: (id: string, status: string) => void; onOpenListing: (l: Listing) => void;
}) {
  const [tab, setTab] = useState<'overview' | 'listings' | 'enquiries' | 'users' | 'story' | 'appearance' | 'whatsapp' | 'automation'>('overview');
  const [waDraft, setWaDraft] = useState(waNumber);
  const [q, setQ] = useState('');
  const [headlineDraft, setHeadlineDraft] = useState(headline);
  const [slotMsg, setSlotMsg] = useState('');
  const SLOTS: { key: string; label: string }[] = [
    { key: 'hero', label: 'Hero banner' }, { key: 'story', label: 'Story / sub-banner' },
    { key: 'col-villas', label: 'Category tile — Luxury Villas' }, { key: 'col-plots', label: 'Category tile — Residential Plots' },
    { key: 'col-penthouses', label: 'Category tile — Sky Penthouses' }, { key: 'col-offices', label: 'Category tile — Modern Offices' },
    { key: 'col-warehouses', label: 'Category tile — Large Warehouses' },
    { key: 'sector-Residential', label: 'Sector cover — Residential' }, { key: 'sector-Commercial', label: 'Sector cover — Commercial' },
    { key: 'sector-Industrial', label: 'Sector cover — Industrial' },
    { key: 'insights', label: 'Insights header' }, { key: 'logo', label: 'Logo' },
  ];
  async function uploadSlot(file: File, slot: string) {
    if (!supabase) { setSlotMsg('Uploads need Supabase configured.'); return; }
    setSlotMsg('Uploading…');
    const path = `site/${slot}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]/g, '_')}`;
    const { error } = await supabase.storage.from('property-media').upload(path, file, { upsert: true });
    if (error) { setSlotMsg('Upload failed: ' + error.message); return; }
    const { data } = supabase.storage.from('property-media').getPublicUrl(path);
    onImgOverride(slot, data.publicUrl);
    setSlotMsg('Image updated.');
  }
  const shown = listings.filter((l) => !q || [l.name, l.locality, l.city].join(' ').toLowerCase().includes(q.toLowerCase()));
  return (
    <section>
      <span className="eyebrow">Admin</span>
      <h1>Admin Dashboard</h1>
      <p className="muted">Signed in as {profile?.role} · {profile?.email}. Changes here save to the shared database and show for every visitor. {profile?.role !== 'superadmin' && 'Only the Superadmin can promote other accounts to admin (ask the Superadmin).'}</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <span className="chip">Listings: {listings.length}</span>
        <span className="chip">Enquiries: {enquiries.length}</span>
        <span className="chip">Active Users: {profiles.length}</span>
        <button className="chip" onClick={onRefresh}>Refresh</button>
        <button className="btn" onClick={onAdd}>+ Add Property</button>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        {(['overview', 'listings', 'enquiries', 'users', 'story', 'appearance', 'whatsapp', 'automation'] as const).map((t) => <button key={t} className={'chip' + (tab === t ? ' on' : '')} onClick={() => setTab(t)}>{t === 'users' ? 'Active Users' : t === 'appearance' ? 'Site Dashboard' : t === 'whatsapp' ? 'WhatsApp Leads' : t === 'automation' ? 'Automation' : t[0].toUpperCase() + t.slice(1)}</button>)}
      </div>
      {tab === 'overview' && (() => {
        const parsed = enquiries.map((e) => parseLead(e, listings));
        const won = parsed.filter((l) => l.status === 'Closed (Won)').length;
        const booked = parsed.filter((l) => l.status === 'Site Visit Booked').length;
        const byCity = countBy(parsed, (l) => l.city);
        const bySector = countBy(parsed, (l) => l.sector);
        const byBudget = countBy(parsed, (l) => l.budget);
        const topDemand = [byCity[0] ? `City: ${byCity[0].label} (${byCity[0].count})` : null, bySector[0] ? `Sector: ${bySector[0].label} (${bySector[0].count})` : null, byBudget[0] ? `Budget: ${byBudget[0].label} (${byBudget[0].count})` : null].filter(Boolean).join(' · ') || 'No leads yet';
        const today = new Date().toDateString();
        const todaysVisits = parsed.filter((l) => l.visitDate && l.visitDate.toDateString() === today);
        const maxCity = Math.max(1, ...byCity.map((x) => x.count));
        const maxSector = Math.max(1, ...bySector.map((x) => x.count));
        return (
          <div style={{ marginTop: 14 }}>
            <p>Use Listings to add, edit or delete properties; Enquiries for the shared inbox; Active Users for every viewer/admin who has signed in (from the shared profiles table); Story to pick the Story of the Week banner property; Site Dashboard to change the banner, category and sector images, headline and layout. WhatsApp Leads holds the funnel, follow-ups and buyer↔property matching — one connected ecosystem, all from the shared database.</p>
            <h3>Ecosystem — live from the shared enquiries table</h3>
            <div className="stat-tiles">
              <div className="glass stat-tile"><div className="stat-big">{parsed.length}</div><div className="spec-label">Total leads</div></div>
              <div className="glass stat-tile"><div className="stat-big">{booked}</div><div className="spec-label">Site visits booked</div></div>
              <div className="glass stat-tile"><div className="stat-big">{parsed.length ? `${Math.round((won / parsed.length) * 100)}%` : '—'}</div><div className="spec-label">Closed-Won conversion ({won} won)</div></div>
              <div className="glass stat-tile"><div className="stat-big" style={{ fontSize: 16 }}>{topDemand}</div><div className="spec-label">Top demand</div></div>
            </div>
            <h3>Funnel</h3>
            <div className="funnel-strip">
              {funnelCounts(parsed).map((c) => (
                <button key={c.stage} className="chip" onClick={() => setTab('whatsapp')}>{c.stage} · {c.count}</button>
              ))}
            </div>
            <h3>Demand by city</h3>
            {byCity.length === 0 ? <p className="small muted">No leads yet.</p> : byCity.map((x) => (
              <div key={x.label} className="demand-row"><span>{x.label}</span><div className="demand-bar"><div style={{ width: `${(x.count / maxCity) * 100}%` }} /></div><span>{x.count}</span></div>
            ))}
            <h3>Demand by sector</h3>
            {bySector.length === 0 ? <p className="small muted">No leads yet.</p> : bySector.map((x) => (
              <div key={x.label} className="demand-row"><span>{x.label}</span><div className="demand-bar"><div style={{ width: `${(x.count / maxSector) * 100}%` }} /></div><span>{x.count}</span></div>
            ))}
            <h3>Today&apos;s site visits ({todaysVisits.length})</h3>
            {todaysVisits.length === 0 ? <p className="small muted">No site visits dated today in lead messages.</p> : todaysVisits.map((l) => (
              <p key={l.id} className="small"><strong>{l.name}</strong> · {l.phone} · {l.listing_name || `${l.sector} in ${l.city}`} · {l.needs.visit}</p>
            ))}
            <p><button className="btn" onClick={() => setTab('whatsapp')}>Open WhatsApp Leads &amp; funnel</button></p>
          </div>
        );
      })()}
      {tab === 'appearance' && (
        <div style={{ marginTop: 14 }}>
          <p className="small muted">Site appearance. The headline saves to the shared database for everyone. Images are previewed here, uploaded to shared storage (property-media) or set by URL, and applied on this device — use Reset to return to the designed defaults. No new database fields are used.</p>
          <h3>WhatsApp sales number</h3>
          <p className="small muted">Used for every wa.me link on the site. Default: +{SALES_WHATSAPP_NUMBER} (Farhan&apos;s published number). An override here is saved in this browser only and never leaves this device.</p>
          <label>WhatsApp number (digits, e.g. 917987874880)</label>
          <input value={waDraft} onChange={(e) => setWaDraft(e.target.value)} inputMode="numeric" />
          <p><button className="btn" onClick={() => onWaNumber(waDraft)}>Save WhatsApp number</button> <button className="chip" onClick={() => { setWaDraft(SALES_WHATSAPP_NUMBER); onWaNumber(''); }}>Reset to default</button></p>
          <label>Hero headline (shared)</label>
          <input value={headlineDraft} onChange={(e) => setHeadlineDraft(e.target.value)} />
          <p><button className="btn" onClick={() => onSaveHeadline(headlineDraft)}>Save headline</button></p>
          <h3>Layout</h3>
          {([['showCollections', 'Show Collections row'], ['showDivisions', 'Show Divisions section'], ['compactCards', 'Compact cards']] as const).map(([k, label]) => (
            <label key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', textTransform: 'none', letterSpacing: 0, fontSize: 14, color: 'var(--ink)' }}>
              <input type="checkbox" checked={layoutToggles[k]} onChange={() => onLayoutToggle(k)} style={{ width: 'auto' }} />{label}
            </label>
          ))}
          <h3>Images</h3>
          {slotMsg && <p className="small">{slotMsg}</p>}
          <p><button className="chip" onClick={() => { onResetImages(); setSlotMsg('Reset to designed defaults.'); }}>Reset all images</button></p>
          {SLOTS.map((slot) => (
            <div key={slot.key} className="glass" style={{ padding: 12, marginTop: 8 }}>
              <strong>{slot.label}</strong>
              {imgOverrides[slot.key] && <img src={imgOverrides[slot.key]} alt="" style={{ width: '100%', height: 90, objectFit: 'cover', borderRadius: 10, marginTop: 8 }} />}
              <label>Image URL</label>
              <input defaultValue={imgOverrides[slot.key] || ''} placeholder="https://… (leave blank to reset)" onBlur={(e) => onImgOverride(slot.key, e.target.value.trim())} />
              <label>Or upload</label>
              <input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadSlot(f, slot.key); }} />
              <p><button className="chip" onClick={() => onImgOverride(slot.key, '')}>Reset this image</button></p>
            </div>
          ))}
        </div>
      )}
      {tab === 'listings' && (
        <div style={{ marginTop: 14 }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search listings…" />
          {shown.map((l) => (
            <div key={l.id} className="glass" style={{ padding: 10, marginTop: 8, display: 'flex', gap: 10, alignItems: 'center' }}>
              <img src={imageFor(l)} alt="" width={64} height={44} style={{ objectFit: 'cover', borderRadius: 8 }} />
              <div style={{ flex: 1 }}><strong>{l.name}</strong><br /><span className="small muted">{l.locality}, {l.city} · {priceLabel(l)}</span></div>
              <button className="chip" onClick={() => onEdit(l)}>Edit</button>
              <button className="chip" onClick={() => onDelete(l.id)}>Delete</button>
              <button className="chip" onClick={() => window.open(waLink(waNumber, buildPropertyCardMessage(l, { origin: window.location.origin })), '_blank', 'noopener')}>Send on WhatsApp</button>
            </div>
          ))}
        </div>
      )}
      {tab === 'whatsapp' && (
        <WhatsAppLeadsView enquiries={enquiries} listings={listings} waNumber={waNumber} onStatus={onStatus} onOpenListing={onOpenListing} />
      )}
      {tab === 'automation' && (
        <AutomationView enquiries={enquiries} listings={listings} />
      )}
      {tab === 'enquiries' && (
        <div style={{ marginTop: 14 }}>
          {enquiries.length === 0 && <p className="muted">No enquiries yet. Enquiries sent from any device appear here.</p>}
          {enquiries.map((e) => (
            <div key={e.id} className="glass" style={{ padding: 12, marginTop: 8 }}>
              <strong>{e.name}</strong> · {e.phone}{e.email ? ` · ${e.email}` : ''} · {e.kind} · {e.listing_name || 'General'} · <span className="tag">{e.status}</span>
              {e.message && <p className="small">{e.message}</p>}
              <p className="small muted">{e.created_at ? new Date(e.created_at).toLocaleString('en-IN') : ''}</p>
              {e.status !== 'Done' && <button className="chip" onClick={() => onEnquiryDone(e.id)}>Mark as Done</button>}
            </div>
          ))}
        </div>
      )}
      {tab === 'users' && (
        <div style={{ marginTop: 14 }}>
          <p className="small muted">Every account that has signed in, from the shared profiles table — not just this browser.</p>
          {profiles.length === 0 && <p className="muted">No signed-in users recorded yet.</p>}
          {profiles.map((p) => (
            <div key={p.id} className="glass" style={{ padding: 10, marginTop: 8 }}>
              <strong>{p.full_name || p.email || 'User'}</strong> · {p.email || ''} · {p.phone || 'No phone'} · <span className="tag">{p.role}</span>
              <p className="small muted">Signed up {p.created_at ? new Date(p.created_at).toLocaleString('en-IN') : ''} · Last active {p.last_active ? new Date(p.last_active).toLocaleString('en-IN') : '—'}</p>
            </div>
          ))}
        </div>
      )}
      {tab === 'story' && (
        <div style={{ marginTop: 14 }}>
          <p>Pick the one property shown in the Story of the Week banner on Home, for everyone.</p>
          <button className="chip" onClick={() => onStory(null)}>Clear (use featured listing)</button>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a property…" style={{ marginTop: 8 }} />
          {shown.slice(0, 40).map((l) => (
            <label key={l.id} style={{ display: 'flex', gap: 8, alignItems: 'center', textTransform: 'none', letterSpacing: 0, fontSize: 14, color: 'var(--ink)' }}>
              <input type="radio" name="story" checked={storyId === l.id} onChange={() => onStory(l.id)} style={{ width: 'auto' }} />
              {l.name} — {l.locality}, {l.city}
            </label>
          ))}
        </div>
      )}
    </section>
  );
}

function ListingEditor({ initial, onClose, onSave }: { initial: Listing | null; onClose: () => void; onSave: (l: Listing) => void }) {
  const [form, setForm] = useState<Listing>(initial || {
    id: escId(), name: '', dev: 'avinash', sector: 'Residential', type: 'Apartment', purpose: ['Buy'],
    locality: '', city: 'Raipur', config: '', bhk: [], areaText: '', areaMax: null, priceMin: null, priceMax: null,
    onwards: false, status: 'Under Construction', rera: null, amenities: [], featured: false, about: '',
    projectAreaAcres: null, projectAreaDisplay: null, imgKey: '', images: [], floorPlans: [], masterPlan: null,
    brochureUrl: null, brochureTitle: null,
  });
  const [uploadMsg, setUploadMsg] = useState('');
  const set = (patch: Partial<Listing>) => setForm((f) => ({ ...f, ...patch }));
  const num = (v: string) => (v === '' ? null : Number(v));

  async function uploadFiles(files: FileList | null, kind: 'gallery' | 'floor' | 'master' | 'brochure') {
    if (!files || !files.length) return;
    if (!supabase) { setUploadMsg('Uploads need Supabase configured.'); return; }
    setUploadMsg('Uploading…');
    const urls: string[] = [];
    for (const file of Array.from(files)) {
      const path = `${kind}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]/g, '_')}`;
      const { error } = await supabase.storage.from('property-media').upload(path, file, { upsert: true });
      if (error) { setUploadMsg('Upload failed: ' + error.message); return; }
      const { data } = supabase.storage.from('property-media').getPublicUrl(path);
      urls.push(data.publicUrl);
    }
    if (kind === 'gallery') set({ images: [...(form.images || []), ...urls] });
    if (kind === 'floor') set({ floorPlans: [...(form.floorPlans || []), ...urls.map((u, i) => ({ url: u, label: `Floor plan ${form.floorPlans.length + i + 1}` }))] });
    if (kind === 'master') set({ masterPlan: { url: urls[0], caption: 'Master plan' } });
    if (kind === 'brochure') set({ brochureUrl: urls[0], brochureTitle: files[0].name });
    setUploadMsg('Uploaded to shared storage.');
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.locality.trim()) { setUploadMsg('Name and Area / Locality are required.'); return; }
    onSave(form);
  }

  return (
    <div className="sheet" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720 }}>
        <h2 style={{ marginTop: 0 }}>{initial ? 'Edit property' : 'Add property'}</h2>
        <form onSubmit={submit}>
          <label>Area / Locality *</label>
          <input required value={form.locality} onChange={(e) => set({ locality: e.target.value })} list="areas" placeholder="e.g. Kachna" />
          <datalist id="areas">{CITIES.map((c) => <option key={c} value={c} />)}</datalist>
          <label>Property name *</label>
          <input required value={form.name} onChange={(e) => set({ name: e.target.value })} />
          <label>City</label>
          <select value={form.city} onChange={(e) => set({ city: e.target.value })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select>
          <label>Sector</label>
          <select value={form.sector} onChange={(e) => set({ sector: e.target.value })}><option>Residential</option><option>Commercial</option><option>Industrial</option></select>
          <label>Developer (name only — no contact details)</label>
          <select value={form.dev} onChange={(e) => set({ dev: e.target.value })}>{Object.entries({ avinash: 'Avinash Group', raheja: 'Raheja Group', nest: 'Nest Group', wallfort: 'Wallfort Properties', singhania: 'Singhania Buildcon Group', godrej: 'Godrej Properties', rcp: 'RCP Infratech', rishabh: 'Rishabh Builders', lalganga: 'Lalganga Group', gt: 'GT Group', vgr: 'VGR Real Estate', pioneer: 'Pioneer Homes', sumeet: 'Sumeet Infracon', cgpartner: 'Partner Developer — via Nest Group' }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <label>Type</label><input value={form.type} onChange={(e) => set({ type: e.target.value })} />
          <label>Configuration (e.g. 2 & 3 BHK)</label><input value={form.config} onChange={(e) => set({ config: e.target.value })} />
          <label>Area size (sq ft text, e.g. 1200 sq ft)</label><input value={form.areaText} onChange={(e) => set({ areaText: e.target.value })} />
          <label>Total Project Area (acres)</label><input type="number" step="0.01" value={form.projectAreaAcres ?? ''} onChange={(e) => set({ projectAreaAcres: num(e.target.value) })} />
          <label>Price min (₹ lakh — leave blank for Price on request)</label><input type="number" step="0.01" value={form.priceMin ?? ''} onChange={(e) => set({ priceMin: num(e.target.value) })} />
          <label>Price max (₹ lakh)</label><input type="number" step="0.01" value={form.priceMax ?? ''} onChange={(e) => set({ priceMax: num(e.target.value) })} />
          <label>Status</label><input value={form.status} onChange={(e) => set({ status: e.target.value })} />
          <label>RERA (only if sourced)</label><input value={form.rera || ''} onChange={(e) => set({ rera: e.target.value || null })} />
          <label>About</label><textarea rows={3} value={form.about} onChange={(e) => set({ about: e.target.value })} />
          <label>Gallery photos (upload to shared storage, or paste URLs below, one per line)</label>
          <input type="file" accept="image/*" multiple onChange={(e) => uploadFiles(e.target.files, 'gallery')} />
          <textarea rows={2} value={(form.images || []).join('\n')} onChange={(e) => set({ images: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })} placeholder="https://… (one per line)" />
          <label>Floor plan(s)</label>
          <input type="file" accept="image/*,.pdf" multiple onChange={(e) => uploadFiles(e.target.files, 'floor')} />
          <label>Master plan</label>
          <input type="file" accept="image/*,.pdf" onChange={(e) => uploadFiles(e.target.files, 'master')} />
          <label>Brochure (PDF / image)</label>
          <input type="file" accept=".pdf,image/*" onChange={(e) => uploadFiles(e.target.files, 'brochure')} />
          {uploadMsg && <p className="small">{uploadMsg}</p>}
          <p><button className="btn" type="submit">Save — visible to everyone</button> <button type="button" className="btn ghost" onClick={onClose}>Cancel</button></p>
        </form>
      </div>
    </div>
  );
}
