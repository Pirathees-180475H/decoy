// Rule model and matching helpers. Loaded by the background worker, the bridge, the popup and the workspace.
globalThis.Decoy = (() => {
  const SAMPLE = {
    JSON: '{\n  "ok": true\n}', Text: 'Hello from Decoy', HTML: '<h1>Hello from Decoy</h1>',
    XML: '<?xml version="1.0"?>\n<order id="1042">\n  <status>paid</status>\n</order>',
    CSV: 'id,name,price\n1,Canvas tote,24.00\n2,Enamel mug,14.50',
    Stream: 'event: message\ndata: {"text":"Your order"}\n\nevent: message\ndata: {"text":" has shipped."}\n\nevent: done\ndata: {}\n\n'
  };
  const TYPES = ['JSON', 'Text', 'HTML', 'XML', 'CSV', 'File', 'Stream', 'Empty'];
  const EDIT_TYPES = ['Keep', 'JSON', 'Text'];
  const METHODS = ['ANY', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
  const HOWS = ['contains', 'exact', 'wildcard', 'regex'];
  const ACTIONS = ['mock', 'edit', 'redirect', 'block'];
  const FAILS = ['None', 'Offline', 'Timeout', 'Cancelled'];
  const OPS = ['Set', 'Add', 'Remove'];
  const STATUS = { 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found', 304: 'Not Modified', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 409: 'Conflict', 410: 'Gone', 413: 'Payload Too Large', 418: "I'm a Teapot", 422: 'Unprocessable Content', 429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' };
  const id = () => crypto.randomUUID();
  const str = (v, d = '') => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : d;
  const one = (v, list, d = list[0]) => list.includes(v) ? v : d;
  const num = (v, lo, hi, d) => v !== '' && v != null && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d;
  const heads = (a) => (Array.isArray(a) ? a : []).filter((h) => h && typeof h === 'object').map((h) => ({ op: one(h.op, OPS), n: str(h.n), v: str(h.v) }));

  // Turns anything (a new mock, an imported file, old saved data) into a complete, safe rule.
  function rule(r = {}) {
    const bodies = {}, m = r.match || {}, e = r.edit || {};
    for (const t of Object.keys(SAMPLE)) if (typeof r.bodies?.[t] === 'string') bodies[t] = r.bodies[t];
    return {
      id: str(r.id) || id(), name: str(r.name, 'New mock'), on: r.on !== false,
      method: one(r.method, METHODS), how: one(r.how, HOWS), url: str(r.url), action: one(r.action, ACTIONS),
      status: num(r.status, 200, 599, 200), type: one(r.type, TYPES), bodies,
      file: r.file && typeof r.file.data === 'string' ? { name: str(r.file.name), type: str(r.file.type), data: r.file.data } : null,
      edit: { status: e.status === 'keep' || e.status == null ? 'keep' : num(e.status, 200, 599, 'keep'), type: one(e.type, EDIT_TYPES), text: str(e.text) },
      to: str(r.to), req: heads(r.req), res: heads(r.res),
      match: { site: str(m.site), query: str(m.query), header: str(m.header), body: str(m.body), gql: str(m.gql), limit: num(m.limit, 0, 1e6, 0) || '' },
      delay: num(r.delay, 0, 60000, 0), chance: num(r.chance, 0, 100, 100), fail: one(r.fail, FAILS),
      steps: (Array.isArray(r.steps) ? r.steps : []).map((s) => num(s, 200, 599, 200))
    };
  }
  const scene = (s = {}) => ({ id: str(s.id) || id(), name: str(s.name) || 'My mocks', rules: (Array.isArray(s.rules) ? s.rules : []).map(rule) });
  function state(s = {}) {
    let scenes = (Array.isArray(s.scenes) ? s.scenes : []).map(scene);
    if (!scenes.length) scenes = [scene({ name: 'My mocks', rules: [{ name: 'Example: product list', method: 'GET', url: '/v1/products', delay: 300, bodies: { JSON: '{\n  "page": "{{query.page}}",\n  "items": [\n    {\n      "id": "{{uuid}}",\n      "name": "Canvas tote",\n      "price": 24\n    }\n  ]\n}' } }] })];
    return { scenes, scene: scenes.some((x) => x.id === s.scene) ? s.scene : scenes[0].id, on: s.on !== false, rec: s.rec !== false };
  }
  const current = (s) => s.scenes.find((x) => x.id === s.scene) || s.scenes[0];
  const load = async () => state(await chrome.storage.local.get(['scenes', 'scene', 'on', 'rec']));

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
  const site = (s) => s.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/:?#].*$/, '').replace(/^\*?\./, '');
  // One regex per rule, used by both the page and the browser's own rules so they always agree.
  function re(r) {
    const u = r.url.trim(), abs = /^https?:\/\//i.test(u);
    if (!u) return '';
    if (r.how === 'regex') return u;
    if (r.how === 'exact') return '^' + (abs ? '' : u[0] === '/' ? 'https?:\\/\\/[^\\/]+' : 'https?:\\/\\/') + esc(u) + (u.includes('?') ? '$' : '(\\?.*)?$');
    if (r.how === 'wildcard') return (abs ? '^' : '') + u.split('*').map(esc).join('(.*)') + (u.includes('?') ? '$' : '(?:\\?.*)?$');
    // A path such as /l must not match the start of the host in http://localhost.
    return (/^\/(?!\/)/.test(u) ? '^https?:\\/\\/[^\\/]+.*?' : '') + esc(u);
  }
  function redirectRe(r) {
    if (r.how === 'exact') return re(r);
    if (r.how === 'contains') return '^.*?' + re(r) + '(.*)$';
    return '^.*?(?:' + re(r) + ').*$';
  }
  const keepsRest = (r) => r.how === 'contains' || (r.how === 'exact' && !r.url.includes('?'));
  function redirectUrl(r, url) {
    const m = new RegExp(redirectRe(r)).exec(url);
    if (!m) return url;
    return keepsRest(r) ? r.to.trim() + (m[1] || '') : r.to.trim().replace(/\$(\d)/g, (_, d) => m[d] || '');
  }
  // "selective" rules depend on things only the page interceptor can see.
  const selective = (r) => !!(r.match.query || r.match.header || r.match.body || r.match.gql || r.match.limit || r.chance < 100);
  const behaves = (r) => !!(r.delay || r.fail !== 'None' || r.steps.length);
  const inPage = (r) => r.action === 'mock' || selective(r) || behaves(r) || (r.action === 'edit' && (r.edit.status !== 'keep' || r.edit.type !== 'Keep'));
  const goodHeader = (h) => /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(h.n.trim());
  function valid(r) {
    if (!r.url.trim()) return 'Add an address to switch this mock on.';
    try { new RegExp(re(r)); } catch { return 'The regex has a mistake, so this mock is not running.'; }
    if (r.action === 'redirect' && !/^https?:\/\/[^/]+/i.test(r.to.trim())) return 'Add a full address to redirect to, starting with http:// or https://.';
    return '';
  }

  const TYPES_DNR = ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'media', 'websocket', 'other'];
  const APPENDABLE = ['accept', 'accept-encoding', 'accept-language', 'access-control-request-headers', 'cache-control', 'connection', 'content-language', 'cookie', 'forwarded', 'if-match', 'if-none-match', 'keep-alive', 'range', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'user-agent', 'via', 'want-digest', 'x-forwarded-for'];
  // Browser-level rules (declarativeNetRequest) for one mock.
  function dnr(r, priority) {
    if (valid(r) || r.action === 'mock') return [];
    const cond = (regexFilter) => {
      const c = { regexFilter, isUrlFilterCaseSensitive: true, resourceTypes: TYPES_DNR };
      if (r.method !== 'ANY') c.requestMethods = [r.method.toLowerCase()];
      if (site(r.match.site)) c.initiatorDomains = [site(r.match.site)];
      return c;
    };
    const out = [], simple = !selective(r) && !behaves(r);
    if (simple && r.action === 'block') out.push({ priority, action: { type: 'block' }, condition: cond(re(r)) });
    if (simple && r.action === 'redirect') {
      const to = r.to.trim().replace(/\\/g, '\\\\');
      out.push({ priority, action: { type: 'redirect', redirect: { regexSubstitution: keepsRest(r) ? to + '\\1' : to.replace(/\$(\d)/g, '\\$1') } }, condition: cond(redirectRe(r)) });
    }
    if (!selective(r) && r.action !== 'block') {
      const conv = (list, isReq) => list.filter(goodHeader).map((h) => {
        const header = h.n.trim().toLowerCase(), value = h.v.replace(/[\r\n\0]+/g, ' ').trim();
        if (h.op === 'Remove') return { header, operation: 'remove' };
        return { header, value, operation: h.op === 'Add' && (!isReq || APPENDABLE.includes(header)) ? 'append' : 'set' };
      });
      const requestHeaders = conv(r.req, true), responseHeaders = conv(r.res, false);
      if (requestHeaders.length || responseHeaders.length) {
        const action = { type: 'modifyHeaders' };
        if (requestHeaders.length) action.requestHeaders = requestHeaders;
        if (responseHeaders.length) action.responseHeaders = responseHeaders;
        out.push({ priority, action, condition: cond(r.action === 'redirect' ? '^' + esc(r.to.trim().split('$')[0]) : re(r)) });
      }
    }
    return out;
  }
  // What the page interceptor needs. Request header values stay out of the page unless the page has to apply them.
  function forPage(r) {
    const sel = selective(r);
    return { ...r, name: undefined, re: re(r), redirectRe: r.action === 'redirect' ? redirectRe(r) : '', keepsRest: keepsRest(r), act: inPage(r), req: sel ? r.req.filter(goodHeader) : [], res: sel || r.action === 'mock' ? r.res.filter(goodHeader) : [] };
  }

  const line = (r) => r.method + ' ' + (r.url || 'no address yet');
  function does(r) {
    if (r.fail !== 'None') return 'make it fail (' + r.fail.toLowerCase() + ')';
    if (r.action === 'block') return 'block it';
    if (r.action === 'redirect') return 'send it to ' + r.to;
    if (r.steps.length) return 'reply with ' + r.steps.join(', then ');
    if (r.action === 'mock') return 'reply with ' + r.status + (r.type === 'Empty' ? ' and no body' : ' and ' + (r.type === 'File' ? 'a file' : r.type === 'Stream' ? 'an event stream' : r.type));
    const parts = [];
    if (r.edit.status !== 'keep') parts.push('the status');
    if (r.edit.type !== 'Keep') parts.push(r.edit.type === 'JSON' ? 'some JSON fields' : 'the body');
    if (r.req.length || r.res.length) parts.push('headers');
    return parts.length ? 'use the real server but change ' + parts.join(' and ') : 'use the real server (nothing changed yet)';
  }
  const summary = (r) => valid(r) || 'When the page ' + (r.method === 'ANY' ? 'calls ' : 'sends a ' + r.method + ' to ') + r.url + ', ' + does(r) + (r.delay ? ' after ' + r.delay + ' ms' : '') + (r.chance < 100 ? ', ' + r.chance + '% of the time' : '') + '.';

  // Site access
  const pattern = (host) => /^[\d.]+$/.test(host) || host.startsWith('[') ? `*://${host}/*` : `*://*.${host.replace(/^www\./, '')}/*`;
  const patterns = (host) => ['http', 'https'].map((p) => pattern(host).replace('*:', p + ':'));
  const hasSite = (host) => chrome.permissions.contains({ origins: patterns(host) });
  const askSite = (host) => chrome.permissions.request({ origins: patterns(host) });
  return { SAMPLE, TYPES, EDIT_TYPES, METHODS, HOWS, FAILS, OPS, STATUS, rule, scene, state, current, load, re, redirectUrl, selective, behaves, inPage, valid, dnr, forPage, line, does, summary, site, patterns, hasSite, askSite, id };
})();
