'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, supabaseConfigured, OWNER_EMAIL } from '../lib/supabase';
import { SEED_LISTINGS, galleryFor, imageFor, rowToListing, listingToRow } from '../lib/seed';
import { CITIES, devName, priceLabel, type Enquiry, type Listing, type Profile, type SiteSettings } from '../lib/types';
import { KACHNA_YOY, MICRO_MARKETS, INSIGHT_NOTES } from '../lib/insights';

type View = 'home' | 'Residential' | 'Commercial' | 'Industrial' | 'insights' | 'map' | 'favourites' | 'admin';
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
  const [detail, setDetail] = useState<Listing | null>(null);
  const [sharedMode, setSharedMode] = useState(false);
  const [favs, setFavs] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('nestapp_favs') || '[]'); } catch { return []; } });
  const [storyId, setStoryId] = useState<string | null>(null);
  const [settings, setSettings] = useState<SiteSettings | null>(null);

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
  const [editing, setEditing] = useState<Listing | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => { document.documentElement.classList.toggle('dark', dark); try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch {} }, [dark]);
  useEffect(() => { try { setDark(localStorage.getItem(THEME_KEY) === 'dark'); } catch {} }, []);
  useEffect(() => { try { localStorage.setItem(CITY_KEY, city); } catch {} }, [city]);
  useEffect(() => { try { localStorage.setItem('nestapp_favs', JSON.stringify(favs)); } catch {} }, [favs]);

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

  const story = storyId ? listings.find((l) => l.id === storyId) || null : (listings.find((l) => l.featured) || listings[0] || null);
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
    const payload = {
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

  const similar = (l: Listing) => {
    const same = listings.filter((x) => x.id !== l.id && x.sector === l.sector);
    const scored = same.map((x) => {
      let s = 0;
      if (x.locality === l.locality) s += 3; else if (x.city === l.city) s += 1;
      if (l.priceMin && x.priceMin && Math.abs(x.priceMin - l.priceMin) / l.priceMin <= 0.25) s += 2;
      return { x, s };
    }).sort((a, b) => b.s - a.s).slice(0, 3).map((r) => r.x);
    return scored;
  };

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: '12px 14px 90px' }}>
      <header className="glass" style={{ position: 'sticky', top: 10, zIndex: 40, display: 'flex', gap: 10, alignItems: 'center', padding: '10px 14px', marginBottom: 14 }}>
        <button onClick={() => { setView('home'); setSharedMode(false); }} style={{ background: 'none', border: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800 }}>
          <span style={{ width: 30, height: 30, borderRadius: 10, background: 'var(--pine)', color: '#F7F3EA', display: 'grid', placeItems: 'center', fontFamily: 'Fraunces,serif' }}>n</span>
          NEST GROUP
        </button>
        <span style={{ flex: 1 }} />
        <button className="chip" onClick={() => setDark(!dark)}>{dark ? 'Light' : 'Dark'} mode</button>
        {profile ? (
          <button className="chip" onClick={() => { if (confirm('Sign out?')) signOut(); }}>Hello, {profile.full_name || profile.email} · Sign out</button>
        ) : (
          <button className="chip" onClick={() => { setAuthMode('signin'); setAuthErr(''); setAuthMsg(''); setAuthOpen(true); }}>Sign in</button>
        )}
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

      <nav style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        {(['home', 'Residential', 'Commercial', 'Industrial', 'insights', 'map', 'favourites'] as View[]).map((v) => (
          <button key={v} className={'chip' + (view === v ? ' on' : '')} onClick={() => setView(v)}>{v === 'home' ? 'Home' : v}</button>
        ))}
        {isAdmin && <button className={'chip' + (view === 'admin' ? ' on' : '')} onClick={() => { setView('admin'); loadAdminData(); }}>Admin</button>}
      </nav>

      {view === 'home' && (
        <section>
          <div className="glass" style={{ padding: '26px 22px', backgroundImage: story ? `linear-gradient(rgba(16,24,18,.45),rgba(16,24,18,.45)),url(${imageFor(story)})` : undefined, backgroundSize: 'cover', backgroundPosition: 'center', color: '#F7F3EA' }}>
            <h1 className="serif" style={{ fontSize: 34, margin: '0 0 6px', fontWeight: 500, letterSpacing: '.02em' }}>{settings?.hero_headline || 'Find Properties in Chhattisgarh'}</h1>
            <p style={{ margin: '0 0 16px', opacity: .9 }}>Residential · Commercial · Industrial — one stop for buying, selling, leasing and renting.</p>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search locality, project or developer…" aria-label="Search properties" style={{ background: 'rgba(255,253,247,.94)' }} />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12, alignItems: 'center' }}>
            <span className="small muted" style={{ fontWeight: 700 }}>City</span>
            {[...CITIES, 'All Chhattisgarh'].map((c) => (
              <button key={c} className={'chip' + (city === c ? ' on' : '')} onClick={() => setCity(c)}>{c}{c !== 'All Chhattisgarh' ? ` (${listings.filter((l) => l.city === c).length})` : ''}</button>
            ))}
          </div>

          {story && (
            <section style={{ marginTop: 22 }}>
              <h2 className="serif">Story of the Week</h2>
              <article className="card" onClick={() => setDetail(story)} style={{ cursor: 'pointer' }}>
                <img className="cover" src={imageFor(story)} alt={`${story.name} — representative image`} style={{ height: 200 }} />
                <div style={{ padding: 14 }}>
                  <span className="tag">Featured</span>
                  <h3 style={{ margin: '8px 0 4px' }}>{story.name}</h3>
                  <p className="muted small">{story.locality}, {story.city} · {priceLabel(story)} · indicative</p>
                </div>
              </article>
            </section>
          )}

          <section style={{ marginTop: 22 }}>
            <h2 className="serif">Collections</h2>
            <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 6 }}>
              {['Luxury Villas', 'Residential Plots', 'Sky Penthouses', 'Modern Offices', 'Large Warehouses'].map((c) => (
                <button key={c} className="chip" onClick={() => { setQ(c.includes('Villas') ? 'villa' : c.includes('Plots') ? 'plot' : c.includes('Office') ? 'office' : c.includes('Warehouse') ? 'warehouse' : 'penthouse'); }}>{c}</button>
              ))}
            </div>
          </section>

          {(['Residential', 'Commercial', 'Industrial'] as const).map((sector) => {
            const preview = listings.filter((l) => l.sector === sector && (city === 'All Chhattisgarh' || l.city === city)).slice(0, 4);
            return (
              <section key={sector} style={{ marginTop: 22 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <h2 className="serif">{sector}</h2>
                  <button className="chip" onClick={() => setView(sector)}>See all ({listings.filter((l) => l.sector === sector).length})</button>
                </div>
                <div className="grid">{preview.map((l) => <ListingCard key={l.id} l={l} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing} onEnquire={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })} isAdmin={isAdmin && !sharedMode} onEdit={() => { setEditing(l); setEditorOpen(true); }} onDelete={() => deleteListing(l.id)} />)}</div>
                {preview.length === 0 && <p className="muted">No {sector.toLowerCase()} listings in {city} yet — try All Chhattisgarh.</p>}
              </section>
            );
          })}

          <section style={{ marginTop: 24 }} className="glass">
            <div style={{ padding: 16 }}>
              <h2 className="serif" style={{ marginTop: 0 }}>Divisions</h2>
              <p><strong>Nest Realty</strong> — Residential · Commercial · Industrial &nbsp;·&nbsp; <strong>Nest Constructions</strong> — Turnkey homes · Fit-outs · Interiors &nbsp;·&nbsp; <strong>Vision Nest</strong> — Launch marketing · Sales · CRM</p>
              <button className="btn terra" onClick={() => setEnquiry({ open: true, listing: null, kind: 'Get in Touch' })}>Get in Touch</button>
            </div>
          </section>
        </section>
      )}

      {(view === 'Residential' || view === 'Commercial' || view === 'Industrial') && (
        <section>
          <h1 className="serif">{view} in {city}</h1>
          <p className="muted">{filtered.length} listings · Prices indicative · Representative images unless stated otherwise.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {['All', 'Residential', 'Commercial', 'Industrial'].map((s) => <button key={s} className={'chip' + (sectorFilter === s ? ' on' : '')} onClick={() => setSectorFilter(s)}>{s}</button>)}
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" style={{ maxWidth: 260 }} />
          </div>
          <div className="grid">{filtered.map((l) => <ListingCard key={l.id} l={l} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing} onEnquire={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })} isAdmin={isAdmin && !sharedMode} onEdit={() => { setEditing(l); setEditorOpen(true); }} onDelete={() => deleteListing(l.id)} />)}</div>
          {filtered.length === 0 && <p className="muted">No listings match. Try another city or clear the search.</p>}
          {isAdmin && <p><button className="btn" onClick={() => { setEditing(null); setEditorOpen(true); }}>+ Add Property</button></p>}
        </section>
      )}

      {view === 'favourites' && (
        <section>
          <h1 className="serif">Favourites</h1>
          {favs.length === 0 ? <p className="muted">No favourites yet. Tap the heart on a property to save it on this device.</p> : (
            <div className="grid">{listings.filter((l) => favs.includes(l.id)).map((l) => <ListingCard key={l.id} l={l} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing} onEnquire={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })} isAdmin={false} onEdit={() => {}} onDelete={() => {}} />)}</div>
          )}
        </section>
      )}

      {view === 'map' && (
        <section>
          <h1 className="serif">Map — Chhattisgarh</h1>
          <p className="muted">List-first map. Pick a city, then an area.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {[...CITIES, 'All Chhattisgarh'].map((c) => <button key={c} className={'chip' + (city === c ? ' on' : '')} onClick={() => setCity(c)}>{c} ({c === 'All Chhattisgarh' ? listings.length : listings.filter((l) => l.city === c).length})</button>)}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            {areas.map((a) => <button key={a} className="chip" onClick={() => setQ(a)}>{a}</button>)}
          </div>
          <div className="grid" style={{ marginTop: 14 }}>{filtered.map((l) => <ListingCard key={l.id} l={l} favs={favs} setFavs={setFavs} onOpen={setDetail} onShare={shareListing} onEnquire={() => setEnquiry({ open: true, listing: l, kind: 'Get in Touch' })} isAdmin={false} onEdit={() => {}} onDelete={() => {}} />)}</div>
        </section>
      )}

      {view === 'insights' && <InsightsView onOpen={(l) => setDetail(l)} listings={listings} />}

      {view === 'admin' && isAdmin && (
        <AdminView
          listings={listings} enquiries={enquiries} profiles={allProfiles} profile={profile}
          onRefresh={() => { loadShared(); loadAdminData(); }}
          onEdit={(l) => { setEditing(l); setEditorOpen(true); }}
          onDelete={deleteListing}
          onAdd={() => { setEditing(null); setEditorOpen(true); }}
          onStory={setStory} storyId={storyId}
          onEnquiryDone={async (id) => { if (supabase) { await supabase.from('enquiries').update({ status: 'Done' }).eq('id', id); loadAdminData(); } }}
        />
      )}
      {view === 'admin' && !isAdmin && (
        <section><h1 className="serif">Admin</h1><p>Admin is only visible after signing in with an admin account. <button className="btn" onClick={() => setAuthOpen(true)}>Sign in</button></p></section>
      )}

      {detail && (
        <DetailSheet
          l={detail} similar={similar(detail)} shared={sharedMode}
          onClose={() => { setDetail(null); setSharedMode(false); history.replaceState(null, '', window.location.pathname); }}
          onOpen={setDetail} onShare={shareListing}
          onEnquire={(kind) => setEnquiry({ open: true, listing: detail, kind })}
          isAdmin={isAdmin && !sharedMode}
          onEdit={() => { setEditing(detail); setEditorOpen(true); }}
          onDelete={() => { const id = detail.id; setDetail(null); deleteListing(id); }}
          userName={profile?.full_name || ''} userPhone={profile?.phone || ''} userEmail={userEmail || ''}
        />
      )}

      {authOpen && (
        <div className="sheet" onClick={() => setAuthOpen(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <h2 className="serif" style={{ marginTop: 0 }}>{authMode === 'signin' ? 'Sign in' : authMode === 'signup' ? 'Create account' : 'Forgot password'}</h2>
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
            <h2 className="serif" style={{ marginTop: 0 }}>{enquiry.kind}{enquiry.listing ? ` — ${enquiry.listing.name}` : ''}</h2>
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

      {editorOpen && isAdmin && (
        <ListingEditor
          initial={editing}
          onClose={() => { setEditorOpen(false); setEditing(null); }}
          onSave={saveListing}
        />
      )}

      <footer className="glass" style={{ marginTop: 28, padding: 16, textAlign: 'center' }}>
        <p className="serif" style={{ margin: '0 0 6px' }}>Nest Group — Chhattisgarh</p>
        <p className="small muted" style={{ margin: '0 0 10px' }}>Prices are indicative. Verify RERA and registered prices. Representative images unless stated otherwise.</p>
        <button className="btn terra" onClick={() => setEnquiry({ open: true, listing: null, kind: 'Get in Touch' })}>Get in Touch</button>{' '}
        <button className="chip" onClick={() => { setAuthMode('signin'); setAuthOpen(true); }}>Admin sign-in</button>
        <p className="small muted">{fromDb ? 'Shared data: live from Supabase.' : 'Shared data: built-in listings (Supabase not connected or empty).'}</p>
      </footer>
    </div>
  );
}
function ListingCard({ l, favs, setFavs, onOpen, onShare, onEnquire, isAdmin, onEdit, onDelete }: {
  l: Listing; favs: string[]; setFavs: (f: string[]) => void; onOpen: (l: Listing) => void; onShare: (l: Listing) => void;
  onEnquire: () => void; isAdmin: boolean; onEdit: () => void; onDelete: () => void;
}) {
  const fav = favs.includes(l.id);
  return (
    <article className="card">
      <img className="cover" src={imageFor(l)} alt={`${l.name} — representative image`} onClick={() => onOpen(l)} style={{ cursor: 'pointer' }} loading="lazy" />
      <div style={{ padding: 13 }}>
        <h3 style={{ margin: '0 0 4px', fontSize: 18 }} onClick={() => onOpen(l)}>{l.name}</h3>
        <p className="muted small" style={{ margin: '0 0 6px' }}>{l.locality}, {l.city} · {devName(l.dev)}</p>
        <p style={{ margin: '0 0 6px', fontWeight: 800 }}>{priceLabel(l)} <span className="muted small" style={{ fontWeight: 400 }}>· indicative</span></p>
        <p className="small muted" style={{ margin: '0 0 10px' }}>{l.config || l.type}{l.bhk?.length ? ` · ${l.bhk.join(', ')} BHK` : ''}{l.areaText ? ` · ${l.areaText}` : ''}</p>
        {l.rera && <p className="small muted" style={{ margin: '0 0 10px' }}>RERA: {l.rera}</p>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" style={{ flex: 1 }} onClick={() => onOpen(l)}>View Property</button>
          <button className="btn ghost" onClick={() => onShare(l)}>Share</button>
          <button className="btn ghost" aria-label="Favourite" onClick={() => setFavs(fav ? favs.filter((x) => x !== l.id) : [...favs, l.id])}>{fav ? '♥' : '♡'}</button>
        </div>
        <p style={{ marginTop: 10 }}><button className="btn terra" style={{ width: '100%' }} onClick={onEnquire}>Get in Touch</button></p>
        {isAdmin && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="chip" onClick={onEdit}>Edit</button>
            <button className="chip" onClick={onDelete}>Delete</button>
          </div>
        )}
      </div>
    </article>
  );
}

function DetailSheet({ l, similar, shared, onClose, onOpen, onShare, onEnquire, isAdmin, onEdit, onDelete, userName, userPhone, userEmail }: {
  l: Listing; similar: Listing[]; shared: boolean; onClose: () => void; onOpen: (l: Listing) => void; onShare: (l: Listing) => void;
  onEnquire: (kind: string) => void; isAdmin: boolean; onEdit: () => void; onDelete: () => void;
  userName: string; userPhone: string; userEmail: string;
}) {
  const [big, setBig] = useState<string | null>(null);
  const gallery = galleryFor(l);
  const emi = l.priceMin ? Math.round((l.priceMin * 100000 * 0.8 * (8.5 / 1200) * Math.pow(1 + 8.5 / 1200, 240)) / (Math.pow(1 + 8.5 / 1200, 240) - 1)) : null;
  return (
    <div className="sheet" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: 760 }}>
        <button className="chip" onClick={onClose}>← Back</button>
        <h2 className="serif">{l.name}</h2>
        <p className="muted">{l.locality}, {l.city} · {devName(l.dev)} · {l.sector} · {l.type}</p>
        <p style={{ fontWeight: 800, fontSize: 20 }}>{priceLabel(l)} <span className="muted small">· indicative</span></p>
        {gallery.map((src, i) => (
          <img key={i} src={src} alt={`${l.name} photo ${i + 1} — representative image`} style={{ borderRadius: 14, marginBottom: 8, cursor: 'zoom-in' }} onClick={() => setBig(src)} />
        ))}
        {big && <div className="sheet" onClick={() => setBig(null)}><div><img src={big} alt="Enlarged property" /><p><button className="btn" onClick={() => setBig(null)}>Close</button></p></div></div>}
        <p>{l.about}</p>
        <p className="small"><strong>Configuration:</strong> {l.config || 'On request'} · <strong>Area:</strong> {l.areaText || 'On request'} · <strong>Status:</strong> {l.status}</p>
        {l.rera && <p className="small"><strong>RERA:</strong> {l.rera}</p>}
        {(l.projectAreaAcres || l.projectAreaDisplay) && <p className="small"><strong>Total Project Area:</strong> {l.projectAreaDisplay || `${l.projectAreaAcres} acres`}</p>}
        {l.amenities?.length > 0 && <p className="small"><strong>Amenities:</strong> {l.amenities.join(', ')}</p>}
        {emi && <p className="small"><strong>Indicative EMI (80% loan, 8.5%, 20 yrs):</strong> ₹{emi.toLocaleString('en-IN')}/month — estimate only.</p>}
        <h3 className="serif">Gallery</h3>
        {gallery.length ? <p className="small muted">Tap any photo to zoom. Representative images.</p> : <p className="small muted">Photos on request — Get in Touch.</p>}
        <h3 className="serif">Floor Plan</h3>
        {l.floorPlans?.length ? l.floorPlans.map((f, i) => <p key={i}><a href={f.url} target="_blank" rel="noreferrer">{f.label || 'Floor plan'} — View / Download</a></p>) : <p className="small muted">Floor plan on request — Get in Touch.</p>}
        <h3 className="serif">Master Plan</h3>
        {l.masterPlan ? <p><a href={l.masterPlan.url} target="_blank" rel="noreferrer">{l.masterPlan.caption || 'Master plan'} — View / Download</a></p> : <p className="small muted">Master plan on request — Get in Touch.</p>}
        <h3 className="serif">Brochure</h3>
        {l.brochureUrl ? <p><a href={l.brochureUrl} target="_blank" rel="noreferrer">{l.brochureTitle || 'Brochure'} — View / Download</a></p> : <p className="small muted">Brochure on request — Get in Touch.</p>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn terra" onClick={() => onEnquire('Get in Touch')}>Get in Touch</button>
          <button className="btn" onClick={() => onEnquire('Schedule a Visit')}>Schedule a Visit</button>
          <button className="btn ghost" onClick={() => onShare(l)}>Share</button>
          {isAdmin && <><button className="chip" onClick={onEdit}>Edit this property</button><button className="chip" onClick={onDelete}>Delete</button></>}
        </div>
        {!shared && <p className="small muted">Signed in as {userName || userEmail || 'guest'}{userPhone ? ` · ${userPhone}` : ''}.</p>}
        <h3 className="serif">Similar Projects</h3>
        {similar.length === 0 && <p className="muted small">No similar projects found.</p>}
        <div className="grid">{similar.map((s) => (
          <article key={s.id} className="card" onClick={() => onOpen(s)} style={{ cursor: 'pointer' }}>
            <img className="cover" src={imageFor(s)} alt={s.name} style={{ height: 130 }} />
            <div style={{ padding: 10 }}><strong>{s.name}</strong><p className="small muted">{s.locality}, {s.city} · {priceLabel(s)}</p><span className="tag">Same sector · Similar area/price</span></div>
          </article>
        ))}</div>
      </div>
    </div>
  );
}

function InsightsView({ listings, onOpen }: { listings: Listing[]; onOpen: (l: Listing) => void }) {
  const [loan, setLoan] = useState(40); const [rate, setRate] = useState(8.5); const [years, setYears] = useState(20);
  const [price, setPrice] = useState(50); const [rent, setRent] = useState(15000); const [costs, setCosts] = useState(20000);
  const [total, setTotal] = useState(50); const [area, setArea] = useState(1200);
  const r = rate / 1200, n = years * 12, princ = loan * 100000;
  const emi = Math.round((princ * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
  const maxV = Math.max(...KACHNA_YOY.map((d) => d.v));
  return (
    <section>
      <h1 className="serif">Insights</h1>
      <p className="muted small">Sources: MagicBricks · ghar.tv · CG RERA. Asking-price trackers differ by method. Past appreciation is not a promise of future returns.</p>
      <h2 className="serif">Kachna Road — YoY (₹/sq ft)</h2>
      <p className="small muted">Source: MagicBricks listing data, Kachna Road, Raipur.</p>
      {KACHNA_YOY.map((d) => (
        <div key={d.year} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
          <span style={{ width: 110, fontSize: 13 }}>{d.year}</span>
          <div style={{ height: 18, background: 'var(--pine)', borderRadius: 6, width: `${(d.v / maxV) * 70}%` }} />
          <span style={{ fontSize: 13 }}>₹{d.v.toLocaleString('en-IN')}</span>
        </div>
      ))}
      <h2 className="serif">Micro-Market Ranges (₹/sq ft)</h2>
      <p className="small muted">Source: ghar.tv Chhattisgarh trackers, 2026. Tap a row for listings in that area.</p>
      {MICRO_MARKETS.map((m) => (
        <button key={m.name} className="chip" style={{ display: 'block', marginBottom: 6, textAlign: 'left' }} onClick={() => { onOpen(listings.find((l) => l.locality === m.name) || listings[0]); }}>
          {m.name}: ₹{m.lo.toLocaleString('en-IN')}–₹{m.hi.toLocaleString('en-IN')} · {m.note} · Yield {m.yield}
        </button>
      ))}
      <h2 className="serif">Calculators — estimates only</h2>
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
      <h2 className="serif">Notes</h2>
      <ul>{INSIGHT_NOTES.map((t, i) => <li key={i} className="small">{t}</li>)}</ul>
    </section>
  );
}

function AdminView({ listings, enquiries, profiles, profile, onRefresh, onEdit, onDelete, onAdd, onStory, storyId, onEnquiryDone }: {
  listings: Listing[]; enquiries: Enquiry[]; profiles: Profile[]; profile: Profile | null;
  onRefresh: () => void; onEdit: (l: Listing) => void; onDelete: (id: string) => void; onAdd: () => void;
  onStory: (id: string | null) => void; storyId: string | null; onEnquiryDone: (id: string) => void;
}) {
  const [tab, setTab] = useState<'overview' | 'listings' | 'enquiries' | 'users' | 'story'>('overview');
  const [q, setQ] = useState('');
  const shown = listings.filter((l) => !q || [l.name, l.locality, l.city].join(' ').toLowerCase().includes(q.toLowerCase()));
  return (
    <section>
      <h1 className="serif">Admin Dashboard</h1>
      <p className="muted">Signed in as {profile?.role} · {profile?.email}. Changes here save to the shared database and show for every visitor. {profile?.role !== 'superadmin' && 'Only the Superadmin can promote other accounts to admin (ask the Superadmin).'}</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <span className="chip">Listings: {listings.length}</span>
        <span className="chip">Enquiries: {enquiries.length}</span>
        <span className="chip">Active Users: {profiles.length}</span>
        <button className="chip" onClick={onRefresh}>Refresh</button>
        <button className="btn" onClick={onAdd}>+ Add Property</button>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        {(['overview', 'listings', 'enquiries', 'users', 'story'] as const).map((t) => <button key={t} className={'chip' + (tab === t ? ' on' : '')} onClick={() => setTab(t)}>{t === 'users' ? 'Active Users' : t[0].toUpperCase() + t.slice(1)}</button>)}
      </div>
      {tab === 'overview' && <p style={{ marginTop: 14 }}>Use Listings to add, edit or delete properties; Enquiries for the shared inbox; Active Users for every viewer/admin who has signed in (from the shared profiles table); Story to pick the Story of the Week banner property.</p>}
      {tab === 'listings' && (
        <div style={{ marginTop: 14 }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search listings…" />
          {shown.map((l) => (
            <div key={l.id} className="glass" style={{ padding: 10, marginTop: 8, display: 'flex', gap: 10, alignItems: 'center' }}>
              <img src={imageFor(l)} alt="" width={64} height={44} style={{ objectFit: 'cover', borderRadius: 8 }} />
              <div style={{ flex: 1 }}><strong>{l.name}</strong><br /><span className="small muted">{l.locality}, {l.city} · {priceLabel(l)}</span></div>
              <button className="chip" onClick={() => onEdit(l)}>Edit</button>
              <button className="chip" onClick={() => onDelete(l.id)}>Delete</button>
            </div>
          ))}
        </div>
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
        <h2 className="serif" style={{ marginTop: 0 }}>{initial ? 'Edit property' : 'Add property'}</h2>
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
