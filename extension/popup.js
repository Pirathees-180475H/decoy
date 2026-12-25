(async () => {
  const D = Decoy, app = document.getElementById('app');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) host = u.hostname; } catch { /* a browser page */ }
  const openWork = async () => { await chrome.runtime.openOptionsPage(); window.close(); };
  // The popup may close while the browser asks, so the background worker reloads the tab.
  const allow = async (origins) => { chrome.storage.session.set({ reloadTab: tab.id }); if (!await chrome.permissions.request({ origins })) chrome.storage.session.remove('reloadTab'); draw(); };
  async function draw() {
    const s = await D.load(), sc = D.current(s), ok = host && await D.hasSite(host), n = sc.rules.filter((r) => r.on).length;
    // API hosts this site calls that still need access before header changes can work on them.
    const { log = [] } = await chrome.storage.session.get('log');
    const more = [];
    if (ok && sc.rules.some((r) => r.on && (r.req.length || r.res.length || r.action === 'redirect')))
      for (const h of new Set(log.filter((l) => l.site === host).map((l) => new URL(l.url).hostname))) if (more.length < 5 && !await D.hasSite(h)) more.push(h);
    const save = async (o) => { await chrome.storage.local.set(o); draw(); };
    const flip = (r) => { r.on = !r.on; save({ scenes: s.scenes }); };
    app.replaceChildren(
      el('header', null,
        el('div', { class: 'row' }, logo(34), el('strong', { style: 'font-size:20px;margin-right:auto' }, 'Decoy'), sw(s.on, 'Turn all mocks on or off', () => save({ on: !s.on }))),
        el('div', { class: 'head' }, !s.on ? 'Mocks are off' : ok || !host ? n + (n === 1 ? ' mock on' : ' mocks on') : 'Not running here yet'),
        el('div', { style: 'margin-top:4px' }, host ? (ok ? 'Running on ' : '') + host : 'This page can’t be mocked. Open a website.')),
      host && !ok ? el('section', null, el('button', { class: 'b p', onclick: () => allow(D.patterns(host)) }, 'Turn on for this site')) : '',
      more.length ? el('section', null, el('p', { style: 'margin-bottom:8px' }, 'Header and redirect mocks also need access to ' + more.join(', ') + '.'), el('button', { class: 'b p', onclick: () => allow(more.flatMap(D.patterns)) }, 'Allow')) : '',
      el('section', null, el('select', { class: 'f', 'aria-label': 'Scenario', style: 'font-weight:600', value: s.scene, onchange: (e) => save({ scene: e.target.value, scenes: s.scenes }) }, s.scenes.map((x) => el('option', { value: x.id }, x.name)))),
      el('section', { class: 'list' }, sc.rules.length ? sc.rules.map((r) => el('div', { class: 'li' }, el('div', null, el('b', null, r.name), el('small', null, D.valid(r) ? 'Needs fixing' : D.does(r))), sw(r.on, 'Turn ' + r.name + ' on or off', () => flip(r)))) : el('p', null, 'No mocks yet. Add one in the workspace.')),
      el('footer', null, el('button', { class: 'b' + (host && !ok ? '' : ' p'), onclick: openWork }, 'Open workspace')));
  }
  draw();
})();
