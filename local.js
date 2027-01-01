// Tutto cio' che prima serviva da fuori: archivio nel browser, lettura delle foto (OCR), cataloghi pubblici.
const Local = (() => {
  /* ---------- archivio (IndexedDB) ---------- */
  const open = new Promise((ok, no) => { const r = indexedDB.open('la-mia-libreria', 1); r.onupgradeneeded = () => { r.result.createObjectStore('books'); r.result.createObjectStore('blobs'); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const tx = async (store, mode, fn) => { const d = await open; return new Promise((ok, no) => { const t = d.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no({ code: t.error?.name === 'QuotaExceededError' ? 'quota_exceeded' : 'storage', message: String(t.error) }); }); };
  const mem = new Map(), urls = new Map(), subs = []; let ready = false;
  const bc = 'BroadcastChannel' in self ? new BroadcastChannel('la-mia-libreria') : null;
  const uid = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? merge(o[k] || {}, b[k]) : b[k]; return o; };
  const snap = (id, d) => ({ id, exists: !!d, data: () => d });
  async function addUrl(id) { if (id && !urls.has(id)) { const b = await tx('blobs', 'readonly', s => s.get(id)); if (b) urls.set(id, URL.createObjectURL(b)); } }
  const fire = () => { if (ready) { const docs = [...mem].filter(([, d]) => !d.del).map(([i, d]) => snap(i, d)); subs.forEach(f => f({ docs, metadata: { fromCache: false } })); } };
  async function reload() { const d = await open; await new Promise((ok, no) => { const r = d.transaction('books').objectStore('books').openCursor(), seen = new Map(); r.onsuccess = () => { const c = r.result; if (c) { const o = mem.get(c.key); seen.set(c.key, o && o.mod === c.value.mod ? o : c.value); c.continue(); } else { mem.clear(); seen.forEach((v, k) => mem.set(k, v)); ok(); } }; r.onerror = () => no(r.error); }); for (const b of mem.values()) await addUrl(b.cover); ready = true; fire(); }
  if (bc) bc.onmessage = () => reload().catch(() => {});
  let changed = () => {}, pulled = () => {};
  const write = async (id, d) => { d = { ...d, mod: Math.max(Date.now(), (mem.get(id)?.mod || 0) + 1) }; await tx('books', 'readwrite', s => s.put(d, id)); mem.set(id, d); await addUrl(d.cover); fire(); bc?.postMessage(1); changed(); };
  const ref = id => ({ id, get: async () => snap(id, mem.get(id)), set: d => write(id, d), update: d => { const o = mem.get(id); return o && !o.del ? write(id, merge(o, d)) : Promise.reject({ code: 'gone' }); }, delete: () => write(id, { del: true }) });
  const db = { collection: () => ({ doc: id => ref(id || uid()), onSnapshot: (f, err) => { subs.push(f); reload().catch(err); } }) };
  const assets = {
    upload: async (b, id = uid()) => { await tx('blobs', 'readwrite', s => s.put(b, id)); await addUrl(id); return { id, url: urls.get(id) }; },
    delete: async id => { await tx('blobs', 'readwrite', s => s.delete(id)); if (urls.has(id)) { const u = urls.get(id); urls.delete(id); setTimeout(() => URL.revokeObjectURL(u), 4000); } },
    get: id => tx('blobs', 'readonly', s => s.get(id)) };
  const saveFile = (name, blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
  async function wipe() { await tx('books', 'readwrite', s => s.clear()); await tx('blobs', 'readwrite', s => s.clear()); mem.clear(); urls.forEach(u => URL.revokeObjectURL(u)); urls.clear(); fire(); bc?.postMessage(1); }
  /* copia di sicurezza: un solo file con libri e copertine */
  const b64 = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
  async function backup() {
    const out = []; for (const [id, b] of mem) { const o = { id, ...b }; delete o.src; delete o.cover; const c = b.cover && await assets.get(b.cover); if (c) o.coverData = await b64(c); if (!b.del && b.status === 'new') continue; out.push(JSON.stringify(o)); }
    return new Blob(['{"app":"la-mia-libreria","v":1,"books":[\n', out.join(',\n'), '\n]}'], { type: 'application/json' });
  }
  async function restore(file) { // unisce: per ogni libro vince la versione modificata piu' di recente
    let j; try { j = JSON.parse(await file.text()); } catch {} if (j?.app !== 'la-mia-libreria' || !Array.isArray(j.books)) throw { code: 'backup' };
    let add = 0, upd = 0, rep = 0; const same = new Map(); for (const [id, b] of mem) if (b.file && !b.del) same.set(b.file, [...(same.get(b.file) || []), id]);
    for (const x of j.books) {
      if (!x || typeof x.id !== 'string' || !x.id) continue; const { id, coverData, ...b } = x, old = mem.get(id); if (old && (old.mod || 0) >= (Number(b.mod) || 0)) continue; if (!old && b.del) continue;
      // stessa foto gia' caricata ma non ancora confermata: il libro sistemato prende il suo posto; se l'hai confermata tu, resta la tua
      const twins = !old && !b.del && b.file ? (same.get(b.file) || []).filter(t => t !== id) : []; if (twins.some(t => mem.get(t)?.review === false)) continue;
      for (const t of twins) { const o = mem.get(t); if (!o || o.del) continue; const d = { del: true, mod: Math.max(Date.now(), (o.mod || 0) + 1) }; await tx('books', 'readwrite', s => s.put(d, t)); mem.set(t, d); for (const k of ['cover', 'src']) if (o[k]) await assets.delete(o[k]); rep++; }
      delete b.cover; delete b.src;
      const im = toBlob(coverData); if (im) b.cover = (await assets.upload(im)).id;
      await tx('books', 'readwrite', s => s.put(b, id)); mem.set(id, b); for (const k of ['cover', 'src']) if (old?.[k]) await assets.delete(old[k]); old ? upd++ : add++;
    }
    fire(); bc?.postMessage(1); changed(); return { add, upd, rep };
  }

  const toBlob = u => { const m = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)\s*$/.exec(u || ''); if (!m) return null; const s = atob(m[2]); return new Blob([Uint8Array.from(s, c => c.charCodeAt(0))], { type: m[1] }); };
  // riceve un libro dall'altro dispositivo; la foto originale, se c'e', resta qui finche' il libro e' da controllare
  async function accept(id, b, blob) {
    if (blob) await assets.upload(blob, b.cover); else if (b.cover && !b.del) await addUrl(b.cover);
    const old = mem.get(id); if (old && (old.mod || 0) >= b.mod) return false; const same = old && old.cover === b.cover;
    const d = b.del ? { del: true, mod: b.mod } : { ...b, src: b.review && same ? old.src || null : null, ...(same && old.quad ? { quad: old.quad } : {}) };
    await tx('books', 'readwrite', s => s.put(d, id)); mem.set(id, d); if (old?.src && old.src !== d.src) await assets.delete(old.src); if (old?.cover && old.cover !== d.cover) await assets.delete(old.cover); return true;
  }

  /* ---------- lettura del testo ---------- */
  const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let worker, chain = Promise.resolve();
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.crossOrigin = 'anonymous'; s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no({ code: 'offline' }); }; document.head.append(s); });
  async function getWorker() { worker ||= (async () => { if (!self.Tesseract) await script('https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js'); return Tesseract.createWorker('ita'); })().catch(e => { worker = null; throw e?.code ? e : { code: 'offline' }; }); return worker; }
  const ocr = (canvas, psm) => chain = chain.catch(() => {}).then(async () => { const w = await getWorker(); await w.setParameters({ tessedit_pageseg_mode: String(psm) }); const { data } = await w.recognize(canvas, {}, { blocks: true, text: true }); return { text: data.text || '', lines: (data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines).map(l => ({ text: l.text.trim(), conf: l.confidence, words: l.words.map(w => ({ t: w.text, c: w.confidence, h: w.bbox.y1 - w.bbox.y0 })) })) }; });
  function gray(c, invert) { const o = document.createElement('canvas'); o.width = c.width; o.height = c.height; const g = o.getContext('2d'); g.drawImage(c, 0, 0); const im = g.getImageData(0, 0, o.width, o.height), d = im.data, H = new Uint32Array(256); for (let i = 0; i < d.length; i += 4) { const v = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10 | 0; d[i] = v; H[v]++; } const n = d.length / 4; let lo = 0, hi = 255, s = 0; while ((s += H[lo]) < n * .01) lo++; s = 0; while ((s += H[hi]) < n * .01) hi--; const k = 255 / Math.max(1, hi - lo); for (let i = 0; i < d.length; i += 4) { let v = Math.max(0, Math.min(255, (d[i] - lo) * k)); if (invert) v = 255 - v; d[i] = d[i + 1] = d[i + 2] = v; } g.putImageData(im, 0, 0); return o; }
  const isbnOk = s => { if (/^97[89]\d{10}$/.test(s)) return [...s].reduce((a, c, i) => a + c * (i % 2 ? 3 : 1), 0) % 10 === 0; return /^\d{9}[\dX]$/.test(s) && [...s].reduce((a, c, i) => a + (c === 'X' ? 10 : +c) * (10 - i), 0) % 11 === 0; };
  const findIsbn = t => { for (const m of String(t).toUpperCase().matchAll(/97[89](?:[\s-]?\d){10}/g)) { const s = m[0].replace(/\D/g, ''); if (isbnOk(s)) return s; } return ''; };
  async function barcode(canvas) { if ('BarcodeDetector' in self) try { for (const b of await new BarcodeDetector({ formats: ['ean_13'] }).detect(canvas)) if (isbnOk(b.rawValue)) return b.rawValue; } catch {} return ''; }
  async function readIsbn(blob) { const c = await Crop.load(blob, 1800); return await barcode(c) || findIsbn((await ocr(gray(c), 11)).text); }
  const STOPW = new Set('il lo la i gli le un uno una l d di del dello della dei degli delle a al allo alla ai agli alle da dal dalla in nel nella nei con su sul sulla per tra fra e ed o the of and an to for de el les des et romanzo traduzione edizione edizioni editore libro libri bestseller autore volume'.split(' '));
  const toks = s => norm(s).split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOPW.has(w));
  async function readCover(cover) {
    const seen = new Map(), all = []; let text = '';
    for (const [inv, psm] of [[false, 11], [true, 11], [false, 3]]) {
      const r = await ocr(gray(cover, inv), psm); text += '\n' + r.text;
      for (const l of r.lines) { const ws = l.words.filter(w => w.c > 55 && /[A-Za-zÀ-ÿ]{2}|\d{3}/.test(w.t)); if (ws.length) all.push({ text: ws.map(w => w.t).join(' '), h: Math.max(...ws.map(w => w.h)) }); for (const w of ws) for (const t of toks(w.t)) { const o = seen.get(t); if (!o || o.h < w.h) seen.set(t, { h: w.h, c: w.c }); } }
      if (inv && seen.size >= 4) break;
    }
    return { isbn: findIsbn(text), words: [...seen].map(([t, o]) => ({ t, h: o.h })).sort((a, b) => b.h - a.h), lines: all.sort((a, b) => b.h - a.h) };
  }
  // Da che parte e' girata la copertina: vince il verso in cui si leggono piu' parole vere
  async function orient(c, quad) {
    const turn = k => [0, 1, 2, 3].map(i => quad[(i + k) % 4]), flat = Crop.warp(c, quad, 300), wide = flat.width > flat.height * 1.1; let best = 0, top = 0;
    for (const k of wide ? [1, 3, 0, 2] : [0, 2]) {
      const im = Crop.warp(c, turn(k), 760); let s = 0; for (const inv of [false, true]) { const r = await ocr(gray(im, inv), 11); s += r.lines.flatMap(l => l.words).filter(w => w.c > 65 && /^[^\p{L}]{0,2}\p{L}{3,}[^\p{L}]{0,2}$/u.test(w.t) && /[aeiouàèéìòù]/i.test(w.t)).reduce((a, w) => a + w.t.length * (w.c - 50) / 40, 0); if (s > 45) break; }
      if (s > top * 1.15 + 1) { top = s; best = k; } if (top > 90) break;
    }
    return { k: best, quad: turn(best), sure: top > 8 };
  }
  async function readToc(blob) {
    const r = await ocr(gray(await Crop.load(blob, 2000)), 4);
    return r.lines.filter(l => l.conf > 35 || l.words.some(w => w.c > 60 && /[A-Za-zÀ-ÿ]{4}/.test(w.t))).map(l => l.text.replace(/[\s.·•_…,-]*(?:\s|[.·…_]{2,})(?:p(?:ag)?\.?\s*)?[\dIl|]{1,4}$/, '').replace(/^[|•·.\s]+/, '').replace(/\s*[.·…_]{3,}.*$/, '').trim()).filter(t => /[A-Za-zÀ-ÿ]{2}/.test(t) && !/^(indice|sommario|indice generale)$/i.test(t)).slice(0, 150);
  }

  /* ---------- cataloghi ---------- */
  const key = () => { try { return localStorage.getItem('lib-gkey') || ''; } catch { return ''; } };
  let next = 0, gOff = 0;
  async function json(url, gap = 0) {
    if (gap) { const w = Math.max(0, next - Date.now()); next = Math.max(Date.now(), next) + gap; if (w) await new Promise(r => setTimeout(r, w)); }
    for (let k = 0; ; k++) { const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20000); let r; try { r = await fetch(url, { signal: ac.signal, referrerPolicy: 'no-referrer-when-downgrade' }); } catch { r = null; } finally { clearTimeout(t); }
      if (r?.ok) return r.json(); if (r && r.status < 500 && r.status !== 429) throw { code: 'http', status: r.status }; if (k) throw r ? { code: 'busy', status: r.status } : { code: 'offline' }; await new Promise(r => setTimeout(r, 2500)); }
  }
  const P = o => new URLSearchParams(Object.entries(o).filter(x => x[1])).toString();
  async function google(q, it) { if (!key() || Date.now() < gOff) return []; try { const j = await json('https://www.googleapis.com/books/v1/volumes?' + P({ q, maxResults: 8, country: 'IT', printType: 'books', langRestrict: it && 'it', key: key() })); return (j.items || []).map(x => { const v = x.volumeInfo || {}; return { title: v.title || '', subtitle: v.subtitle || '', author: (v.authors || []).join(', '), publisher: v.publisher || '', year: (v.publishedDate || '').slice(0, 4), isbn: (v.industryIdentifiers || []).find(i => i.type === 'ISBN_13')?.identifier || '', subjects: v.categories || [], desc: plain(v.description), lang: v.language, url: 'https://books.google.it/books?id=' + encodeURIComponent(x.id) }; }); } catch (e) { if (e.code === 'busy' || e.code === 'http') { gOff = Date.now() + 600000; return []; } throw e; } }
  async function openlib(o) { const j = await json('https://openlibrary.org/search.json?' + P({ ...o, limit: 8, lang: 'it', fields: 'key,title,subtitle,author_name,first_publish_year,subject,editions,editions.key,editions.title,editions.subtitle,editions.isbn,editions.publisher,editions.language' }), 1100); return (j.docs || []).map(d => { const e = d.editions?.docs?.[0] || {}, it = e.language?.includes('ita') || o.isbn || (o.q || '').startsWith('isbn:'); return { work: d.key, title: (it && e.title) || d.title || '', alt: [d.title, e.title].filter(Boolean), subtitle: (it && e.subtitle) || '', author: (d.author_name || []).slice(0, 3).join(', '), publisher: it ? e.publisher?.[0] || '' : '', year: String(d.first_publish_year || ''), isbn: '', subjects: d.subject || [], url: 'https://openlibrary.org' + d.key }; }); }
  const plain = s => s ? (new DOMParser().parseFromString(String(s), 'text/html').body.textContent || '').trim() : '';
  const few = (s, n = 650) => { s = s.replace(/\s+/g, ' ').trim(); if (s.length <= n) return s; const c = s.slice(0, n), i = Math.max(c.lastIndexOf('. '), c.lastIndexOf('! '), c.lastIndexOf('? ')); return i > 200 ? c.slice(0, i + 1) : c.slice(0, c.lastIndexOf(' ')) + '…'; };
  const near = (a, b) => { if (a === b) return true; if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false; let i = 0, j = 0, e = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; } else { if (++e > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } } } return e + (a.length - i) + (b.length - j) <= 1; };
  const surname = a => toks(String(a).split(',')[0]).pop() || '';
  function score(c, words) { const has = t => words.some(w => near(w, t)), cov = s => { const t = toks(s); return t.length ? t.filter(has).length / t.length : 0; }, T = Math.max(cov(c.title), ...(c.alt || []).map(cov)), A = surname(c.author) && has(surname(c.author)) ? 1 : 0; return { T, A, s: T * .62 + A * .38 + Math.min(4, toks(c.title).length) * .01 }; }
  const uniq = l => { const s = new Set(); return l.filter(c => { const k = toks(c.title).join(' ') + '|' + surname(c.author); return c.title && !s.has(k) && s.add(k); }); };
  async function search(text) { const isbn = text.replace(/[\s-]/g, '').toUpperCase(), ok = isbnOk(isbn), [g, o] = await Promise.all([google(ok ? 'isbn:' + isbn : text), openlib({ q: ok ? 'isbn:' + isbn : text })]); const l = uniq([...g, ...o]); if (ok) l.forEach(c => c.isbn = isbn); return l; }
  // dalla foto al libro: {best, cands, text}
  async function identify(cover, full) {
    const isbn0 = await barcode(full), r = isbn0 ? { isbn: isbn0, words: [], lines: [] } : await readCover(cover), isbn = r.isbn;
    if (isbn) { const l = await search(isbn); if (l.length) return { best: l[0], cands: [], text: '' }; }
    const words = r.words.map(w => w.t), text = r.lines.slice(0, 4).map(l => l.text).join(' ').slice(0, 200); if (!words.length) return { best: null, cands: [], text };
    // le parole corte sono spesso errori di lettura: prima quelle lunghe, poi riga per riga
    const long = words.filter(w => w.length > 3), base = long.length > 1 ? long : words, names = r.lines.filter(l => toks(l.text).length > 1 && toks(l.text).length < 4).slice(0, 2).map(l => toks(l.text).join(' '));
    const qs = [...new Set([base.slice(0, 6).join(' '), base.slice(0, 4).join(' '), base.slice(0, 3).join(' '), base.slice(0, 2).join(' '), ...names, words.slice(0, 3).join(' ')])].filter(q => q.length > 2).slice(0, 6); let pool = [];
    for (const q of qs) { pool = uniq([...pool, ...await search(q)]); const t = pool.map(c => score(c, words)); if (t.some(x => x.T >= .8 && x.A)) break; }
    const rank = pool.map(c => ({ c, ...score(c, words) })).filter(x => x.T >= .34 || x.A).sort((a, b) => b.s - a.s), top = rank[0];
    return { best: top && top.A && (top.T >= .8 || top.T >= .5 && toks(top.c.title).length > 2 && !rank.some(x => x !== top && x.T > top.T - .25)) ? top.c : null, cands: rank.slice(0, 5).map(x => x.c), text };
  }
  const RULES = [ // parole nei soggetti/descrizione -> categoria, argomento
    ['Cucina', 'cucina', /cook|recipe|cuisine|ricett|cucina|gastronom|baking/], ['Gialli e thriller', 'mistero', /detective|mystery|thriller|crime fiction|murder|suspense|giall[oi]\b|poliziesc|noir|investigat/],
    ['Fantasy e fantascienza', 'fantastico', /fantasy|science fiction|fantascien|dystopia|distopi|magic|dragons/], ['Ragazzi', 'ragazzi', /juvenile|children|young adult|ragazzi|bambin|fairy tales|fiabe/],
    ['Fumetti', 'fumetti', /comic|graphic novel|manga|fumett/], ['Poesia e teatro', 'poesia', /poetry|poems|poesi|drama\b|plays\b|teatro|theater|tragedi/], ['Biografie', 'vite', /biograph|autobiograph|memoir|biografi|memorie/],
    ['Informatica e tecnica', 'tecnologia', /computer|programming|software|engineering|technology|informatic|programmazione|ingegneri|elettronic|machine learning/], ['Psicologia', 'psicologia', /psycholog|psicolog|psicoanal|self-help|personal growth|crescita personale|mental health/],
    ['Economia e lavoro', 'economia', /business|econom|finance|management|marketing|finanz|investment|leadership/], ['Filosofia e religione', 'filosofia', /philosoph|filosof|religio|theology|teolog|spiritual|bible|bibbia|buddhis/],
    ['Società e politica', 'società', /politic|sociolog|social science|society|società|law\b|journalism|attualità|feminis/], ['Scienza e natura', 'scienza', /\bscience\b|physics|biology|mathemat|astronom|cosmolog|nature|natura\b|evolution|fisica|matematic|scienz|animals|plants/],
    ['Arte e musica', 'arte', /\bart\b|arts|painting|music|architect|photograph|cinema|pittura|musica|arte\b|design/], ['Salute e sport', 'salute', /health|medicine|sport|fitness|yoga|salute|medicin|diet/], ['Viaggi', 'viaggi', /travel|guidebook|viagg|guida turistica/],
    ['Hobby e fai da te', 'hobby', /crafts|hobbies|gardening|giardinagg|fai da te|knitting|games|scacchi/], ['Storia', 'storia', /history|storia d|storic[oa]\b|world war|guerra mondiale|medioevo|civilization/], ['Manuali e scuola', 'studio', /textbook|study aids|education|manuale|dictionar|dizionari|grammar|grammatica|esercizi/], ['Narrativa', 'romanzo', /fiction|novel|romanzo|racconti|literature|letteratura|short stories/]];
  function classify(subjects, text) { const s = norm(subjects.slice(0, 40).join(' | ')), t = norm(text), fic = /fiction|novel|romanzo/.test(s + ' ' + t.slice(0, 400)) && !/nonfiction/.test(s); const pts = RULES.map(([c, tag, re], i) => { const g = new RegExp(re.source, 'g'); let n = (s.match(g) || []).length * 2 + Math.min(3, (t.match(g) || []).length); if (fic && ['Storia', 'Società e politica', 'Filosofia e religione', 'Scienza e natura', 'Psicologia', 'Arte e musica', 'Viaggi', 'Salute e sport', 'Economia e lavoro', 'Biografie'].includes(c)) n *= .3; if (c === 'Narrativa') n *= .55; return { c, tag, n, i }; }).filter(x => x.n > .5).sort((a, b) => b.n - a.n || a.i - b.i); return { category: pts[0]?.c || '', tags: pts.slice(0, 4).map(p => p.tag) }; }
  async function wiki(title, author) { const j = await json('https://it.wikipedia.org/w/api.php?' + P({ action: 'query', format: 'json', origin: '*', generator: 'search', gsrsearch: `${title} ${author}`.slice(0, 250), gsrlimit: 4, prop: 'extracts', exintro: 1, explaintext: 1, exlimit: 4 })); const sn = surname(author), tt = toks(title); return Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index).map(p => ({ t: toks(p.title), x: p.extract || '', url: 'https://it.wikipedia.org/?curid=' + Number(p.pageid) })).find(p => tt.length && p.x && tt.filter(w => p.t.includes(w)).length / tt.length >= .75 && p.t.filter(w => tt.includes(w)).length / p.t.length >= .5 && (!sn || norm(p.x).includes(sn))); }
  async function research(b) {
    const soft = p => p.catch(e => { if (e.code === 'offline' && !navigator.onLine) throw e; return null; }), sn = surname(b.author), tt = toks(b.title);
    const same = c => { const t = [c.title, ...(c.alt || [])].some(x => { const k = toks(x); return tt.length ? tt.filter(w => k.some(z => near(z, w))).length / tt.length >= .7 : norm(x) === norm(b.title); }); return t && (!sn || !c.author || toks(c.author).some(w => near(w, sn))); };
    let errs = 0; const mark = p => soft(p).then(v => { if (v === null) errs++; return v; });
    const [g, o, w] = await Promise.all([mark(google(b.isbn && !b.title ? 'isbn:' + b.isbn : `intitle:"${b.title}"` + (sn ? ` inauthor:${sn}` : ''), true)), mark(openlib(b.isbn ? { q: 'isbn:' + b.isbn } : { title: b.title, author: sn })), b.title ? mark(wiki(b.title, b.author)) : undefined]);
    let ol = (o || []).filter(c => !b.title || b.isbn || same(c)); if (!ol.length && b.isbn && b.title) ol = (await mark(openlib({ title: b.title, author: sn })) || []).filter(same); if (!ol.length && b.title && sn) ol = (await mark(openlib({ q: b.title + ' ' + sn })) || []).filter(same);
    if (errs >= 3 && !ol.length && !w) throw { code: 'offline' };
    const gb = (g || []).filter(c => !b.title || same(c)), G = gb.find(c => c.desc && c.lang === 'it') || gb.find(c => c.desc) || gb[0], O = ol[0]; let toc = [], od = '', tu = '';
    if (O?.work && /^\/works\/OL\w+$/.test(O.work)) { const ed = await mark(json(`https://openlibrary.org${O.work}/editions.json?limit=100`, 1100)); const withToc = (ed?.entries || []).map(e => ({ e, t: (e.table_of_contents || []).map(x => typeof x === 'string' ? x : [x.label, x.title].filter(Boolean).join(' ')).map(s => s.trim()).filter(Boolean), it: (e.languages || []).some(l => l.key === '/languages/ita') })).filter(x => x.t.length > 2).sort((a, z) => z.it - a.it || z.t.length - a.t.length)[0]; if (withToc) { toc = withToc.t.slice(0, 120); tu = 'https://openlibrary.org' + withToc.e.key; } if (!G?.desc && !w) { const d = (await mark(json(`https://openlibrary.org${O.work}.json`, 1100)))?.description; od = typeof d === 'string' ? d : d?.value || ''; } }
    const gIt = G?.desc && G.lang === 'it' ? G.desc : '', desc = few(gIt || w?.x || G?.desc || od), cl = classify([...(G?.subjects || []), ...(O?.subjects || [])], [b.title, b.subtitle, gIt, w?.x, desc].join(' '));
    return { found: !!(G || O || w), title: G?.title || O?.title || '', author: G?.author || O?.author || '', publisher: O?.publisher || '', year: G?.year || O?.year || '', desc, toc, category: cl.category, tags: cl.tags, sources: [...new Set([G && desc.slice(0, 40) === few(G.desc || '').slice(0, 40) && G.url, w && desc.slice(0, 40) === few(w.x).slice(0, 40) && w.url, tu || O?.url].filter(Boolean))] };
  }
  async function testKey(k) { try { const r = await fetch('https://www.googleapis.com/books/v1/volumes?' + P({ q: 'pinocchio', maxResults: 1, key: k })); if (r.ok) gOff = 0; return r.ok; } catch { return null; } }
  const kv = { get: k => tx('blobs', 'readonly', s => s.get(k)), put: (k, v) => tx('blobs', 'readwrite', s => s.put(v, k)), del: k => tx('blobs', 'readwrite', s => s.delete(k)) };
  return { kv, wipe, all: () => new Map(mem), accept, toBlob, b64, refresh: () => { fire(); bc?.postMessage(1); pulled(); }, onPull: f => pulled = f, onChange: f => changed = f, db, assets, urls, backup, restore, saveFile, orient, identify, research, search, readToc, readIsbn, isbnOk, testKey, key, norm, _score: score, _classify: classify };
})();
