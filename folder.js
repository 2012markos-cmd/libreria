// Copia automatica in una cartella del PC (Chrome o Edge): copertine leggere + libreria.json.
// Tocca solo i file che ha creato l'app, elencati in "dir-map".
const Folder = (() => {
  const can = 'showDirectoryPicker' in self, MODE = { mode: 'readwrite' }; let dir = null, map = {}, show = () => {}, tm, running = null;
  const clean = s => String(s || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90).replace(/[. ]+$/, '');
  async function write(d, name, data) { const f = await d.getFileHandle(name, { create: true }), w = await f.createWritable(); try { await w.write(data); await w.close(); } catch (e) { await w.abort?.().catch(() => {}); throw e; } }
  async function once() {
    const sub = await dir.getDirectoryHandle('Copertine', { create: true }), books = Local.all(), used = new Set(), next = {}; let n = 0;
    const list = [...books].filter(([, b]) => !b.del && b.cover && b.title && b.status !== 'new').sort((a, z) => (a[1].added || 0) - (z[1].added || 0));
    for (const [id, b] of list) { const ext = '.' + ((await Local.assets.get(b.cover))?.type.split('/')[1] || 'webp').replace('jpeg', 'jpg'), base = clean([b.title, b.author].filter(Boolean).join(' - ')) || 'Libro'; let name = base + ext, k = 2; while (used.has(name.toLowerCase())) name = `${base} (${k++})${ext}`; used.add(name.toLowerCase()); next[id] = { cover: b.cover, name }; }
    // prima i nomi da liberare, poi i file nuovi
    for (const [id, o] of Object.entries(map)) if (next[id]?.name !== o.name) { await sub.removeEntry(o.name).catch(() => {}); delete map[id]; }
    await Local.kv.put('dir-map', map);
    for (const [id, o] of Object.entries(next)) { if (map[id]?.cover === o.cover) { const there = await sub.getFileHandle(o.name).then(() => true, () => false); if (there) continue; } const b = await Local.assets.get(o.cover); if (!b) continue; await write(sub, o.name, b); map[id] = o; n++; if (n % 20 === 0) await Local.kv.put('dir-map', map); }
    await Local.kv.put('dir-map', map); await write(dir, 'libreria.json', await Local.backup()); return { n, tot: Object.keys(next).length };
  }
  async function run(ask) {
    if (!dir) return null; if (running) return running;
    let p = await dir.queryPermission?.(MODE) ?? 'granted'; if (p !== 'granted' && ask) p = await dir.requestPermission(MODE); if (p !== 'granted') { show('ask', dir.name); return null; }
    const job = () => once(); running = (navigator.locks ? navigator.locks.request('libreria-dir', job) : job());
    try { const r = await running; show('ok', dir.name, r); return r; } catch (e) { console.warn('cartella', e); show('err', dir.name); return null; } finally { running = null; }
  }
  async function choose() { const d = await self.showDirectoryPicker({ id: 'libreria', ...MODE, startIn: 'documents' }); const same = dir && await dir.isSameEntry(d).catch(() => false); dir = d; if (!same) { map = {}; await Local.kv.put('dir-map', map); } await Local.kv.put('dir-handle', d); return run(true); }
  async function stop() { dir = null; map = {}; await Local.kv.del('dir-handle'); await Local.kv.del('dir-map'); show('off'); }
  async function start(f) { show = f; if (!can) return; dir = await Local.kv.get('dir-handle').catch(() => null) || null; map = await Local.kv.get('dir-map').catch(() => null) || {}; show(dir ? 'wait' : 'off', dir?.name); if (dir) run(); }
  const later = () => { if (dir) { clearTimeout(tm); tm = setTimeout(() => run(), 8000); } };
  return { can, choose, stop, run, start, later, on: () => !!dir };
})();
