// Runs inside the page. Replaces fetch, XMLHttpRequest, EventSource and sendBeacon with versions that check the mocks first.
(() => {
  if (window.__decoy) return;
  Object.defineProperty(window, '__decoy', { value: true });
  const nFetch = window.fetch.bind(window), NES = window.EventSource, XP = XMLHttpRequest.prototype;
  const nOpen = XP.open, nSend = XP.send, nSet = XP.setRequestHeader, nAbort = XP.abort, nBeacon = navigator.sendBeacon;
  const CTYPE = { JSON: 'application/json', Text: 'text/plain;charset=utf-8', HTML: 'text/html;charset=utf-8', XML: 'application/xml', CSV: 'text/csv;charset=utf-8', Stream: 'text/event-stream' };
  const STEXT = { 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 304: 'Not Modified', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 422: 'Unprocessable Content', 429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' };
  const NOBODY = [204, 205, 304];
  let rules = [], rec = false, loaded = false, open;
  const uses = {}, ready = new Promise((r) => (open = r));

  document.addEventListener('decoy:config', (e) => {
    try {
      const c = JSON.parse(e.detail);
      rules = c.rules.map((r) => ({ ...r, rx: new RegExp(r.re) })); rec = c.rec;
    } catch { rules = []; }
    loaded = true; open();
  });
  document.dispatchEvent(new CustomEvent('decoy:hello'));
  // Requests made before the mocks arrive wait a moment, but never get stuck.
  setTimeout(() => { loaded = true; open(); }, 1500);

  const abs = (u) => { try { const x = new URL(u, document.baseURI); x.hash = ''; return x.href; } catch { return String(u); } };
  const near = (method, url) => rules.filter((r) => (r.method === 'ANY' || r.method === method) && r.rx.test(url));
  async function toText(b) {
    if (b == null) return '';
    if (typeof b === 'string') return b;
    if (b instanceof URLSearchParams) return b.toString();
    if (b instanceof FormData) return [...b].map(([k, v]) => k + '=' + (typeof v === 'string' ? v : v.name)).join('&');
    if (b instanceof Blob) return b.text();
    if (b instanceof ArrayBuffer || ArrayBuffer.isView(b)) return new TextDecoder().decode(b);
    return '';
  }
  function gqlName(url, body) {
    const q = new URL(url).searchParams.get('operationName');
    if (q) return q;
    try {
      for (const o of [JSON.parse(body)].flat()) {
        const n = o && (o.operationName || (typeof o.query === 'string' && (o.query.match(/\b(?:query|mutation|subscription)\s+(\w+)/) || [])[1]));
        if (n) return n;
      }
    } catch { /* not GraphQL */ }
    return '';
  }
  const queryOk = (want, url) => { const have = new URL(url).searchParams; return [...new URLSearchParams(want.replace(/^\?/, ''))].every(([k, v]) => v === '' ? have.has(k) : have.getAll(k).includes(v)); };
  const headerOk = (want, h) => { const i = want.indexOf(':'), k = (i < 0 ? want : want.slice(0, i)).trim(); try { return h.has(k) && (i < 0 || h.get(k).includes(want.slice(i + 1).trim())); } catch { return false; } };
  async function choose(list, req) {
    for (const r of list) {
      if (!r.act) continue;
      const m = r.match;
      if (m.query && !queryOk(m.query, req.url)) continue;
      if (m.header && !headerOk(m.header, req.headers)) continue;
      if (m.body && !(await req.text()).includes(m.body)) continue;
      if (m.gql && gqlName(req.url, await req.text()) !== m.gql) continue;
      if (m.limit && (uses[r.id] || 0) >= Number(m.limit)) continue;
      if (r.chance < 100 && Math.random() * 100 >= r.chance) continue;
      uses[r.id] = (uses[r.id] || 0) + 1;
      return { r, step: r.steps.length ? r.steps[Math.min(uses[r.id], r.steps.length) - 1] : 0 };
    }
    return null;
  }

  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const FIRST = ['Asha', 'Ben', 'Carla', 'Dinesh', 'Elena', 'Farid', 'Grace', 'Hiro', 'Ines', 'Kavya'], LAST = ['Fernando', 'Keller', 'Nair', 'Okafor', 'Silva', 'Tanaka', 'Weber', 'Young'];
  const uuid = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128; const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join(''); return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-'); };
  function fill(t, req, json) {
    return t.replace(/\{\{\s*(name|email|uuid|date|number|query\.[^}\s]+)\s*\}\}/g, (_, k) => {
      const v = k === 'name' ? pick(FIRST) + ' ' + pick(LAST) : k === 'email' ? (pick(FIRST) + '.' + pick(LAST)).toLowerCase() + '@example.com' : k === 'uuid' ? uuid() : k === 'date' ? new Date().toISOString() : k === 'number' ? String(Math.floor(Math.random() * 1000)) : new URL(req.url).searchParams.get(k.slice(6)) ?? '';
      return json ? JSON.stringify(v).slice(1, -1) : v;
    });
  }
  const wait = (ms, signal) => new Promise((ok, no) => {
    if (signal?.aborted) return no(signal.reason);
    const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
    const stop = () => { clearTimeout(t); no(signal.reason); };
    signal?.addEventListener('abort', stop, { once: true });
  });
  function applyHeaders(h, ops) {
    for (const o of ops) try { const n = o.n.trim(); o.op === 'Remove' ? h.delete(n) : o.op === 'Add' ? h.append(n, o.v) : h.set(n, o.v); } catch { /* the browser refuses this header */ }
    return h;
  }
  function reply(body, status, headers, url) {
    const r = new Response(NOBODY.includes(status) ? null : body, { status, statusText: STEXT[status] || '', headers });
    Object.defineProperty(r, 'url', { value: url });
    const c = r.clone.bind(r);
    Object.defineProperty(r, 'clone', { value: () => { const x = c(); Object.defineProperty(x, 'url', { value: url }); return x; } });
    return r;
  }
  function stream(text, signal) {
    const parts = text.replace(/\r\n/g, '\n').split(/\n\n+/).filter((p) => p.trim()), enc = new TextEncoder();
    let i = 0, dead = false;
    return new ReadableStream({
      async pull(c) {
        if (i >= parts.length) return c.close();
        try { if (i) await wait(250, signal); if (!dead) c.enqueue(enc.encode(parts[i++] + '\n\n')); } catch (e) { if (!dead) c.error(e); }
      },
      cancel() { dead = true; }
    });
  }
  function merge(a, b) {
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return b;
    const out = { ...a };
    for (const k of Object.keys(b)) Object.defineProperty(out, k, { value: Object.hasOwn(a, k) ? merge(a[k], b[k]) : b[k], enumerable: true, configurable: true, writable: true });
    return out;
  }
  const failed = () => new TypeError('Failed to fetch');

  // Produces the reply for a matched mock. req.real(changes) makes the true network call.
  async function answer({ r, step }, req) {
    await wait(r.delay, req.signal);
    if (r.fail === 'Timeout') await wait(30000, req.signal);
    if (r.fail === 'Cancelled') throw new DOMException('The user aborted a request.', 'AbortError');
    if (r.fail !== 'None' || r.action === 'block') throw failed();
    if (step >= 400) return reply(JSON.stringify({ error: STEXT[step] || 'Error', status: step }), step, applyHeaders(new Headers({ 'content-type': CTYPE.JSON }), r.res), req.url);
    if (r.action === 'mock') {
      const h = new Headers(), t = r.type;
      let body = null;
      if (t === 'File') { if (r.file) { body = Uint8Array.from(atob(r.file.data), (c) => c.charCodeAt(0)); h.set('content-type', r.file.type || 'application/octet-stream'); } }
      else if (t !== 'Empty') { h.set('content-type', CTYPE[t]); body = fill(r.bodies[t] ?? '', req, t === 'JSON' || t === 'Stream'); if (t === 'Stream') body = stream(body, req.signal); }
      return reply(body, step || r.status, applyHeaders(h, r.res), req.url);
    }
    let url = req.url;
    if (r.action === 'redirect') { const m = new RegExp(r.redirectRe).exec(url); if (m) url = r.keepsRest ? r.to.trim() + (m[1] || '') : r.to.trim().replace(/\$(\d)/g, (_, d) => m[d] || ''); }
    const real = await req.real(url, r.req), e = r.edit, edits = r.action === 'edit';
    if (real.type.startsWith('opaque') || (!r.res.length && !(edits && (e.status !== 'keep' || e.type !== 'Keep')))) return real;
    const h = applyHeaders(new Headers(real.headers), r.res);
    let body = real.body, status = edits && e.status !== 'keep' ? e.status : real.status;
    if (edits && e.type !== 'Keep') {
      const txt = await real.text();
      if (e.type === 'Text') body = fill(e.text, req, false);
      else try { body = JSON.stringify(merge(JSON.parse(txt), JSON.parse(fill(e.text, req, true)))); } catch { body = txt; }
      h.delete('content-length'); h.delete('content-encoding');
    }
    return reply(body, status, h, real.url || url);
  }

  // Logging for the Live requests list
  const isText = (t) => /json|text|xml|javascript|csv|urlencoded|graphql/i.test(t) && !/event-stream/i.test(t);
  function log(o) { if (rec) document.dispatchEvent(new CustomEvent('decoy:log', { detail: JSON.stringify({ page: location.href, ...o }) })); }
  async function logResponse(res, req, t0, rule) {
    if (!rec) return;
    try {
      const ctype = res.headers.get('content-type') || '', small = Number(res.headers.get('content-length') || 0) < 262144;
      const ms = performance.now() - t0, headers = [...res.headers];
      let body = null;
      if (isText(ctype) && small) body = await res.clone().text();
      log({ method: req.method, url: req.url, status: res.status, ctype, ms, rule, headers, body: body && body.length <= 262144 ? body : null, gql: /graphql/i.test(req.url) ? gqlName(req.url, await req.text()) : '' });
    } catch { /* never let logging affect the page */ }
  }
  const logFail = (req, t0, rule) => log({ method: req.method, url: req.url, status: 0, ctype: '', ms: performance.now() - t0, rule, headers: [], body: null });

  function wrap(request, keep = true) {
    let txt;
    // Copy now: once the real call starts, the original body can no longer be read.
    const copy = keep && request.body ? request.clone() : null;
    return {
      method: request.method, url: abs(request.url), headers: request.headers, signal: request.signal,
      text: () => (txt ??= copy ? copy.clone().text() : Promise.resolve('')),
      async real(url, ops) {
        if (url === abs(request.url) && !ops.length) return nFetch(request);
        const init = { method: request.method, headers: applyHeaders(new Headers(request.headers), ops), credentials: request.credentials, cache: request.cache, redirect: request.redirect, referrerPolicy: request.referrerPolicy, keepalive: request.keepalive, signal: request.signal };
        if (request.mode !== 'navigate') init.mode = request.mode;
        if (copy) init.body = await copy.clone().arrayBuffer();
        return nFetch(new Request(url, init));
      }
    };
  }
  async function run(request, args) {
    const t0 = performance.now();
    if (!loaded) await ready;
    const url = abs(request.url), list = near(request.method, url);
    if (!list.length && !rec) return nFetch(...args);
    const req = wrap(request, list.length > 0 || /graphql/i.test(url)), hit = await choose(list, req);
    // Rules the browser applies itself still count as Decoy in the log.
    const id = hit ? hit.r.id : list.find((r) => !r.act)?.id;
    try {
      const res = hit ? await answer(hit, req) : await nFetch(request);
      logResponse(res, req, t0, id);
      return res;
    } catch (e) { logFail(req, t0, id); throw e; }
  }
  window.fetch = function fetch(input, init) {
    let request;
    try { if (loaded && !rec && !rules.length) return nFetch(...arguments); request = new Request(input, init); } catch (e) { return Promise.reject(e); }
    return run(request, [request]);
  };

  // XMLHttpRequest: untouched when no mock is near; otherwise the instance is filled in by hand.
  const info = new WeakMap(), OWN = ['readyState', 'status', 'statusText', 'response', 'responseText', 'responseXML', 'responseURL', 'getResponseHeader', 'getAllResponseHeaders'];
  XP.open = function open(method, url, isAsync) {
    const old = info.get(this);
    if (old) { old.over = true; old.ctl.abort(); for (const k of OWN) delete this[k]; }
    const out = nOpen.apply(this, arguments);
    info.set(this, { method: String(method).toUpperCase(), url: abs(url), async: arguments.length < 3 || !!isAsync, headers: new Headers(), ctl: new AbortController(), over: false, taken: false });
    return out;
  };
  XP.setRequestHeader = function setRequestHeader(n, v) {
    const out = nSet.apply(this, arguments);
    try { info.get(this)?.headers.append(n, v); } catch { /* already accepted natively */ }
    return out;
  };
  const native = (x, i, body, rule) => {
    const t0 = performance.now();
    if (rec) x.addEventListener('loadend', () => {
      if (i.over || info.get(x) !== i) return;
      try {
        const headers = x.getAllResponseHeaders().trim().split(/\r?\n/).filter(Boolean).map((l) => { const c = l.indexOf(':'); return [l.slice(0, c), l.slice(c + 1).trim()]; });
        const ctype = x.getResponseHeader('content-type') || '';
        let b = null;
        if (isText(ctype)) b = x.responseType === '' || x.responseType === 'text' ? x.responseText : x.responseType === 'json' ? JSON.stringify(x.response, null, 2) : null;
        const o = { method: i.method, url: i.url, status: x.status, ctype, ms: performance.now() - t0, rule, headers, body: b && b.length <= 262144 ? b : null };
        toText(body).then((t) => log({ ...o, gql: /graphql/i.test(i.url) ? gqlName(i.url, t) : '' }));
      } catch { /* never let logging affect the page */ }
    }, { once: true });
    return nSend.call(x, body);
  };
  XP.send = function send(body) {
    const i = info.get(this);
    // Synchronous calls can't wait, so they always go to the real server.
    if (!i || !i.async || i.taken) return nSend.apply(this, arguments);
    const list = loaded ? near(i.method, i.url) : null;
    if (list && !list.some((r) => r.act)) return native(this, i, body, list[0]?.id);
    i.taken = true;
    fake(this, i, body);
  };
  XP.abort = function abort() {
    const i = info.get(this);
    if (!i?.taken || i.passed) return nAbort.apply(this, arguments);
    if (i.over) return;
    i.over = true; i.ctl.abort();
    show(this, { readyState: 4 }); fire(this, 'readystatechange'); fire(this, 'abort'); fire(this, 'loadend');
    show(this, { readyState: 0 });
  };
  const fire = (x, type, n = 0) => x.dispatchEvent(type === 'readystatechange' ? new Event(type) : new ProgressEvent(type, { lengthComputable: n > 0, loaded: n, total: n }));
  const show = (x, o) => { for (const k of Object.keys(o)) Object.defineProperty(x, k, typeof o[k] === 'function' && !k.startsWith('get') ? { get: o[k], configurable: true } : { value: o[k], configurable: true }); };
  async function fake(x, i, body) {
    const t0 = performance.now(), live = () => !i.over && info.get(x) === i;
    if (!loaded) await ready;
    const text = toText(body), cred = x.withCredentials ? 'include' : 'same-origin';
    const req = {
      method: i.method, url: i.url, headers: i.headers, signal: i.ctl.signal, text: () => text,
      real: (url, ops) => nFetch(new Request(url, { method: i.method, headers: applyHeaders(new Headers(i.headers), ops), credentials: cred, signal: i.ctl.signal, body: i.method === 'GET' || i.method === 'HEAD' || body == null ? undefined : body instanceof Document ? new XMLSerializer().serializeToString(body) : body }))
    };
    const list = near(i.method, i.url), hit = await choose(list, req);
    if (!live()) return;
    if (!hit) { i.passed = true; return native(x, i, body, list.find((r) => !r.act)?.id); }
    const end = (type) => {
      if (!live()) return;
      i.over = true; i.ctl.abort();
      show(x, { readyState: 4, status: 0, statusText: '', response: '', responseURL: '', getAllResponseHeaders: () => '', getResponseHeader: () => null });
      logFail(req, t0, hit.r.id);
      fire(x, 'readystatechange'); fire(x, type); fire(x, 'loadend');
    };
    fire(x, 'loadstart');
    const timer = x.timeout ? setTimeout(() => end('timeout'), x.timeout) : 0;
    try {
      const res = await answer(hit, req);
      if (!live()) return;
      logResponse(res.clone(), req, t0, hit.r.id);
      const h = res.headers;
      show(x, { readyState: 2, status: res.status, statusText: res.statusText, responseURL: res.url || i.url, getResponseHeader: (n) => h.get(n), getAllResponseHeaders: () => [...h].map(([k, v]) => k + ': ' + v + '\r\n').join('') });
      fire(x, 'readystatechange');
      const buf = await res.arrayBuffer();
      if (!live()) return;
      clearTimeout(timer);
      const type = h.get('content-type') || '', str = new TextDecoder().decode(buf), rt = x.responseType;
      const doc = () => { const d = new DOMParser().parseFromString(str, /html/.test(type) ? 'text/html' : 'text/xml'); return d.querySelector('parsererror') ? null : d; };
      let val = str;
      if (rt === 'json') try { val = JSON.parse(str); } catch { val = null; }
      if (rt === 'arraybuffer') val = buf;
      if (rt === 'blob') val = new Blob([buf], { type });
      if (rt === 'document') val = doc();
      show(x, { readyState: 3, response: () => val, responseText: () => { if (rt && rt !== 'text') throw new DOMException("The value is only accessible if the object's 'responseType' is '' or 'text'.", 'InvalidStateError'); return str; }, responseXML: () => rt === 'document' ? val : /xml/.test(type) ? doc() : null });
      fire(x, 'readystatechange'); fire(x, 'progress', buf.byteLength);
      if (!live()) return;
      show(x, { readyState: 4 });
      i.over = true;
      fire(x, 'readystatechange'); fire(x, 'load', buf.byteLength); fire(x, 'loadend', buf.byteLength);
    } catch (e) { clearTimeout(timer); end(e?.name === 'AbortError' ? 'abort' : 'error'); }
  }

  // EventSource: a small stand-in that plays a mocked stream, or hands over to the real one.
  if (NES) {
    class Source extends EventTarget {
      constructor(url, opt) {
        super();
        this.url = abs(url); this.withCredentials = !!opt?.withCredentials; this.readyState = 0;
        this.ctl = new AbortController(); this.names = new Set(['open', 'message', 'error']);
        for (const n of this.names) { let f = null; Object.defineProperty(this, 'on' + n, { get: () => f, set: (v) => { f = v; } }); super.addEventListener(n, (e) => { if (typeof f === 'function') f.call(this, e); }); }
        this.start(url, opt);
      }
      addEventListener(n, ...rest) { if (!this.names.has(n)) { this.names.add(n); if (this.inner) this.pass(n); } super.addEventListener(n, ...rest); }
      pass(n) { this.inner.addEventListener(n, (e) => { this.readyState = this.inner.readyState; this.dispatchEvent(e instanceof MessageEvent ? new MessageEvent(n, { data: e.data, lastEventId: e.lastEventId, origin: e.origin }) : new Event(n)); }); }
      close() { this.readyState = 2; this.ctl.abort(); this.inner?.close(); }
      async start(url, opt) {
        await ready;
        const t0 = performance.now(), base = new Request(this.url, { headers: { accept: 'text/event-stream' }, credentials: this.withCredentials ? 'include' : 'same-origin', signal: this.ctl.signal });
        const req = wrap(base), hit = await choose(near('GET', this.url), req);
        if (this.readyState === 2) return;
        if (!hit) { this.inner = new NES(url, opt); this.names.forEach((n) => this.pass(n)); return; }
        try {
          const res = await answer(hit, req);
          logResponse(res, req, t0, hit.r.id);
          if (res.status !== 200 || !/event-stream/.test(res.headers.get('content-type') || '')) throw failed();
          this.readyState = 1; this.dispatchEvent(new Event('open'));
          const rd = res.body.pipeThrough(new TextDecoderStream()).getReader();
          let buf = '';
          for (;;) {
            const { done, value } = await rd.read();
            if (done || this.readyState === 2) break;
            buf += value;
            const parts = buf.split('\n\n'); buf = parts.pop();
            for (const p of parts) {
              let type = 'message', lastEventId = ''; const data = [];
              for (const l of p.split('\n')) { const m = /^(event|data|id): ?(.*)$/.exec(l); if (m) m[1] === 'event' ? type = m[2] || 'message' : m[1] === 'id' ? lastEventId = m[2] : data.push(m[2]); }
              if (data.length && this.readyState === 1) this.dispatchEvent(new MessageEvent(type, { data: data.join('\n'), lastEventId, origin: new URL(this.url).origin }));
            }
          }
        } catch { if (this.readyState !== 2) { this.readyState = 2; logFail(req, t0, hit.r.id); this.dispatchEvent(new Event('error')); } }
      }
    }
    Object.assign(Source.prototype, { CONNECTING: 0, OPEN: 1, CLOSED: 2 });
    window.EventSource = new Proxy(NES, { construct: (T, a) => loaded && !near('GET', abs(a[0])).some((r) => r.act) ? Reflect.construct(T, a) : new Source(...a) });
  }
  navigator.sendBeacon = function sendBeacon(url) {
    if (near('POST', abs(url)).some((r) => r.act && !r.match.body && !r.match.query && !r.match.header && !r.match.gql && r.chance === 100 && (r.action === 'mock' || r.action === 'block'))) return true;
    return nBeacon.apply(navigator, arguments);
  };
})();
