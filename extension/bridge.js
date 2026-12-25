// Runs beside the page (isolated world). Passes the active mocks in and request logs out.
(() => {
  let last = '';
  async function push() {
    try {
      const s = await Decoy.load(), host = location.hostname;
      const mine = (r) => { const w = Decoy.site(r.match.site); return !w || host === w || host.endsWith('.' + w); };
      const rules = s.on ? Decoy.current(s).rules.filter((r) => r.on && !Decoy.valid(r) && mine(r)).map(Decoy.forPage) : [];
      last = JSON.stringify({ rules, rec: s.rec });
      send();
    } catch { /* the extension was reloaded; this page needs a refresh */ }
  }
  const send = () => document.dispatchEvent(new CustomEvent('decoy:config', { detail: last }));
  document.addEventListener('decoy:hello', () => { if (last) send(); });
  document.addEventListener('decoy:log', (e) => {
    try { if (typeof e.detail === 'string' && e.detail.length < 2e6) chrome.runtime.sendMessage({ log: JSON.parse(e.detail) }).catch(() => {}); } catch { /* same as above */ }
  });
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && (c.scenes || c.scene || c.on || c.rec)) push(); });
  push();
})();
