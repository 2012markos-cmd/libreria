// Sincronizzazione facoltativa: i libri stanno in un repository GitHub privato dell'utente.
// books.json = tutti i dati; covers/<id>.txt = una copertina per file (immagine in base64).
const GitSync = (() => {
  const get = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} };
  const cfg = () => ({ repo: get('lib-gh-repo'), token: get('lib-gh-token') }), on = () => !!(cfg().repo && cfg().token);
  const ID = /^[\w-]{8,64}$/, okRepo = r => /^[\w.-]+\/[\w.-]+$/.test(r);
  async function api(path, { method = 'GET', body, raw, c = cfg(), miss } = {}) {
    let r; try { r = await fetch(`https://api.github.com/repos/${c.repo}${path}`, { method, cache: 'no-store', headers: { Authorization: 'Bearer ' + c.token, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, body: body && JSON.stringify(body) }); } catch { throw { code: 'net' }; }
    if (r.ok) return raw ? r.text() : r.json(); if (miss?.includes(r.status)) return null;
    throw { code: r.status === 401 ? 'token' : r.status === 429 || (r.status === 403 && (r.headers.get('retry-after') || r.headers.get('x-ratelimit-remaining') === '0')) ? 'limit' : r.status === 403 ? 'perm' : r.status === 404 ? 'repo' : r.status === 409 || r.status === 422 ? 'conflict' : 'net', status: r.status };
  }
  const MSG = { net: 'GitHub non risponde. Riprovo più tardi.', token: 'La chiave di GitHub non è valida o è scaduta: creane una nuova.', perm: 'La chiave non può scrivere nel repository: serve il permesso Contents, Read and write.', repo: 'Non trovo il repository. Controlla il nome e che la chiave sia abilitata proprio per quello.', limit: 'GitHub chiede una pausa. Riprovo più tardi.', public: 'Questo repository è pubblico: chiunque vedrebbe i tuoi libri. Usane uno privato.', conflict: 'L’altro dispositivo stava salvando. Riprovo tra poco.', format: 'Il file books.json nel repository non è di questa app.' };
  const why = e => MSG[e?.code] || 'La sincronizzazione non è riuscita. Riprovo più tardi.';
  async function check(c) { if (!okRepo(c.repo)) throw { code: 'repo' }; const r = await api('', { c }); if (!r.private) throw { code: 'public' }; return r.default_branch || 'main'; }
  async function connect(repo, token) { const c = { repo: repo.trim().replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/?$/, ''), token: token.trim() }; await check(c); set('lib-gh-repo', c.repo); set('lib-gh-token', c.token); }
  const disconnect = () => { set('lib-gh-repo'); set('lib-gh-token'); };
  const remoteForm = b => { const o = { ...b }; delete o.src; delete o.quad; delete o.cands; delete o.read; return o; }, pending = b => b.status === 'new' || b.status === 'id';
  async function once() {
    const br = await check(cfg()); let ref = await api(`/git/ref/heads/${br}`, { miss: [404, 409] });
    if (!ref) { await api('/contents/README.md', { method: 'PUT', body: { message: 'Prepara la libreria', content: btoa('Dati dell\'app La mia libreria. Non modificare a mano.\n') } }); ref = await api(`/git/ref/heads/${br}`); }
    const head = ref.object.sha, base = (await api(`/git/commits/${head}`)).tree.sha, tree = (await api(`/git/trees/${base}?recursive=1`)).tree, bj = tree.find(t => t.path === 'books.json'), covers = new Map(tree.filter(t => /^covers\/[\w-]+\.txt$/.test(t.path)).map(t => [t.path.slice(7, -4), t.sha]));
    let remote = {}; if (bj) { let j; try { j = JSON.parse(await api(`/git/blobs/${bj.sha}`, { raw: true })); } catch (e) { if (e?.code) throw e; } if (j?.app !== 'la-mia-libreria' || !j.books || typeof j.books !== 'object') throw { code: 'format' }; remote = j.books; }
    // da GitHub a qui
    const local = Local.all(), todo = Object.entries(remote).filter(([id, b]) => ID.test(id) && b && typeof b === 'object' && (Number(b.mod) || 0) > (local.get(id)?.mod || 0) && !(b.del && !local.has(id))); let got = 0, i = 0;
    await Promise.all([0, 1, 2, 3].map(async () => { while (i < todo.length) { const [id, b] = todo[i++]; let blob; if (b.cover && !b.del) { if (!ID.test(b.cover)) delete b.cover; else if (!await Local.assets.get(b.cover) && covers.has(b.cover)) blob = Local.toBlob(await api(`/git/blobs/${covers.get(b.cover)}`, { raw: true })); } if (await Local.accept(id, b, blob)) got++; } }));
    if (got) Local.refresh();
    // da qui a GitHub
    const now = Local.all(), out = { ...remote }, files = []; let changed = 0;
    for (const [id, b] of now) if (!pending(b) && (b.mod || 0) > (Number(remote[id]?.mod) || 0) && (remote[id] || !b.del)) { out[id] = remoteForm(b); changed++; }
    const used = new Set(Object.values(out).filter(b => !b.del && b.cover).map(b => b.cover));
    for (const c of used) if (!covers.has(c)) { const b = await Local.assets.get(c); if (b) files.push({ path: `covers/${c}.txt`, content: await Local.b64(b) }); }
    if (!changed && !files.length) return { got, sent: 0 };
    const gone = changed ? [...covers.keys()].filter(c => !used.has(c)).map(c => ({ path: `covers/${c}.txt`, sha: null })) : [];
    const put = async (bt, list) => (await api('/git/trees', { method: 'POST', body: { base_tree: bt, tree: list.map(f => ({ mode: '100644', type: 'blob', ...f })) } })).sha;
    let t = base; for (let k = 0; k < files.length; k += 60) t = await put(t, files.slice(k, k + 60));
    t = await put(t, [{ path: 'books.json', content: JSON.stringify({ app: 'la-mia-libreria', v: 1, books: out }, null, 1) }, ...gone]);
    const cm = await api('/git/commits', { method: 'POST', body: { message: `Libreria: ${changed} ${changed === 1 ? 'modifica' : 'modifiche'}`, tree: t, parents: [head] } });
    await api(`/git/refs/heads/${br}`, { method: 'PATCH', body: { sha: cm.sha, force: false } }); return { got, sent: changed };
  }
  let running = null, again = false, tm, last = 0, show = () => {};
  function sync() { // una alla volta; se l'altro dispositivo ha salvato nel frattempo, ricomincia dai suoi dati
    if (!on()) return Promise.resolve(null); if (running) { again = true; return running; }
    show('run'); running = (async () => { for (let k = 0; ; k++) try { return await once(); } catch (e) { if (e?.code !== 'conflict' || k > 2) throw e; await new Promise(r => setTimeout(r, 800 + Math.random() * 1500)); } })();
    return running.then(r => { show('ok'); return r; }, e => { console.warn('sync', e); show('err', why(e)); throw e; }).finally(() => { running = null; last = Date.now(); if (again) { again = false; later(3000); } });
  }
  const quiet = () => sync().catch(() => {}), later = (ms = 6000) => { clearTimeout(tm); if (on()) tm = setTimeout(quiet, ms); };
  function start(f) { show = f; if (!on()) return; quiet(); }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > 30000) later(200); });
  addEventListener('online', () => later(500)); setInterval(() => { if (!document.hidden && Date.now() - last > 120000) later(0); }, 30000);
  return { on, cfg, connect, disconnect, sync, later, start, why };
})();
