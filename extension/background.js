importScripts('shared.js');
let chain = Promise.resolve();
const queue = (fn) => (chain = chain.then(fn).catch((e) => console.error('Decoy:', e)));

// Run the interceptor on every site the user has allowed, and nowhere else.
async function syncSites() {
  const { origins = [] } = await chrome.permissions.getAll();
  const matches = origins.filter((o) => /^(\*|https?):/.test(o) || o === '<all_urls>');
  const old = await chrome.scripting.getRegisteredContentScripts();
  if (!matches.length) { if (old.length) await chrome.scripting.unregisterContentScripts(); return; }
  const base = { matches, allFrames: true, runAt: 'document_start' };
  const scripts = [{ ...base, id: 'page', js: ['page.js'], world: 'MAIN' }, { ...base, id: 'bridge', js: ['shared.js', 'bridge.js'], world: 'ISOLATED' }];
  if (old.length === 2) await chrome.scripting.updateContentScripts(scripts);
  else { if (old.length) await chrome.scripting.unregisterContentScripts(); await chrome.scripting.registerContentScripts(scripts); }
}

// Header, redirect and block mocks become browser rules, so they cover every kind of request.
async function syncRules() {
  const s = await Decoy.load(), rules = Decoy.current(s).rules, active = s.on ? rules.filter((r) => r.on) : [];
  const addRules = [], owner = {}, errors = {};
  active.forEach((r, i) => Decoy.dnr(r, active.length - i).forEach((d) => { d.id = addRules.length + 1; owner[d.id] = r.id; addRules.push(d); }));
  const removeRuleIds = (await chrome.declarativeNetRequest.getDynamicRules()).map((r) => r.id);
  try { await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules }); }
  catch {
    // One bad rule rejects the whole batch, so add them singly and report the ones that fail.
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds });
    for (const d of addRules) try { await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [d] }); } catch (e) { errors[owner[d.id]] = String(e.message || e); }
  }
  await chrome.storage.session.set({ errors });
  await chrome.action.setBadgeBackgroundColor({ color: s.on ? '#f5bd1f' : '#7b888a' });
  await chrome.action.setBadgeTextColor({ color: s.on ? '#15201f' : '#ffffff' });
  await chrome.action.setBadgeText({ text: !s.on ? 'off' : active.length ? String(active.length) : '' });
}

const text = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
async function addLog(l, tab) {
  if (!l || typeof l !== 'object' || !/^https?:/.test(l.url)) return;
  const { log = [] } = await chrome.storage.session.get('log');
  const body = typeof l.body === 'string' && l.body.length <= 262144 ? l.body : null;
  log.unshift({ id: Decoy.id(), t: Date.now(), site: new URL(tab.url || l.page || 'http://unknown').hostname, method: text(l.method, 12), url: text(l.url, 4000), status: Number(l.status) || 0, ctype: text(l.ctype, 200), ms: Math.round(Number(l.ms)) || 0, rule: text(l.rule, 60), gql: text(l.gql, 120), headers: (Array.isArray(l.headers) ? l.headers : []).slice(0, 60).map((h) => [text(h?.[0], 200), text(h?.[1], 4000)]), body });
  // Session storage is memory only. Keep the newest 200 requests and about 3 MB of bodies.
  let total = 0;
  const keep = log.slice(0, 200).map((x) => { total += (x.body || '').length; return total > 3e6 ? { ...x, body: null } : x; });
  await chrome.storage.session.set({ log: keep });
}

chrome.runtime.onMessage.addListener((m, sender) => { if (m?.log && sender.tab) queue(() => addLog(m.log, sender.tab)); });
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && (c.scenes || c.scene || c.on)) queue(syncRules); });
chrome.permissions.onAdded.addListener(() => queue(async () => {
  await syncSites();
  const { reloadTab } = await chrome.storage.session.get('reloadTab');
  if (reloadTab) { await chrome.storage.session.remove('reloadTab'); await chrome.tabs.reload(reloadTab).catch(() => {}); }
}));
chrome.permissions.onRemoved.addListener(() => queue(syncSites));
const start = () => { queue(syncSites); queue(syncRules); };
chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);
