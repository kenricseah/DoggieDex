// Where the dex is kept. With config.js filled in: Supabase, behind the PIN sign-in.
// Each dog belongs to whoever logged it. Others see it only once it is shared; setup.sql enforces that.
// With config.js empty: try-out mode, kept only in this browser.
const Store = (() => {
  const live = !!(DEX.url && DEX.key), sb = live ? supabase.createClient(DEX.url.trim().replace(/\/+$/, ''), DEX.key.trim()) : null;
  const CACHE = 'doggiedex-' + (live ? 'cache' : 'tryout'), subs = {}, urls = new Map();
  let rows = {dogs: {}, sightings: {}, prints: {}}, stamp = null, timer = 0, onState = () => {}, busy = null, again = false, writes = 0, me = null, people = {A: 'Person A', B: 'Person B', C: 'Person C'};
  const uuid = () => crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxxxxxx4xxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16)) + Date.now().toString(16);
  const keep = () => { try { localStorage.setItem(CACHE, JSON.stringify({...rows, people})); return true; } catch { return false; } };
  const recall = () => { try { const r = JSON.parse(localStorage.getItem(CACHE)); if (r?.dogs) { ({people, ...rows} = {people, ...r}); return true; } } catch {} return false; };
  const tryPin = () => { try { return localStorage.getItem('doggiedex-trypin') || '0000'; } catch { return '0000'; } };
  const sees = d => !!d && (d._shared || d._owner === me);
  const tell = k => { for (const n of k ? [k] : Object.keys(rows)) subs[n]?.(Object.entries(rows[n]).filter(([id, d]) => live || sees(n === 'dogs' ? d : rows.dogs[d.dog])).map(([id, d]) => ({...d, id, _mine: d._owner === me}))); };
  const must = r => { if (r.error) throw r.error; return r.data; };

  async function links() {
    const need = [...new Set(Object.values(rows.dogs).map(d => d.photo).filter(p => p && !(urls.get(p)?.till > Date.now())))];
    if (!need.length) return;
    const got = must(await sb.storage.from('photos').createSignedUrls(need, 7 * 86400));
    for (const g of got) if (g.signedUrl) urls.set(g.path, {url: g.signedUrl, till: Date.now() + 6 * 86400e3});
  }
  async function pull(force) {
    if (busy) { again ||= force; return busy; }
    busy = (async () => {
      const w = writes, s = must(await sb.rpc('dex_stamp'));
      if (s === null) { onState('locked'); return; }
      if (force || s !== stamp) {
        const next = {dogs: {}, sightings: {}, prints: {}};
        for (let i = 0; ; i += 1000) {
          const page = must(await sb.from('entries').select('kind,id,data,shared,owner').order('kind').order('id').range(i, i + 999));
          for (const r of page) next[r.kind][r.id] = {...r.data, _shared: r.shared, _owner: r.owner};
          if (page.length < 1000) break;
        }
        if (w !== writes) { again = true; return; } // something was saved meanwhile: fetch afresh
        rows = next; stamp = s; people = must(await sb.rpc('dex_people')) || people; keep(); try { await links(); } catch (e) { console.warn(e); } tell();
      }
      onState('ok');
    })().catch(async e => {
      console.warn(e);
      const {data} = await sb.auth.getSession().catch(() => ({data: {}}));
      onState(!data?.session || /JWT|42501/.test((e.code || '') + (e.message || '')) && navigator.onLine ? 'locked' : 'offline');
    }).finally(() => { busy = null; });
    await busy; if (again) { again = false; return pull(true); }
  }
  const tick = () => { if (!document.hidden) pull(); };

  return {
    live, uuid, name: id => people[id] || 'Someone',
    url: p => live ? urls.get(p)?.url || '' : p,
    on: (name, fn) => { subs[name] = fn; },
    async open(state, id) {
      onState = state; me = id;
      if (!live) { recall(); if (!id) return false; tell(); state('ok'); return true; }
      const {data} = await sb.auth.getSession(); if (!data.session || !id) return false;
      if (recall()) tell();
      clearInterval(timer); timer = setInterval(tick, 25000); document.removeEventListener('visibilitychange', tick); document.addEventListener('visibilitychange', tick);
      await pull(true); return true;
    },
    // The sign-in list: [{id, name}]
    async names() { return live ? must(await sb.rpc('dex_names')) : Object.entries(people).map(([id, name]) => ({id, name})); },
    // {id} or {error}
    async join(code, who) {
      if (!live) return code === tryPin() ? {id: who} : {error: 'code'};
      const {data} = await sb.auth.getSession();
      if (!data.session) { const {error} = await sb.auth.signInAnonymously(); if (error) { console.warn(error); return {error: error.code === 'anonymous_provider_disabled' ? 'anon' : error.status === 429 ? 'wait' : 'net'}; } }
      const r = await sb.rpc('join_dex', {p_code: code, p_who: who}); if (r.error) { console.warn(r.error); return {error: 'net'}; } return r.data;
    },
    async changePin(pin) {
      if (!live) { try { localStorage.setItem('doggiedex-trypin', pin); } catch {} return true; }
      return must(await sb.rpc('change_pin', {p_new: pin}));
    },
    async signOut() {
      clearInterval(timer); if (!live) return; await sb.rpc('leave_dex').then(() => {}, () => {}); await sb.auth.signOut({scope: 'local'}).catch(() => {});
      try { localStorage.removeItem(CACHE); await caches?.delete('dex-photos'); } catch {}
    },
    async set(kind, id, d, shared) {
      writes++; const old = rows[kind][id], data = Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'id' && k[0] !== '_')); shared ??= !!old?._shared;
      if (live) must(await sb.from('entries').upsert({kind, id, data, dog: id, owner: me, shared}, {onConflict: 'kind,id'}));
      writes++; rows[kind][id] = {...data, _shared: shared, _owner: old ? old._owner : me}; if (!keep() && !live) throw Error('This browser is out of space');
      if (live && data.photo) await links().catch(() => {}); tell(kind); if (live) { stamp = null; if (!old && kind === 'dogs') pull(true); } // fetches its number
    },
    async del(kind, ids) {
      if (!ids.length) return; writes++;
      if (live) for (let i = 0; i < ids.length; i += 50) must(await sb.from('entries').delete().eq('kind', kind).in('id', ids.slice(i, i + 50)));
      writes++; for (const i of ids) { delete rows[kind][i]; if (kind === 'dogs') for (const k of ['sightings', 'prints']) for (const j in rows[k]) if (rows[k][j].dog === i) delete rows[k][j]; } keep(); tell(); if (live) stamp = null;
    },
    async upload(blob, dog) {
      if (!live) return new Promise((r, j) => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = j; f.readAsDataURL(blob); });
      const path = dog + '/' + uuid() + '.jpg'; must(await sb.storage.from('photos').upload(path, blob, {contentType: 'image/jpeg', cacheControl: '31536000'})); return path;
    },
    async drop(p) { if (live && p) await sb.storage.from('photos').remove([p]).catch(() => {}); }
  };
})();
