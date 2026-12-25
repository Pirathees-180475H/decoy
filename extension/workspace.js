(async () => {
  const D = Decoy, $ = (id) => document.getElementById(id);
  let s = await D.load(), view = 'rules', tab = 'Response', q = '', lq = '', log = [], errors = {}, sites = [], secrets = false, curlText = '', drag = null;
  let sel = D.current(s).rules[0]?.id, undo = null, timer = 0, mine = '', toastTimer = 0;
  const scene = () => D.current(s), cur = () => scene().rules.find((r) => r.id === sel);

  // Saving: typing is batched, and leaving the page saves at once.
  const flush = () => { if (!timer) return; clearTimeout(timer); timer = 0; mine = JSON.stringify(s.scenes) + s.scene + s.on + s.rec; return chrome.storage.local.set(s).catch((e) => toast('Couldn’t save: ' + e.message)); };
  const save = (now) => { clearTimeout(timer); timer = setTimeout(flush, 250); if (now) flush(); };
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  function toast(text, label, act) {
    clearTimeout(toastTimer);
    $('toast').replaceChildren(el('span', { style: 'padding-right:10px' }, text), act ? el('button', { class: 'b p', onclick: () => { $('toast').hidden = true; act(); } }, label) : '');
    $('toast').hidden = false; toastTimer = setTimeout(() => ($('toast').hidden = true), act ? 10000 : 5000);
  }
  const change = () => { save(true); draw(); };
  // Before removing anything, remember everything.
  const withUndo = (text, fn) => { const old = structuredClone(s), was = sel; fn(); change(); toast(text, 'Undo', () => { s = old; sel = was; change(); }); };

  function add(rule, note) {
    scene().rules.unshift(rule); sel = rule.id; view = 'rules'; tab = 'Response'; q = ''; change();
    if (!rule.url) $('url')?.focus();
    if (note) toast(note);
  }
  const opts = (list, val) => list.map((x) => { const [v, t] = Array.isArray(x) ? x : [x, x]; return el('option', { value: v, selected: String(v) === String(val) }, t); });
  const chips = (list, val, go) => list.map((x) => { const [v, t] = Array.isArray(x) ? x : [x, x]; return el('button', { class: 'c' + (v === val ? ' on' : ''), 'aria-pressed': String(v === val), 'data-k': 'chip' + v, onclick: () => go(v) }, t); });

  function drawTop() {
    const n = scene().rules.filter((r) => r.on).length;
    const nav = (v, t) => el('button', { class: 'n' + (view === v ? ' on' : ''), 'aria-current': view === v ? 'page' : null, 'data-k': 'nav' + v, onclick: () => { view = v; draw(); } }, t);
    $('top').replaceChildren(el('div', { class: 'logo' }, logo(38), 'Decoy'), el('nav', { class: 'row', style: 'gap:4px' }, nav('rules', 'Mocks'), nav('live', 'Live requests'), nav('import', 'Import'), nav('sites', 'Sites')),
      el('div', { class: 'right' }, !s.on ? 'All mocks off' : n === 1 ? '1 mock on' : n + ' mocks on', sw(s.on, 'Turn all mocks on or off', () => { s.on = !s.on; change(); })));
  }

  function sceneMenu(e) {
    const v = e.target.value, name = (t, d) => (prompt(t, d) || '').trim().slice(0, 60);
    if (v[0] !== '+') { s.scene = v; sel = scene().rules[0]?.id; return change(); }
    if (v === '+new' || v === '+copy') {
      const n = name('Name for the new scenario', v === '+copy' ? scene().name + ' copy' : '');
      if (n) { const x = D.scene({ name: n, rules: v === '+copy' ? scene().rules.map((r) => ({ ...structuredClone(r), id: '' })) : [] }); s.scenes.push(x); s.scene = x.id; sel = x.rules[0]?.id; }
    }
    if (v === '+name') { const n = name('New name', scene().name); if (n) scene().name = n; }
    if (v === '+del') return withUndo('Scenario deleted', () => { s.scenes = s.scenes.filter((x) => x.id !== s.scene); if (!s.scenes.length) s.scenes.push(D.scene({ name: 'My mocks' })); s.scene = s.scenes[0].id; sel = scene().rules[0]?.id; });
    change();
  }

  function drawList() {
    const box = $('list'); if (!box) return;
    const rules = scene().rules, shown = rules.filter((r) => (r.name + ' ' + D.line(r)).toLowerCase().includes(q.toLowerCase()));
    const move = (r, to) => { const i = rules.indexOf(r); if (i < 0 || to < 0 || to >= rules.length) return; rules.splice(i, 1); rules.splice(to, 0, r); change(); };
    box.replaceChildren(...shown.map((r) => el('div', {
      class: 'item' + (r.id === sel ? ' on' : ''), draggable: 'true',
      ondragstart: (e) => { drag = r; e.dataTransfer.effectAllowed = 'move'; }, ondragend: () => { drag = null; },
      ondragover: (e) => { if (drag && drag !== r) { e.preventDefault(); e.currentTarget.classList.add('over'); } }, ondragleave: (e) => e.currentTarget.classList.remove('over'),
      ondrop: (e) => { e.preventDefault(); if (drag) move(drag, rules.indexOf(r)); }
    }, el('button', { 'aria-pressed': String(r.id === sel), 'data-k': 'item' + r.id, title: 'Drag, or press Alt and an arrow key, to change the order', onclick: () => { sel = r.id; draw(); }, onkeydown: (e) => { if (e.altKey && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); move(r, rules.indexOf(r) + (e.key === 'ArrowUp' ? -1 : 1)); } } }, el('b', null, r.name || 'Untitled'), el('small', { class: 'm' }, D.line(r))),
    sw(r.on, 'Turn ' + r.name + ' on or off', () => { r.on = !r.on; change(); }))),
    ...(shown.length ? [] : [el('p', null, rules.length ? 'No mocks match your search.' : 'No mocks yet. Add one, or pick a real request under Live requests.')]));
  }

  function jsonNote(text, blank) {
    if (!text.trim() && blank) return 'Fields to change. The rest stays real.';
    try { JSON.parse(text.replace(/\{\{[^}"]*\}\}/g, '0')); return blank ? 'JSON fields to change, valid' : 'JSON body, valid'; } catch (e) { return 'JSON has a mistake: ' + e.message.replace(/ in JSON.*$| \(line.*$/, ''); }
  }
  // Refreshes only the parts that follow typing, so the cursor never jumps.
  let noteText = () => '';
  async function soft() {
    const r = cur(); if (!r) return;
    drawList();
    if ($('sum')) $('sum').textContent = D.summary(r);
    if ($('bodynote')) $('bodynote').textContent = noteText();
    const box = $('warn'); if (!box) return;
    const out = [], hasHead = r.req.length || r.res.length;
    if (errors[r.id]) out.push(el('div', { class: 'warn' }, 'The browser refused this mock: ' + errors[r.id]));
    if (!D.valid(r) && r.action === 'redirect') { const t = r.to.trim() + '/a'; if (new RegExp(D.re(r)).test(t) && D.redirectUrl(r, t) !== t) out.push(el('div', { class: 'warn' }, 'This redirect would match its own target and could loop. Make the address more specific.')); }
    if (r.action === 'mock' && r.req.length) out.push(el('div', { class: 'warn' }, 'A mocked reply never reaches the server, so its request headers are not sent.', el('button', { class: 'b', onclick: () => { r.action = 'edit'; change(); } }, 'Use the real server')));
    const m = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,}|localhost|\d+\.\d+\.\d+\.\d+)(?::\d+)?(?:[/?]|$)/i.exec(r.url.trim());
    const need = [];
    if (m && r.how !== 'regex' && r.action !== 'mock' && r.action !== 'block' && (hasHead || r.action === 'redirect')) need.push(m[1]);
    if (r.action === 'redirect' && hasHead) try { need.push(new URL(r.to).hostname); } catch { /* shown in the summary */ }
    for (const h of new Set(need)) if (!await D.hasSite(h)) out.push(el('div', { class: 'warn' }, 'Decoy needs access to ' + h + ' to change its requests.', el('button', { class: 'b', onclick: async () => { await D.askSite(h); soft(); } }, 'Allow ' + h)));
    if (cur() === r) box.replaceChildren(...out);
  }

  function codeBox(text, set, note, canTidy) {
    noteText = note;
    const area = el('textarea', { class: 'm body', id: 'body', spellcheck: 'false', value: text, oninput: (e) => { set(e.target.value); save(); soft(); } });
    const put = (v) => { set(v); area.value = v; save(); soft(); };
    return el('div', { class: 'code' }, el('div', { class: 'bar' }, el('label', { for: 'body', id: 'bodynote' }, note()),
      el('select', { 'aria-label': 'Insert fake data', onchange: (e) => { const v = e.target.value; e.target.value = ''; if (!v) return; const at = area.selectionStart, add = '{{' + v + '}}'; put(area.value.slice(0, at) + add + area.value.slice(area.selectionEnd)); area.focus(); area.selectionStart = area.selectionEnd = at + add.length; } }, opts([['', 'Insert fake data'], ['name', 'Full name'], ['email', 'Email'], ['uuid', 'Unique ID'], ['date', 'Date'], ['number', 'Number'], ['query.page', 'From the request query']], '')),
      canTidy ? el('button', { onclick: () => { try { put(JSON.stringify(JSON.parse(area.value), null, 2)); } catch { toast('Fix the JSON mistake first.'); } } }, 'Tidy up') : ''), area);
  }
  const statusBox = (val, set, keep) => {
    const custom = val !== 'keep' && !(val in D.STATUS);
    return el('label', { class: 'lab', style: 'flex:0 0 220px' }, 'Status', el('select', { class: 'f', id: 'status', onchange: (e) => { let v = e.target.value; if (v === 'other') { v = Number(prompt('Status code, 200 to 599')); if (!(Number.isInteger(v) && v >= 200 && v <= 599)) return draw(); } set(v === 'keep' ? v : Number(v)); change(); } },
      opts([...(keep ? [['keep', 'Keep the real one']] : []), ...Object.entries(D.STATUS).map(([k, v]) => [k, k + ' ' + v]), ...(custom ? [[val, String(val)]] : []), ['other', 'Other code…']], val)));
  };

  const TAB = {
    Response(r) {
      const top = el('div', { class: 'row' }, chips([['mock', 'Mock the reply'], ['edit', 'Edit the real reply'], ['redirect', 'Redirect'], ['block', 'Block']], r.action, (v) => { r.action = v; change(); }));
      if (r.action === 'block') return [top, el('p', { class: 'big' }, 'The request never leaves the browser. The page sees it as failed.')];
      if (r.action === 'redirect') return [top, el('label', { class: 'lab' }, 'Send the request here instead', el('input', { class: 'f m', id: 'to', placeholder: 'http://localhost:3000/api', value: r.to, oninput: (e) => { r.to = e.target.value; save(); soft(); } })),
        el('p', { class: 'soft' }, r.how === 'wildcard' || r.how === 'regex' ? 'Use $1, $2 and so on to reuse the parts matched by * or by brackets in the regex.' : 'Whatever comes after the matched address is added to the end.'),
        el('p', { class: 'soft' }, 'If the page is blocked by CORS after redirecting, add the Allow CORS header under Headers.')];
      if (r.action === 'edit') return [top, el('div', { class: 'row', style: 'align-items:end;gap:12px' }, statusBox(r.edit.status, (v) => (r.edit.status = v), true), el('div', null, el('div', { class: 'lab', style: 'margin-bottom:6px' }, 'Body'), el('div', { class: 'row' }, chips([['Keep', 'Keep the real one'], ['JSON', 'Change some JSON fields'], ['Text', 'Replace it']], r.edit.type, (v) => { r.edit.type = v; if (v === 'JSON' && !r.edit.text) r.edit.text = '{\n  "ok": false\n}'; change(); })))),
        r.edit.type === 'Keep' ? '' : codeBox(r.edit.text, (v) => (r.edit.text = v), () => r.edit.type === 'JSON' ? jsonNote(r.edit.text, true) : 'New body', r.edit.type === 'JSON')];
      const row = el('div', { class: 'row', style: 'align-items:end;gap:12px' }, statusBox(r.status, (v) => (r.status = v)), el('div', { style: 'flex:1 1 380px' }, el('div', { class: 'lab', style: 'margin-bottom:6px' }, 'Response type'), el('div', { class: 'row', style: 'gap:6px' }, chips(D.TYPES, r.type, (v) => { r.type = v; if (D.SAMPLE[v] && r.bodies[v] == null) r.bodies[v] = D.SAMPLE[v]; change(); }))));
      if (r.type === 'Empty') return [top, row, el('p', { class: 'big' }, 'The page gets the status and headers with no body.')];
      if (r.type === 'File') return [top, row, el('label', { class: 'drop' }, r.file ? 'Sending ' + r.file.name + ' (' + (r.file.type || 'unknown type') + '). Choose another to replace it.' : 'Choose an image, PDF or any other file to send back',
        el('input', { type: 'file', id: 'file', onchange: (e) => { const f = e.target.files[0]; if (!f) return; if (f.size > 10e6) return toast('Choose a file under 10 MB.'); const rd = new FileReader(); rd.onload = () => { r.file = { name: f.name, type: f.type, data: rd.result.slice(rd.result.indexOf(',') + 1) }; change(); }; rd.onerror = () => toast('Couldn’t read that file.'); rd.readAsDataURL(f); } }))];
      return [top, row, codeBox(r.bodies[r.type] ?? '', (v) => (r.bodies[r.type] = v), () => r.type === 'JSON' ? jsonNote(r.bodies.JSON ?? '') : r.type === 'Stream' ? 'Server-sent events, one block at a time' : r.type + ' body', r.type === 'JSON'),
        [204, 304].includes(r.status) ? el('p', { class: 'soft' }, 'Status ' + r.status + ' never carries a body, so the page won’t get this text.') : ''];
    },
    Headers(r) {
      const group = (key, title, presets) => {
        const list = r[key];
        return el('div', { class: 'col', style: 'gap:8px' }, el('h2', null, title), list.map((h, i) => el('div', { class: 'row' },
          el('select', { class: 'f', style: 'flex:0 0 112px;width:112px', 'aria-label': 'Header action', onchange: (e) => { h.op = e.target.value; change(); } }, opts(D.OPS, h.op)),
          el('input', { class: 'f m', style: 'flex:1 1 180px', 'aria-label': 'Header name', placeholder: 'Name', value: h.n, id: key + i, oninput: (e) => { h.n = e.target.value; save(); soft(); } }),
          h.op === 'Remove' ? '' : el('input', { class: 'f m', style: 'flex:2 1 220px', 'aria-label': 'Header value', placeholder: 'Value', value: h.v, oninput: (e) => { h.v = e.target.value; save(); } }),
          el('button', { class: 'b x', 'aria-label': 'Delete this header', onclick: () => { list.splice(i, 1); change(); } }, '✕'))),
        el('div', { class: 'row' }, el('button', { class: 'b', onclick: () => { list.push({ op: 'Set', n: '', v: '' }); change(); $(key + (list.length - 1))?.focus(); } }, 'Add header'), presets.map(([t, ...hs]) => el('button', { class: 'c dash', onclick: () => { for (const [n, v] of hs) list.push({ op: 'Set', n, v }); change(); } }, t))));
      };
      return [group('req', 'Request headers, sent to the server', [['Bearer token', ['Authorization', 'Bearer ']], ['Mobile browser', ['User-Agent', 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36']], ['Language', ['Accept-Language', 'ta-IN,ta;q=0.9,en;q=0.5']]]),
        group('res', 'Response headers, seen by the page', [['Allow CORS', ['Access-Control-Allow-Origin', '*'], ['Access-Control-Allow-Headers', '*'], ['Access-Control-Allow-Methods', '*']], ['No cache', ['Cache-Control', 'no-store']], ['Rate limit', ['Retry-After', '30'], ['X-RateLimit-Remaining', '0']]])];
    },
    Matching(r) {
      const box = (k, label, ph) => el('label', { class: 'lab' }, label, el('input', { class: 'f m', id: 'm' + k, placeholder: ph, value: r.match[k], inputmode: k === 'limit' ? 'numeric' : null, oninput: (e) => { r.match[k] = k === 'limit' ? e.target.value.replace(/\D/g, '') : e.target.value; save(); soft(); } }));
      return [el('div', { class: 'grid' }, box('site', 'Only on this site', 'shop.test'), box('query', 'Query has', 'page=2'), box('header', 'Request header has', 'X-Tenant: demo'), box('body', 'Request body contains', '"plan":"pro"'), box('gql', 'GraphQL operation', 'CartQuery'), box('limit', 'Stop after this many uses', 'No limit')),
        el('p', { class: 'soft', style: 'max-width:75ch' }, 'Leave a box empty to accept anything. When two mocks match, the one higher in the list wins; drag to reorder. Uses are counted from each page load. With any box except the site filled in, the mock covers calls the page makes in code, not images or page loads.')];
    },
    Behaviour(r) {
      const slide = (k, id, max, step, text) => { const t = el('span', null, text(r[k])); return el('label', { class: 'lab' }, t, el('input', { type: 'range', id, min: 0, max, step, value: r[k], oninput: (e) => { r[k] = Number(e.target.value); t.textContent = text(r[k]); save(); soft(); } })); };
      const cycle = [200, 401, 404, 429, 500, 503];
      return [slide('delay', 'delay', 10000, 100, (v) => 'Wait before replying: ' + v + ' ms'), slide('chance', 'chance', 100, 5, (v) => 'Use this mock on ' + v + '% of matching requests'),
        el('div', null, el('div', { class: 'lab', style: 'margin-bottom:8px' }, 'Network failure'), el('div', { class: 'row' }, chips(D.FAILS, r.fail, (v) => { r.fail = v; change(); })), r.fail === 'Timeout' ? el('p', { class: 'soft', style: 'margin-top:8px' }, 'The request hangs for 30 seconds, then fails, unless the page gives up sooner.') : ''),
        el('div', null, el('div', { class: 'lab', style: 'margin-bottom:8px' }, 'Reply in order'), el('div', { class: 'row' }, r.steps.map((c, i) => el('button', { class: 'c', 'data-k': 'step' + i, 'aria-label': 'Call ' + (i + 1) + ' replies ' + c + '. Change it.', onclick: () => { r.steps[i] = cycle[(cycle.indexOf(c) + 1) % cycle.length]; change(); } }, 'Call ' + (i + 1) + ': ', el('b', null, String(c)))), el('button', { class: 'b', 'data-k': 'addstep', onclick: () => { r.steps.push(r.steps.length ? 200 : 500); change(); } }, 'Add a step'), r.steps.length ? el('button', { class: 'b', onclick: () => { r.steps = []; change(); } }, 'Clear') : ''),
          el('p', { class: 'soft', style: 'margin-top:8px;max-width:75ch' }, 'For testing retries: fail first, then succeed. Click a step to change its status. Error steps send a short JSON error. The last step repeats, and reloading the page starts again.'))];
    }
  };

  function editor(r) {
    if (!r) return el('section', { class: 'edit' }, el('p', { class: 'big' }, 'Add a mock to start, or pick a real request under Live requests.'));
    return el('section', { class: 'edit col' },
      el('div', { class: 'row' }, el('input', { class: 'title', id: 'name', 'aria-label': 'Mock name', value: r.name, oninput: (e) => { r.name = e.target.value; save(); soft(); } }),
        el('button', { class: 'b', onclick: () => add(D.rule({ ...structuredClone(r), id: '', name: r.name + ' copy' })) }, 'Duplicate'),
        el('button', { class: 'b', onclick: () => withUndo('Mock deleted', () => { const l = scene().rules, i = l.indexOf(r); l.splice(i, 1); sel = (l[i] || l[i - 1])?.id; }) }, 'Delete')),
      el('div', { class: 'row' }, el('select', { class: 'f m', style: 'flex:0 0 116px', 'aria-label': 'Method', id: 'method', onchange: (e) => { r.method = e.target.value; change(); } }, opts(D.METHODS, r.method)),
        el('select', { class: 'f', style: 'flex:0 0 136px', 'aria-label': 'How the address is matched', id: 'how', onchange: (e) => { r.how = e.target.value; change(); } }, opts([['contains', 'contains'], ['exact', 'is exactly'], ['wildcard', 'wildcard *'], ['regex', 'regex']], r.how)),
        el('input', { class: 'f m', style: 'flex:1 1 260px', id: 'url', 'aria-label': 'Address', placeholder: '/v1/products', spellcheck: 'false', value: r.url, oninput: (e) => { r.url = e.target.value; save(); soft(); } })),
      el('p', { class: 'note', id: 'sum' }), el('div', { id: 'warn', class: 'col', style: 'gap:8px' }),
      el('div', { class: 'tabs' }, Object.keys(TAB).map((t) => el('button', { class: 't' + (t === tab ? ' on' : ''), 'aria-pressed': String(t === tab), 'data-k': 'tab' + t, onclick: () => { tab = t; draw(); } }, t))),
      ...TAB[tab](r).filter(Boolean));
  }

  function liveRows() {
    const box = $('live'); if (!box) return;
    const f = lq.toLowerCase(), rows = log.filter((l) => (l.site + ' ' + l.method + ' ' + l.url + ' ' + l.status).toLowerCase().includes(f));
    const names = Object.fromEntries(s.scenes.flatMap((x) => x.rules).map((r) => [r.id, r]));
    $('liveempty').hidden = rows.length > 0;
    $('liveempty').textContent = log.length ? 'No requests match your filter.' : sites.length ? 'Nothing yet. Reload the website you allowed and its requests show up here.' : 'Decoy isn’t on for any site yet. Open your website, click the Decoy icon and choose “Turn on for this site”.';
    box.replaceChildren(...rows.map((l) => el('tr', null, el('td', { class: 'm' }, l.method), el('td', { class: 'm u', title: 'From ' + l.site }, l.url, l.gql ? ' (' + l.gql + ')' : ''), el('td', { class: 'm' }, l.status ? String(l.status) : 'Failed'), el('td', null, (l.ctype || '').split(';')[0].split('/').pop()), el('td', null, l.ms + ' ms'),
      el('td', null, l.rule ? el('button', { class: 'tag', title: 'Open this mock', onclick: () => { const own = s.scenes.find((x) => x.rules.some((r) => r.id === l.rule)); if (!own) return toast('That mock was deleted.'); s.scene = own.id; sel = l.rule; view = 'rules'; change(); } }, names[l.rule]?.name || 'Decoy')
        : el('button', { class: 'b', onclick: () => add(Importer.fromReply(l), l.body == null && l.status !== 204 ? 'Status and headers copied. The body wasn’t text or was too big, so add it here.' : '') }, 'Mock this')))));
  }

  const VIEW = {
    rules: () => el('div', { class: 'work' }, el('section', { class: 'side' },
      el('div', { class: 'row', style: 'flex-wrap:nowrap' }, el('select', { class: 'f', id: 'scene', 'aria-label': 'Scenario', style: 'font-weight:600;flex:1', onchange: sceneMenu }, opts(s.scenes.map((x) => [x.id, x.name]), s.scene), el('hr'), opts([['+new', 'New scenario…'], ['+copy', 'Copy this scenario…'], ['+name', 'Rename this scenario…'], ['+del', 'Delete this scenario']])), el('button', { class: 'b p', onclick: () => add(D.rule({ bodies: { JSON: D.SAMPLE.JSON } })) }, 'New mock')),
      el('input', { class: 'f', id: 'find', 'aria-label': 'Search mocks', placeholder: 'Search mocks', value: q, oninput: (e) => { q = e.target.value; drawList(); } }), el('div', { id: 'list', class: 'col', style: 'gap:6px' })), editor(cur())),
    live: () => el('div', { class: 'page col' }, el('div', { class: 'row' }, el('h1', { style: 'margin-right:auto' }, 'Live requests'), el('input', { class: 'f', id: 'lq', style: 'flex:0 1 260px', 'aria-label': 'Filter requests', placeholder: 'Filter by site or address', value: lq, oninput: (e) => { lq = e.target.value; liveRows(); } }), el('button', { class: 'b', onclick: () => chrome.storage.session.set({ log: [] }) }, 'Clear'), el('button', { class: 'b', onclick: () => { s.rec = !s.rec; change(); } }, s.rec ? 'Pause' : 'Resume')),
      el('p', { style: 'max-width:75ch' }, 'Pick a real request and Decoy copies its address, status, headers and body into a new mock. This list stays in memory and is gone when the browser closes.'),
      el('div', { class: 'scroll' }, el('table', null, el('thead', null, el('tr', null, [['Method', 9], ['Address', 44], ['Status', 9], ['Type', 10], ['Time', 10], ['Reply from', 18]].map(([t, w]) => el('th', { scope: 'col', style: 'width:' + w + '%' }, t)))), el('tbody', { id: 'live' }))), el('p', { id: 'liveempty', class: 'big' })),
    import: () => el('div', { class: 'page grid', style: 'grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:32px' },
      el('div', { class: 'col' }, el('h1', null, 'Paste a cURL command'), el('textarea', { class: 'm f', id: 'curl', 'aria-label': 'cURL command', placeholder: "curl 'https://api.example.com/v1/items'", style: 'height:220px;padding:14px', value: curlText, oninput: (e) => { curlText = e.target.value; } }), el('button', { class: 'b p', style: 'align-self:flex-start', onclick: () => { try { const r = Importer.curl(curlText); curlText = ''; add(r); } catch (e) { toast(e.message); } } }, 'Make a mock')),
      el('div', { class: 'col' }, el('h1', null, 'Or open a file'), el('label', { class: 'drop' }, 'HAR, OpenAPI (JSON), Postman or a Decoy file', el('input', { type: 'file', id: 'imp', accept: '.json,.har', onchange: async (e) => { const f = e.target.files[0]; if (!f) return; try { const x = Importer.file(await f.text(), f.name); s.scenes.push(x); s.scene = x.id; sel = x.rules[0].id; view = 'rules'; change(); toast(x.rules.length + (x.rules.length === 1 ? ' mock' : ' mocks') + ' added as the scenario “' + x.name + '”.'); } catch (err) { e.target.value = ''; toast(err.message); } } })),
        el('h1', { style: 'margin-top:16px' }, 'Export “' + scene().name + '”'), el('label', { style: 'display:flex;gap:10px;align-items:center;min-height:44px' }, el('input', { type: 'checkbox', id: 'secrets', style: 'width:20px;height:20px;flex:none', onchange: (e) => { secrets = e.target.checked; } }), 'Include tokens and cookies from headers'), el('p', { class: 'soft' }, 'Reply bodies are always included, so check them before sharing.'),
        el('button', { class: 'b', style: 'align-self:flex-start', onclick: () => { const u = URL.createObjectURL(new Blob([Importer.exportScene(scene(), secrets)], { type: 'application/json' })); el('a', { href: u, download: scene().name.replace(/[^\w -]+/g, '_') + '.decoy.json' }).click(); setTimeout(() => URL.revokeObjectURL(u), 10000); } }, 'Export scenario'))),
    sites: () => { const inp = el('input', { class: 'f m', id: 'site', 'aria-label': 'Site', placeholder: 'shop.test', style: 'flex:1 1 260px' }); const ask = async () => { const h = D.site(inp.value); if (!h) return; try { if (!await D.askSite(h)) toast('Access wasn’t given.'); } catch { toast('That doesn’t look like a site name.'); } };
      return el('div', { class: 'page col', style: 'max-width:760px' }, el('h1', null, 'Sites Decoy can work on'), el('p', null, 'Decoy does nothing anywhere else. If your site calls an API on another address, add that too so header and redirect mocks work on it. Reload the site after adding it.'),
        el('div', { class: 'row' }, inp, el('button', { class: 'b p', onclick: ask }, 'Allow site')),
        sites.length ? sites.map((o) => el('div', { class: 'row', style: 'border-bottom:1px solid var(--line);padding-bottom:8px' }, el('span', { class: 'm', style: 'flex:1;overflow-wrap:anywhere' }, o), el('button', { class: 'b', onclick: async () => { try { await chrome.permissions.remove({ origins: [o] }); } catch (e) { toast(e.message); } } }, 'Remove'))) : el('p', { class: 'big' }, 'No sites yet.')); }
  };
  function draw() {
    const a = document.activeElement, key = a?.dataset?.k, id = a?.id;
    if (!cur()) sel = scene().rules[0]?.id;
    drawTop(); $('main').replaceChildren(VIEW[view]());
    if (view === 'rules') { drawList(); soft(); }
    if (view === 'live') liveRows();
    const back = key ? document.querySelector('[data-k="' + CSS.escape(key) + '"]') : id ? $(id) : null;
    if (back && document.activeElement !== back) back.focus({ preventScroll: true });
  }
  const readSites = async () => { sites = ((await chrome.permissions.getAll()).origins || []).sort(); };
  for (const ev of [chrome.permissions.onAdded, chrome.permissions.onRemoved]) ev.addListener(async () => { await readSites(); if (view !== 'rules') draw(); else soft(); });
  chrome.storage.onChanged.addListener(async (c, area) => {
    if (area === 'session') { if (c.log) { log = c.log.newValue || []; liveRows(); } if (c.errors) { errors = c.errors.newValue || {}; soft(); } return; }
    if (timer) return;
    const next = await D.load();
    // Changes made in the popup or another workspace tab
    if (!timer && JSON.stringify(next.scenes) + next.scene + next.on + next.rec !== mine) { s = next; draw(); }
  });
  ({ log = [], errors = {} } = await chrome.storage.session.get(['log', 'errors']));
  await readSites();
  draw();
})();
