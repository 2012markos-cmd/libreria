{
const $ = id => document.getElementById(id);
const h = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (v != null && v !== false) { if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); } e.append(...kids.flat().filter(k => k != null && k !== false)); return e; };
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const str = (v, n = 400) => typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, n) : '';
const arr = (v, n, len) => Array.isArray(v) ? v.map(x => str(x, len)).filter(Boolean).slice(0, n) : [];
const NOCAT = 'Senza categoria';
const BASE = ['Narrativa', 'Gialli e thriller', 'Fantasy e fantascienza', 'Poesia e teatro', 'Ragazzi', 'Fumetti', 'Storia', 'Biografie', 'Filosofia e religione', 'Psicologia', 'Società e politica', 'Economia e lavoro', 'Scienza e natura', 'Informatica e tecnica', 'Arte e musica', 'Cucina', 'Salute e sport', 'Viaggi', 'Hobby e fai da te', 'Manuali e scuola'];
const COVER_W = 420, COVER_Q = .6, SRC_MAX = 1100, SRC_Q = .6; // leggerezza delle immagini
const { db, assets, urls } = Local; let loaded = false;
let books = new Map(), cat = '', openId = null, editing = false;
const col = () => db.collection('books');
const now = () => Date.now();
const coll = new Intl.Collator('it', { sensitivity: 'base', numeric: true });
const mem = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const T = $('toast'), place = () => ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(T);
let tt; function toast(m) { place(); T.textContent = m; T.hidden = false; clearTimeout(tt); tt = setTimeout(() => T.hidden = true, 5000); }
document.querySelectorAll('dialog').forEach(d => d.addEventListener('close', () => { if (!T.hidden) place(); }));
const why = e => ({ offline: 'Non riesco a raggiungere i cataloghi. Controlla la connessione e riprendi: i libri restano salvati.', busy: 'I cataloghi sono occupati. Aspetta qualche minuto e riprendi.', quota_exceeded: 'Lo spazio del browser è finito. Conferma i libri da controllare: le foto originali vengono eliminate.', backup: 'Questo file non è una copia di questa libreria.' })[e?.code] || 'Qualcosa non ha funzionato. Riprova.';
const pause = ms => new Promise(r => setTimeout(r, ms));
async function again(fn) { try { return await fn(); } catch (e) { if (e?.code !== 'storage') throw e; await pause(1500 + Math.random() * 1500); return fn(); } }
// una scrittura alla volta per libro
const tail = new Map();
function save(id, patch) { const p = (tail.get(id) || Promise.resolve()).catch(() => {}).then(() => again(() => col().doc(id).update(patch))); tail.set(id, p); return p; }
const drop = async id => { if (id && assets) try { await assets.delete(id); } catch {} };
const put = async b => (await again(() => assets.upload(b))).id;
const urlOf = id => urls.get(id) || '';
async function photo(b) { const x = await assets.get(b.src); if (!x) throw { code: 'photo' }; return x; }

/* ---------- elenco ---------- */
const title = b => b.title || (b.status === 'unknown' ? 'Titolo non letto' : 'Libro da riconoscere');
const catOf = b => b.category || NOCAT;
const stat = b => b.status === 'new' ? 'Da riconoscere' : b.status === 'id' ? 'Cerco le informazioni' : b.status === 'unknown' ? 'Scrivi il titolo' : b.dup && b.review ? 'Forse doppio' : b.review ? 'Da controllare' : '';
const FIELDS = [['title', ''], ['author', ''], ['category', 'Categoria'], ['tags', 'Argomenti'], ['desc', 'Tema'], ['toc', 'Indice'], ['publisher', 'Editore'], ['isbn', 'ISBN'], ['year', 'Anno'], ['notes', 'Note']];
const index = new WeakMap(), hay = b => { let s = index.get(b); if (!s) index.set(b, s = norm(FIELDS.map(([f]) => Array.isArray(b[f]) ? b[f].join('\n') : b[f] || '').join('\n'))); return s; };
function hit(b, words) { // dove ha trovato, se non si vede gia' da titolo e autore
  if (!words.length || words.every(w => norm(b.title + ' ' + b.author).includes(w))) return '';
  const w = words.find(w => !norm(b.title + ' ' + b.author).includes(w));
  for (const [f, l] of FIELDS.slice(2)) for (const s of [b[f]].flat()) { const t = String(s ?? ''), i = norm(t).indexOf(w); if (i >= 0) { const a = i > 24 ? t.indexOf(' ', i - 24) + 1 : 0; return l + ': ' + (a ? '…' : '') + t.slice(a, i + w.length + 36) + (t.length > i + w.length + 36 ? '…' : ''); } }
  return '';
}
const cards = new Map();
function card(id, b, hint) {
  const o = cards.get(id); if (o && o.b === b && o.hint === hint) return o.e;
  const s = stat(b), e = h('button', { className: 'bk', type: 'button', onclick: () => openBook(id) },
    h('span', { className: 'cv' }, b.cover ? h('img', { src: urlOf(b.cover), alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { className: 'no' }, title(b)), s && h('span', { className: 'st' }, s)),
    h('strong', {}, title(b)), h('span', { className: 'a' }, b.author || ''), hint && h('span', { className: 'hit' }, hint));
  if (o && o.e.isConnected && document.activeElement === o.e) setTimeout(() => e.focus({ preventScroll: true }));
  cards.set(id, { b, hint, e }); return e;
}
const counts = () => { const m = new Map(); for (const b of books.values()) m.set(catOf(b), (m.get(catOf(b)) || 0) + 1); return [...m].sort((a, b) => (a[0] === NOCAT) - (b[0] === NOCAT) || coll.compare(a[0], b[0])); };
function render() {
  const all = [...books], cs = counts(), rev = all.filter(([, b]) => b.review && b.status !== 'new' && b.status !== 'id').length;
  for (const id of cards.keys()) if (!books.has(id)) cards.delete(id);
  if (cat === '*rev' ? !rev : cat && !cs.some(c => c[0] === cat)) cat = '';
  $('count').textContent = loaded ? all.length === 1 ? '1 libro' : all.length + ' libri' : '';
  $('empty').hidden = !loaded || all.length > 0; $('tools').hidden = !all.length; $('bar').hidden = false;
  const chip = (v, l, n, c) => h('button', { type: 'button', className: c || '', 'aria-pressed': String(cat === v), onclick: () => { cat = v; render(); } }, `${l} ${n}`);
  const sl = $('chips').scrollLeft; $('chips').replaceChildren(chip('', 'Tutti', all.length), ...(rev ? [chip('*rev', 'Da controllare', rev, 'rev')] : []), ...cs.map(([c, n]) => chip(c, c, n))); $('chips').scrollLeft = sl;
  $('catList').replaceChildren(...[...new Set([...cs.map(c => c[0]), ...BASE])].filter(c => c !== NOCAT).map(c => h("option", { value: c })));
  const words = norm($('q').value).split(/\s+/).filter(Boolean), sort = $('sort').value, view = $('view').value;
  const list = all.filter(([, b]) => (!cat || (cat === '*rev' ? b.review && b.status !== 'new' && b.status !== 'id' : catOf(b) === cat)) && words.every(w => hay(b).includes(w)));
  const surname = b => { const p = (b.author || '\uffff').split(',')[0].trim().split(/\s+/); return p[p.length - 1]; };
  const by = { title: (a, b) => coll.compare(title(a[1]), title(b[1])), author: (a, b) => coll.compare(surname(a[1]), surname(b[1])) || coll.compare(title(a[1]), title(b[1])), new: (a, b) => (b[1].added || 0) - (a[1].added || 0) };
  list.sort(by[sort] || by.title);
  const make = l => h('div', { className: view === 'list' ? 'list' : 'grid' }, l.map(([id, b]) => card(id, b, hit(b, words))));
  let out = [];
  if (sort === 'cat') for (const [c] of cs) { const l = list.filter(([, b]) => catOf(b) === c); if (l.length) out.push(h('h2', { className: 'sec' }, c, h('small', {}, String(l.length))), make(l)); }
  if (sort !== 'cat') out = [make(list)];
  $('books').replaceChildren(...out);
  if (loaded) { $('none').hidden = !(all.length && !list.length); $('none').textContent = 'Nessun libro corrisponde. Prova con una parola sola, o scegli “Tutti”.'; }
  jobBar();
}
let rq; const soon = () => { cancelAnimationFrame(rq); rq = requestAnimationFrame(render); };

/* ---------- riconoscimento e ricerca ---------- */
const queue = [], active = new Set(), failed = new Set(); let halted = '', up = null, doneN = 0, totN = 0;
const extra = new Set(), noToc = () => [...books].filter(([, b]) => b.status === 'done' && b.title && !b.toc?.length && !b.mine?.toc && !b.tried).map(x => x[0]);
const pending = () => [...books].filter(([, b]) => b.status === 'new' || b.status === 'id').map(x => x[0]);
function enqueue(ids) { if (!queue.length && !active.size) doneN = totN = 0; halted = ''; for (const id of ids) { failed.delete(id); if (!queue.includes(id) && !active.has(id)) { queue.push(id); totN++; } } pump(); jobBar(); }
const STOP = ['offline', 'busy', 'quota_exceeded'];
function pump() {
  while (!halted && active.size < 1 && queue.length) {
    const id = queue.shift(); active.add(id);
    work(id).then(() => { doneN++; }, e => { console.warn('libro', id, e); failed.add(id); if (STOP.includes(e?.code)) { halted = why(e); queue.length = 0; } }).finally(() => { active.delete(id); pump(); jobBar(); });
  }
}
function jobBar() {
  const p = pending(), busy = queue.length + active.size > 0; let t = '', b = '', w = 0;
  if (up) { t = `Ritaglio e salvo le foto: ${up.n} di ${up.tot}. Tieni aperta l'app.`; w = up.n / up.tot; }
  else if (busy) { t = `Riconosco i libri e cerco indice e tema: ${doneN} di ${totN} fatti. Tieni aperta l'app.`; b = 'Pausa'; w = doneN / totN; }
  else if (halted) { t = halted; b = p.length ? 'Riprendi' : 'Ho capito'; }
  else if (p.length && loaded) { t = p.length === 1 ? 'Un libro aspetta di essere riconosciuto.' : p.length + ' libri aspettano di essere riconosciuti.'; b = 'Completa ora'; }
  $('job').hidden = !t; $('jobT').textContent = t; $('jobB').hidden = !b; $('jobB').textContent = b; $('jobP').parentNode.hidden = !w && !busy && !up; $('jobP').style.width = w * 100 + '%';
}
$('jobB').onclick = () => { if (queue.length + active.size) { queue.length = 0; halted = 'In pausa. Finisco il libro in corso.'; jobBar(); } else if (pending().length) enqueue(pending()); else { halted = ''; jobBar(); } };

async function work(id) {
  let b = books.get(id) || (await col().doc(id).get()).data(); if (!b) return;
  if (b.status === 'new') { b = await identify(id, b); if (!b) return; }
  if (b.status === 'id' || extra.delete(id)) await research(id, b);
}
async function identify(id, b) {
  const c = await Crop.load(await photo(b), SRC_MAX); let quad; try { quad = JSON.parse(b.quad); } catch {} if (!Crop.valid(quad)) quad = Crop.find(c);
  let turned = null;
  if (!b.mine?.crop) { const o = await Local.orient(c, quad); if (o.k) quad = turned = o.quad; }
  const named = !!b.title, r = named ? { best: null, cands: [], text: '' } : await Local.identify(Crop.warp(c, quad, 900), c), cur = books.get(id) || b, x = r.best;
  const patch = x && !cur.mine?.title ? chosen(x) : { cands: r.cands.map(slim) };
  if (!patch.title && !cur.title) { patch.status = 'unknown'; patch.read = r.text; } else { patch.status = 'id'; patch.dup = isDup(id, patch.title || cur.title, patch.author ?? cur.author); }
  if (turned) { const cv = await Crop.pack(Crop.warp(c, turned, COVER_W), COVER_Q); patch.cover = await put(cv); patch.light = cv.size; patch.quad = JSON.stringify(turned); }
  await save(id, patch); if (patch.cover) drop(cur.cover); return { ...cur, ...patch };
}
const slim = x => ({ title: str(x.title, 300), subtitle: str(x.subtitle, 300), author: str(x.author, 300), publisher: str(x.publisher, 120), year: str(x.year, 10), isbn: str(x.isbn, 20) });
const chosen = x => ({ ...slim(x), cands: [], read: '' });
const nkey = (x, a) => norm(x).replace(/[^a-z0-9]/g, '') + '|' + norm(a).split(/[\s,]+/).filter(Boolean).pop();
const isDup = (id, t, a) => [...books].some(([i, o]) => i !== id && o.title && nkey(o.title, o.author) === nkey(t, a));
async function research(id, b) {
  const r = await Local.research(b), cur = books.get(id) || b, m = cur.mine || {}, patch = { found: b.status === 'done' ? cur.found !== false : r.found, tried: now() };
  if (!cur.title) patch.title = str(r.title, 300); patch.status = cur.title || patch.title ? 'done' : 'unknown';
  if (!m.desc && (r.desc || !cur.desc)) patch.desc = str(r.desc, 2000);
  if (!m.toc && (r.toc.length || !cur.toc?.length)) patch.toc = arr(r.toc, 120, 220);
  if (!m.category && (r.category || !cur.category)) patch.category = r.category;
  if (!m.tags) patch.tags = arr(r.tags, 8, 40);
  for (const k of ['author', 'publisher', 'year', 'isbn']) if (!cur[k] && !m[k]) patch[k] = str(r[k], 160);
  patch.sources = r.sources.filter(u => /^https:\/\//.test(u));
  await save(id, patch);
}
const pickBook = (id, x) => act(async () => { await save(id, { ...chosen(x), status: 'id', dup: isDup(id, x.title, x.author) }); enqueue([id]); });

/* ---------- aggiunta ---------- */
const mb = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toLocaleString('it', { maximumFractionDigits: 1 }) + ' MB';
// "Titolo - Autore.jpg"; i nomi dati dalla fotocamera (IMG_1234, 20261231_134719...) non sono titoli
function fromName(name) {
  let n = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_/g, ' ').replace(/\s*\(\d+\)$/, '').replace(/\s+/g, ' ').trim();
  if (/^(img|dsc|dscn|pxl|mvimg|image|immagine|foto|photo|picture|whatsapp|screenshot|schermata|scan|camera|p)?[\s\-.]*(image|img)?[\s\-.]*[\d\s\-.:]*(at|alle|wa)?[\s\-.]*[\d\s\-.:]*$/i.test(n) || (n.match(/\p{L}/gu) || []).length < 3) return null;
  const p = n.split(/\s+[-–—]\s+/).map(x => x.trim()).filter(Boolean); return p.length > 1 ? { title: p.slice(0, -1).join(' - '), author: p[p.length - 1] } : { title: n, author: '' };
}
async function addFiles(files) {
  if (files.length === 1 && /\.json$/i.test(files[0].name)) return openCopy(files[0]);
  files = [...files].filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i.test(f.name));
  $('dAdd').close(); if (!files.length) return toast('Qui non ci sono foto.');
  if (!ready()) return; if (up) return toast('Sto ancora caricando le foto di prima. Riprova appena finisce.');
  const seen = new Set([...books.values()].map(b => b.file).filter(Boolean)), fp = f => `${f.name}|${f.size}`, fresh = files.filter(f => !seen.has(fp(f)) && seen.add(fp(f))), skip = files.length - fresh.length, bad = []; 
  if (!fresh.length) return toast(skip === 1 ? 'Questa foto è già nella libreria.' : 'Queste foto sono già tutte nella libreria.');
  let wasB = 0, isB = 0; up = { n: 0, tot: fresh.length }; jobBar(); let stop = '';
  for (const f of fresh) {
    try {
      const c = await Crop.load(f, SRC_MAX), quad = Crop.find(c), src = await Crop.pack(c, SRC_Q), cov = await Crop.pack(Crop.warp(c, quad, COVER_W), COVER_Q);
      const s = await put(src); const k = await put(cov), ref = col().doc();
      nm = $('useName').checked ? fromName(f.name) : null;
      await again(() => ref.set({ title: nm?.title || '', author: nm?.author || '', ...(nm ? { mine: { title: true, ...(nm.author ? { author: true } : {}) } } : {}), status: 'new', review: true, cover: k, src: s, quad: JSON.stringify(quad), file: fp(f), orig: f.size, light: cov.size, added: now() })); wasB += f.size; isB += cov.size;
      { if (!queue.length && !active.size && !halted) doneN = totN = 0; if (!halted) { queue.push(ref.id); totN++; pump(); } }
    } catch (e) { console.warn(f.name, e); if (STOP.includes(e?.code)) { stop = why(e); break; } bad.push(f.name); }
    up.n++; jobBar();
  }
  up = null; jobBar();
  toast(stop || [bad.length && `Non riesco ad aprire: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ` e altre ${bad.length - 3}` : ''}. Prova a salvarle in JPG.`, skip && `${skip} foto erano già nella libreria.`].filter(Boolean).join(' ') || `${fresh.length === 1 ? 'Foto salvata' : fresh.length + ' foto salvate'}: da ${mb(wasB)} a ${mb(isB)}.`);
}
const ready = () => { if (loaded) { navigator.storage?.persist?.().catch(() => {}); return true; } toast('La libreria non è ancora aperta. Riprova tra poco.'); return false; };
for (const i of ['fCam', 'fMany', 'fDir']) $(i).onchange = e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
$('fHand').onsubmit = async e => { e.preventDefault(); if (!ready()) return; const t = $('hT').value.trim(), isbn = $('hI').value.replace(/[\s-]/g, '').toUpperCase(); if (isbn && !Local.isbnOk(isbn)) return toast('Questo ISBN non è valido: controlla le cifre.'); if (!t && !isbn) return toast('Scrivi almeno il titolo o l’ISBN.'); try { const ref = col().doc(); await again(() => ref.set({ title: t, author: $('hA').value.trim(), isbn, status: 'id', review: true, mine: t ? { title: true } : {}, added: now() })); e.target.reset(); $('dAdd').close(); enqueue([ref.id]); toast('Libro aggiunto.'); } catch (x) { toast(why(x)); } };
addEventListener('dragover', e => { if ([...e.dataTransfer?.types || []].includes('Files')) { e.preventDefault(); document.body.classList.add('drag'); } });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drag'); if (e.dataTransfer?.files.length) addFiles(e.dataTransfer.files); });

/* ---------- scheda del libro ---------- */
const head = t => h('div', { className: 'dh' }, h('h2', {}, t), h('button', { type: 'button', onclick: () => $('dBook').close() }, 'Chiudi'));
function openBook(id) { openId = id; editing = false; drawBook(); if (!$('dBook').open) $('dBook').showModal(); $('dBook').scrollTop = 0; }
$('dBook').onclose = () => { openId = null; editing = false; };
const act = fn => async e => { const b = e.currentTarget; b.disabled = true; try { await fn(); } catch (x) { console.warn(x); toast(why(x)); } b.disabled = false; };
function drawBook() {
  const id = openId, b = books.get(id), D = $('dBook'); if (!b) { D.close(); return; } if (editing) return; const y = D.scrollTop;
  const s = stat(b), busy = active.has(id) || queue.includes(id), find = t => { cat = ''; $('q').value = t; D.close(); render(); scrollTo(0, 0); };
  const warn = (b.status !== 'done' || b.review) && h('div', { className: 'warn' }, h('p', {}, h('b', {}, s + '. '),
    b.status === 'new' ? 'La copertina non è stata ancora letta.' : b.status === 'id' ? 'Indice, tema e categoria arrivano tra poco.' : b.status === 'unknown' ? 'Non sono sicuro di che libro sia: sceglilo qui sotto, cercalo o scrivi tu il titolo.' : b.dup ? 'C’è già un libro con lo stesso titolo e autore.' : b.found === false ? 'Non sono sicuro che le informazioni trovate siano di questo libro.' : 'Dai un’occhiata a ritaglio e dati. Confermando, la foto originale viene eliminata e resta la copertina leggera.'),
    h('div', { className: 'row' }, b.status === 'done' && h('button', { type: 'button', className: 'pri', onclick: act(() => confirm1(id)) }, 'Va bene così'), (b.status === 'unknown') && h('button', { type: 'button', className: 'pri', onclick: edit }, 'Scrivi il titolo'), ['new', 'id'].includes(b.status) && !busy && h('button', { type: 'button', className: 'pri', onclick: () => { enqueue([id]); drawBook(); } }, 'Completa ora')));
  const links = (b.sources || []).filter(u => /^https:\/\//.test(u)).map(u => { let n = u; try { n = new URL(u).hostname.replace(/^www\./, ''); } catch {} return h('a', { href: u, target: '_blank', rel: 'noopener' }, n); });
  const re = h('input', { type: 'file', accept: 'image/*,.heic,.heif', hidden: true, onchange: e => e.target.files[0] && replacePhoto(id, e.target.files[0]) });
  const del = h('button', { type: 'button', className: 'red', onclick: () => { del.replaceWith(h('span', { className: 'row' }, 'Eliminare il libro?', h('button', { type: 'button', className: 'red', onclick: act(async () => { const q = queue.indexOf(id); if (q >= 0) queue.splice(q, 1); await again(() => col().doc(id).delete()); drop(b.cover); drop(b.src); D.close(); toast('Libro eliminato.'); }) }, 'Sì, elimina'), h('button', { type: 'button', onclick: drawBook }, 'No'))); } }, 'Elimina');
  const sq = h('input', { id: 'sq', value: b.read || [b.title, b.author].filter(Boolean).join(' '), 'aria-label': 'Titolo, autore o ISBN' }), res = h('div', { className: 'pick' }, (b.cands || []).map(x => cand(id, x)));
  const alt = b.status === 'unknown' || b.review && b.status === 'done' ? h('details', { open: b.status === 'unknown' }, h('summary', {}, b.status === 'unknown' ? 'Che libro è?' : 'Non è il libro giusto?'), h('div', { className: 'pick' }, res, h('form', { className: 'sq', onsubmit: async e => { e.preventDefault(); const q = sq.value.trim(); if (!q) return; res.textContent = 'Cerco…'; try { const l = await Local.search(q); res.replaceChildren(...l.length ? l.slice(0, 8).map(x => cand(id, x)) : ['Nessun risultato. Prova con meno parole, o con l’ISBN.']); } catch (x) { res.textContent = why(x); } } }, sq, h('button', { type: 'submit' }, 'Cerca')))) : null;
  const tocIn = h('input', { type: 'file', accept: 'image/*,.heic,.heif', multiple: true, hidden: true, onchange: async e => { const fs = [...e.target.files]; if (!fs.length) return; try { let t = []; for (const [i, f] of fs.entries()) { toast(`Leggo la pagina ${i + 1} di ${fs.length}…`); t.push(...await Local.readToc(f)); } if (!t.length) return toast('Non riesco a leggere questa pagina. Fotografala dritta e con buona luce.'); if (openId !== id) return; if (!editing) edit(); $('e-toc').value = [...(b.toc || []), ...t].join('\n'); $('e-toc').scrollIntoView({ block: 'center' }); toast('Indice letto. Controllalo e premi Salva.'); } catch (x) { toast(why(x)); } } });
  const tocBtns = h('div', { className: 'row', style: 'margin-top:12px' }, h('button', { type: 'button', onclick: () => tocIn.click() }, 'Fotografa l’indice'), tocIn, b.title && h('a', { className: 'btn', target: '_blank', rel: 'noopener', href: 'https://www.google.com/search?q=' + encodeURIComponent(`"${b.title}" ${b.author || ''} indice sommario capitoli`) }, 'Cercalo su Google'));
  D.replaceChildren(head('Scheda'), h('div', { className: 'db' }, warn, alt,
    h('div', { className: 'top' }, b.cover ? h('img', { src: urlOf(b.cover), alt: 'Copertina di ' + title(b) }) : h('div', { className: 'no' }, title(b)),
      h('div', {}, h('h2', {}, title(b)), b.subtitle && h('p', { className: 'by' }, b.subtitle), b.author && h('p', { className: 'by' }, b.author), h('p', { className: 'meta' }, [b.publisher, b.year, b.isbn && 'ISBN ' + b.isbn].filter(Boolean).join(' · ')),
        h('div', { className: 'tags' }, h('button', { type: 'button', className: 'c', onclick: () => { cat = catOf(b); $('q').value = ''; D.close(); render(); } }, catOf(b)), (b.tags || []).map(t => h('button', { type: 'button', onclick: () => find(t) }, t))))),
    h('section', {}, h('h3', {}, 'Tema'), h('p', { className: 'txt' }, b.desc || (b.status === 'done' ? 'Nessuna descrizione trovata.' : 'Non ancora cercato.'))),
    h('section', {}, h('h3', {}, 'Indice'), b.toc?.length ? h('ol', { className: 'toc' }, b.toc.map(t => h('li', {}, t))) : h('p', { className: 'txt' }, b.status === 'done' ? 'Nei cataloghi non c’è l’indice di questo libro. Fotografa la pagina dell’indice e lo trascrivo.' : 'Non ancora cercato.'), !b.toc?.length && tocBtns),
    b.notes && h('section', {}, h('h3', {}, 'Note'), h('p', { className: 'txt' }, b.notes)),
    b.status === 'done' && (links.length ? h('p', { className: 'src' }, 'Fonti: ', links.flatMap(l => [l, ' '])) : null),
    h('div', { className: 'row acts' }, h('button', { type: 'button', className: 'pri', onclick: edit }, 'Modifica'), b.src && h('button', { type: 'button', onclick: act(() => openCrop(id)) }, 'Ritaglio'), h('button', { type: 'button', onclick: () => re.click() }, b.cover ? 'Cambia foto' : 'Aggiungi foto'), re, b.title && !busy && b.status === 'done' && h('button', { type: 'button', onclick: act(async () => { await save(id, { status: 'id' }); enqueue([id]); }) }, 'Cerca di nuovo sul web'), del)));
  D.scrollTop = y;
}
const cand = (id, x) => h('button', { type: 'button', className: 'cd', onclick: pickBook(id, x) }, h('span', {}, x.title, h('small', {}, [x.author, x.year].filter(Boolean).join(' · '))));
async function confirm1(id) { const b = books.get(id); await save(id, { review: false, dup: false, src: null, cands: [] }); drop(b.src); }
function edit() { editing = true; drawEdit(); }
const EF = [['title', 'Titolo'], ['author', 'Autore'], ['category', 'Categoria'], ['publisher', 'Editore'], ['year', 'Anno'], ['isbn', 'ISBN']];
function drawEdit(vals) {
  const id = openId, b = books.get(id), v = vals || { ...Object.fromEntries(EF.map(([k]) => [k, b[k] || ''])), tags: (b.tags || []).join(', '), desc: b.desc || '', toc: (b.toc || []).join('\n'), notes: b.notes || '' };
  const inp = (k, l) => h('label', { className: 'f' }, l, h('input', { id: 'e-' + k, value: v[k], maxLength: 300, list: k === 'category' ? 'catList' : null })), area = (k, l, r) => h('label', { className: 'f' }, l, h('textarea', { id: 'e-' + k, rows: r, value: v[k], maxLength: 20000 }));
  const back = () => { editing = false; drawBook(); };
  const form = h('form', { className: 'db', onsubmit: async e => {
    e.preventDefault(); const g = k => $('e-' + k).value.trim(), n = { ...Object.fromEntries(EF.map(([k]) => [k, g(k)])), tags: [...new Set(g('tags').split(',').map(s => s.trim()).filter(Boolean))], desc: g('desc'), toc: g('toc').split('\n').map(s => s.trim()).filter(Boolean), notes: g('notes') };
    if (n.category === NOCAT) n.category = '';
    const patch = {}, mine = {}; for (const k in n) if (JSON.stringify(n[k]) !== JSON.stringify(b[k] ?? (Array.isArray(n[k]) ? [] : ''))) { patch[k] = n[k]; mine[k === 'author' ? 'title' : k] = true; if (k === 'author') mine.author = true; }
    if (!Object.keys(patch).length) return back(); patch.mine = mine; const go = b.status === 'unknown' && n.title; if (go) patch.status = 'id';
    const sb = e.submitter; if (sb) sb.disabled = true; try { await save(id, patch); back(); if (go) enqueue([id]); toast('Modifiche salvate.'); } catch (x) { if (sb) sb.disabled = false; toast(why(x)); }
  } }, h('div', { className: 'two' }, EF.map(([k, l]) => inp(k, l))), inp('tags', 'Argomenti, separati da virgola'), area('desc', 'Tema', 5), area('toc', 'Indice, una voce per riga', 10), area('notes', 'Note tue (dove si trova, a chi l’hai prestato…)', 3), h('div', { className: 'row' }, h('button', { type: 'submit', className: 'pri' }, 'Salva'), h('button', { type: 'button', onclick: back }, 'Annulla')));
  $('dBook').replaceChildren(head('Modifica'), form); $('dBook').scrollTop = 0;
}
async function replacePhoto(id, f) {
  if (!ready()) return; toast('Ritaglio la nuova foto…');
  try { const b = books.get(id), c = await Crop.load(f, SRC_MAX), quad = Crop.find(c), src = await Crop.pack(c, SRC_Q), s = await put(src); const k = await put(await Crop.pack(Crop.warp(c, quad, COVER_W), COVER_Q)); await save(id, { src: s, cover: k, quad: JSON.stringify(quad), review: true, mine: { crop: false }, ...(b.title ? {} : { status: 'new' }) }); drop(b.cover); drop(b.src); if (b.title) openCrop(id); else enqueue([id]); } catch (e) { toast(STOP.includes(e?.code) ? why(e) : 'Non riesco ad aprire questa foto. Prova con un JPG.'); }
}

/* ---------- ritaglio a mano ---------- */
let cr = null;
async function openCrop(id) {
  const b = books.get(id), c = await Crop.load(await photo(b), SRC_MAX); let quad; try { quad = JSON.parse(b.quad); } catch {} if (!Crop.valid(quad)) quad = Crop.find(c);
  cr = { id, c, quad }; const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), pg = document.createElementNS(ns, 'polygon'); svg.setAttribute('viewBox', '0 0 1 1'); svg.setAttribute('preserveAspectRatio', 'none');
  for (const [k, v] of Object.entries({ fill: '#f7c60030', stroke: '#f7c600', 'stroke-width': 3, 'vector-effect': 'non-scaling-stroke' })) pg.setAttribute(k, v); svg.append(pg); cr.pg = pg;
  cr.pts = [0, 1, 2, 3].map(i => { const p = h('button', { type: 'button', 'aria-label': ['Alto sinistra', 'Alto destra', 'Basso destra', 'Basso sinistra'][i] });
    const to = (x, y) => { const q = cr.quad.map(a => a.slice()); q[i] = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]; if (Crop.valid(q)) { cr.quad = q; drawCrop(); } };
    p.onpointerdown = e => { e.preventDefault(); p.setPointerCapture(e.pointerId); p.focus(); }; p.onpointermove = e => { if (!p.hasPointerCapture(e.pointerId)) return; const r = c.getBoundingClientRect(); to((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); };
    p.onkeydown = e => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (d) { e.preventDefault(); const [x, y] = cr.quad[i]; to(x + d[0] * .004, y + d[1] * .004); } }; return p; });
  $('stage').replaceChildren(c, svg, ...cr.pts); drawCrop(); if (!$('dCrop').open) $('dCrop').showModal();
}
let cf; function drawCrop() { cr.pg.setAttribute('points', cr.quad.map(p => p.join()).join(' ')); cr.pts.forEach((p, i) => { p.style.left = cr.quad[i][0] * 100 + '%'; p.style.top = cr.quad[i][1] * 100 + '%'; }); clearTimeout(cf); cf = setTimeout(() => { if (!cr) return; const o = Crop.warp(cr.c, cr.quad, 110), t = $('cropOut'); t.width = o.width; t.height = o.height; t.getContext('2d').drawImage(o, 0, 0); }, 60); }
$('cRot').onclick = () => { cr.quad = [3, 0, 1, 2].map(i => cr.quad[i]); drawCrop(); };
$('cAuto').onclick = () => { const q = Crop.find(cr.c, cr.quad); cr.quad = q; drawCrop(); };
$('cSave').onclick = act(async () => { const { id, c, quad } = cr, old = books.get(id)?.cover, cv = await Crop.pack(Crop.warp(c, quad, COVER_W), COVER_Q), urlSize = cv.size, k = await put(cv); await save(id, { cover: k, light: urlSize, quad: JSON.stringify(quad), mine: { crop: true } }); drop(old); $('dCrop').close(); toast('Ritaglio salvato.'); });
$('dCrop').onclose = () => { cr = null; };

/* ---------- altro ---------- */
function drawCats() {
  $('cats').replaceChildren(...counts().filter(c => c[0] !== NOCAT).map(([c, n], i) => { const f = h('input', { id: 'cat-' + i, value: c, maxLength: 60, 'aria-label': 'Nome della categoria ' + c }); return h('form', { className: 'cat', onsubmit: async e => {
    e.preventDefault(); const v = f.value.trim(), s = e.submitter; if (v === c) return; const ids = [...books].filter(([, b]) => b.category === c).map(x => x[0]); if (s) s.disabled = true;
    try { for (const id of ids) await save(id, { category: v, mine: { category: true } }); toast(v ? `Categoria aggiornata in ${ids.length} ${ids.length === 1 ? 'libro' : 'libri'}.` : 'Categoria tolta.'); setTimeout(drawCats, 300); } catch (x) { toast(why(x)); if (s) s.disabled = false; }
  } }, f, h('span', {}, String(n)), h('button', { type: 'submit' }, 'Salva')); }));
}
$('menuB').onclick = async () => { drawCats(); $('space').textContent = ''; $('okAll').hidden = ![...books.values()].some(b => b.review && b.status === 'done'); $('dMenu').showModal(); { const n = noToc().length; $('tocAll').hidden = !n; $('tocAll').textContent = n === 1 ? 'Cerca l’indice mancante' : `Cerca gli indici mancanti (${n})`; } $('gk').value = Local.key(); ghView(); lightView(); try { const u = await navigator.storage.estimate(); $('space').textContent = `Spazio usato su questo dispositivo: ${(u.usage / 1048576).toLocaleString('it', { maximumFractionDigits: 1 })} MB.`; } catch {} };
$('tocAll').onclick = () => { const l = noToc(); l.forEach(i => extra.add(i)); enqueue(l); $('dMenu').close(); toast('Cerco gli indici nei cataloghi. Tieni aperta l’app: servono alcuni secondi per libro.'); };
$('okAll').onclick = act(async () => { let n = 0; for (const [id, b] of [...books]) if (b.review && b.status === 'done') { await confirm1(id); n++; } $('okAll').hidden = true; toast(`${n} ${n === 1 ? 'libro confermato' : 'libri confermati'}.`); });
$('csv').onclick = act(async () => { const q = s => { s = String(s ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; }, rows = [...books.values()].sort((a, b) => coll.compare(title(a), title(b))).map(b => [b.title, b.author, catOf(b), b.publisher, b.year, b.isbn, (b.tags || []).join(', '), b.desc, (b.toc || []).join(' | '), b.notes].map(q).join(';')); Local.saveFile('La mia libreria.csv', new Blob(['\ufeff' + ['Titolo;Autore;Categoria;Editore;Anno;ISBN;Argomenti;Tema;Indice;Note', ...rows].join('\r\n')], { type: 'text/csv' })); });
$('bkOut').onclick = act(async () => { Local.saveFile('Libreria ' + new Date().toLocaleDateString('sv') + '.json', await Local.backup()); mem.set('lib-bk', now()); toast('Copia salvata nei Download.'); });
$('bkIn').onchange = $('bkIn2').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openCopy(f); };
async function openCopy(f) { queue.length = 0; toast('Apro il file. Aspetta qualche secondo…'); try { const r = await Local.restore(f); $('dMenu').close(); cat = ''; $('q').value = ''; render(); scrollTo(0, 0); toast(r.add + r.upd ? `${r.add} libri aggiunti, ${r.upd} aggiornati${r.rep ? `, ${r.rep} foto grezze sostituite` : ''}.` : 'Era già tutto aggiornato.'); } catch (x) { toast(why(x)); } }
$('wipe').onclick = () => { $('wipe').hidden = true; $('wipeQ').hidden = false; }; $('wipeN').onclick = () => { $('wipe').hidden = false; $('wipeQ').hidden = true; };
$('wipeY').onclick = act(async () => { queue.length = 0; halted = ''; await Folder.stop(); GitSync.disconnect(); $('sync').hidden = true; await Local.wipe(); $('wipeN').click(); $('dMenu').close(); scrollTo(0, 0); toast('Libreria svuotata.'); });
const lightView = () => { const l = [...books.values()].filter(b => b.orig && b.light), a = l.reduce((s, b) => s + b.orig, 0), z = l.reduce((s, b) => s + b.light, 0), w = [...books.values()].filter(b => b.src).length; $('light').textContent = l.length ? `Le tue foto pesavano ${mb(a)}, le copertine nell'app ${mb(z)}.` : ''; $('safe').textContent = !l.length ? '' : (Folder.on() || GitSync.on() ? 'Le foto originali non servono più: puoi cancellarle.' : 'L’app non usa più le foto originali. Prima di cancellarle, però, attiva la cartella sul PC o GitHub, oppure salva una copia.') + (w ? ` Conviene prima controllare il ritaglio ${w === 1 ? 'del libro ancora da confermare' : `dei ${w} libri ancora da confermare`}.` : ''); };
const dirShow = (s, name, r) => { lightView(); const on = s !== 'off'; $('dirOn').hidden = !on; $('dirPick').hidden = on; $('dirAsk').hidden = s !== 'ask'; $('dirS').textContent = { ok: `Cartella “${name}” aggiornata: ${r?.tot === 1 ? '1 copertina' : (r?.tot ?? 0) + ' copertine'}.`, ask: `Il browser chiede di nuovo il permesso per la cartella “${name}”. Premi “Aggiorna ora”.`, err: `Non riesco a scrivere nella cartella “${name}”. Forse è stata spostata: sceglila di nuovo.`, wait: 'Controllo la cartella…' }[s] || ''; };
$('dirBox').hidden = !Folder.can;
$('dirPick').onclick = $('dirNew').onclick = async () => { try { const r = await Folder.choose(); if (r) toast(`${r.tot} copertine salvate nella cartella.`); } catch (e) { if (e?.name !== 'AbortError') { console.warn(e); toast('Non posso usare questa cartella. Scegline un’altra, per esempio dentro Documenti.'); } } };
$('dirNow').onclick = $('dirAsk').onclick = async () => { const r = await Folder.run(true); if (r) toast('Cartella aggiornata.'); };
$('dirOff').onclick = async () => { await Folder.stop(); toast('Non aggiorno più la cartella. I file già salvati restano lì.'); };
const ghView = () => { const o = GitSync.on(); $('ghOn').hidden = !o; $('ghF').hidden = o; lightView(); $('ghR').value = GitSync.cfg().repo; $('ghName').textContent = GitSync.cfg().repo; $('only').hidden = o; };
const ghShow = (s, m) => { $('sync').hidden = false; $('sync').textContent = { run: 'Sincronizzo…', ok: 'Sincronizzato', err: 'Non sincronizzato' }[s]; $('ghS').textContent = s === 'err' ? m : s === 'ok' ? 'Ultima sincronizzazione: ' + new Date().toLocaleTimeString('it', { hour: '2-digit', minute: '2-digit' }) : 'Sincronizzo…'; };
$('ghF').onsubmit = async e => { e.preventDefault(); const b = e.submitter; if (b) b.disabled = true; try { await GitSync.connect($('ghR').value, $('ghT').value); $('ghT').value = ''; ghView(); toast('Collegato. Sincronizzo i libri…'); const r = await GitSync.sync(); drawCats(); toast(`Fatto: ${r.sent} libri inviati, ${r.got} ricevuti.`); } catch (x) { toast(GitSync.why(x)); } if (b) b.disabled = false; };
$('ghNow').onclick = async () => { try { const r = await GitSync.sync(); drawCats(); toast(r.sent || r.got ? `${r.sent} libri inviati, ${r.got} ricevuti.` : 'Era già tutto aggiornato.'); } catch (x) { toast(GitSync.why(x)); } };
$('ghOff').onclick = () => { GitSync.disconnect(); $('sync').hidden = true; ghView(); toast('Scollegato. I libri restano qui e su GitHub.'); };
$('gkF').onsubmit = async e => { e.preventDefault(); const k = $('gk').value.trim(); if (!k) { mem.set('lib-gkey', ''); return toast('Chiave tolta.'); } const ok = await Local.testKey(k); if (ok === false) return toast('Google non accetta questa chiave. Controlla di aver attivato “Books API”.'); mem.set('lib-gkey', k); toast(ok ? 'Chiave salvata: funziona.' : 'Chiave salvata, ma non riesco a provarla adesso.'); };
$('hCode').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; toast('Leggo il codice…'); try { const c = await Local.readIsbn(f); if (c) { $('hI').value = c; toast('ISBN letto: ' + c); } else toast('Non riesco a leggere il codice. Avvicinati, oppure scrivi le cifre.'); } catch (x) { toast(why(x)); } };
const openAdd = () => $('dAdd').showModal(); $('addB').onclick = $('addB2').onclick = openAdd;
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d && d.id === 'dMenu') d.close(); }));
if (matchMedia('(pointer:coarse)').matches) $('pDir').hidden = true; else $('pCam').hidden = true;
$('sort').value = mem.get('lib-sort') || 'cat'; $('view').value = mem.get('lib-view') || 'grid';
$('useName').checked = mem.get('lib-name') !== '0'; $('useName').onchange = () => mem.set('lib-name', $('useName').checked ? '1' : '0');
for (const k of ['sort', 'view']) $(k).onchange = () => { mem.set('lib-' + k, $(k).value); render(); };
let qt; $('q').oninput = () => { clearTimeout(qt); qt = setTimeout(render, 120); };
const SP = ['#c4122f', '#fff', '#1d5fa8', '#17140a', '#2f8f6b', '#fff', '#e8622c', '#17140a', '#7a4fa0', '#c4122f', '#fff', '#1d5fa8', '#e8622c', '#17140a', '#2f8f6b', '#fff'];
$('shelf').replaceChildren(...SP.map((c, i) => { const e = h('i'); e.style.cssText = `background:${c};height:${62 + (i * 37) % 36}%;flex-grow:${1 + (i * 7) % 5 * .3}`; return e; }));


/* ---------- avvio ---------- */
let prompt1; addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt1 = e; $('inst').hidden = false; }); $('inst').onclick = () => { prompt1?.prompt(); prompt1 = null; $('inst').hidden = true; };
if (location.protocol === 'https:' && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
col().onSnapshot(s => {
  const m = new Map(); for (const d of s.docs) m.set(d.id, d.data());
  const was = openId && books.get(openId); books = m; if (!loaded) { Local.onChange(() => { GitSync.later(); Folder.later(); }); Local.onPull(Folder.later); setTimeout(() => { GitSync.start(ghShow); Folder.start(dirShow); }); } loaded = true; soon(); if (openId && !editing && books.get(openId) !== was) drawBook();
}, e => { console.warn(e); $('none').hidden = false; $('none').textContent = 'Il browser non permette di salvare i dati qui. Esci dalla navigazione in incognito, o usa Chrome o Edge.'; });
}
