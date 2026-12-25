// Turns cURL commands and HAR, Postman, OpenAPI or Decoy files into mocks.
const Importer = (() => {
  const SKIP = /^(content-length|content-encoding|transfer-encoding|connection|date|server|set-cookie|keep-alive|vary|etag|last-modified|age|alt-svc|report-to|nel|strict-transport-security|content-type|:.*)$/i;
  const typeOf = (c = '') => /event-stream/i.test(c) ? 'Stream' : /json/i.test(c) ? 'JSON' : /html/i.test(c) ? 'HTML' : /csv/i.test(c) ? 'CSV' : /xml/i.test(c) && !/svg/i.test(c) ? 'XML' : /text|javascript/i.test(c) ? 'Text' : /^\w+\//.test(c) ? 'File' : 'Empty';
  const pretty = (t) => { try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t; } };
  const nameOf = (method, url) => { let p = url; try { p = new URL(url).pathname; } catch { /* a path already */ } return method + ' ' + (p.split('/').filter(Boolean).slice(-2).join('/') || '/'); };
  const bare = (url) => url.split(/[?#]/)[0];
  // l: {method,url,status,ctype,headers,body,gql}
  function fromReply(l) {
    const type = l.body == null && !/json|text|xml|html|csv/i.test(l.ctype || '') ? (typeOf(l.ctype) === 'File' ? 'File' : 'Empty') : typeOf(l.ctype) === 'File' || typeOf(l.ctype) === 'Empty' ? 'Text' : typeOf(l.ctype);
    const rule = { name: l.gql || nameOf(l.method, l.url), method: l.method, how: 'exact', url: bare(l.url), status: l.status >= 200 ? l.status : 200, type, bodies: {}, match: { gql: l.gql || '' }, res: (l.headers || []).filter(([n]) => !SKIP.test(n)).map(([n, v]) => ({ op: 'Set', n, v })) };
    if (l.body != null && type !== 'File' && type !== 'Empty') rule.bodies[type] = type === 'JSON' ? pretty(l.body) : l.body;
    return Decoy.rule(rule);
  }
  function words(s) {
    const out = []; let cur = '', has = false, q = '';
    s = s.replace(/\\\r?\n|\^\r?\n/g, ' ');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === q) q = ''; else if (c === '\\' && q === '"' && i + 1 < s.length) cur += s[++i]; else cur += c; }
      else if (c === "'" || c === '"') { q = c; has = true; }
      else if (/\s/.test(c)) { if (has) out.push(cur); cur = ''; has = false; }
      else { if (c === '\\' && i + 1 < s.length) cur += s[++i]; else cur += c; has = true; }
    }
    if (has) out.push(cur);
    return out;
  }
  function curl(text) {
    const w = words(text.trim()); let method = '', url = '', data = '', get = false;
    if (!/^curl(\.exe)?$/i.test(w[0] || '')) throw new Error('This doesn’t start with "curl".');
    const VALUE = /^(-[HAbeuomFTxcrEKwCQtyYzP]|--(header|user-agent|cookie|referer|user|output|max-time|form|upload-file|proxy|cookie-jar|range|cert|key|cacert|connect-timeout|retry|write-out|resolve))$/;
    for (let i = 1; i < w.length; i++) {
      const a = w[i];
      if (a === '-X' || a === '--request') method = w[++i];
      else if (/^-X./.test(a)) method = a.slice(2);
      else if (a === '--url') url = w[++i];
      else if (a === '-d' || /^--(data|json)/.test(a)) { if (/^--\w[\w-]*=/.test(a)) data += a.slice(a.indexOf('=') + 1); else data += w[++i] ?? ''; }
      else if (a === '-I' || a === '--head') method = 'HEAD';
      else if (a === '-G' || a === '--get') get = true;
      else if (VALUE.test(a)) { if (a === '-F' || a === '--form') data ||= ' '; i++; }
      else if (a[0] !== '-' && !url) url = a;
    }
    if (!url) throw new Error('No address found in this command.');
    if (!/^https?:/i.test(url)) url = 'https://' + url;
    method = (method || (data && !get ? 'POST' : 'GET')).toUpperCase();
    let gql = '';
    try { const o = JSON.parse(data); gql = o.operationName || (String(o.query || '').match(/(?:query|mutation|subscription)\s+(\w+)/) || [])[1] || ''; } catch { /* not JSON */ }
    return Decoy.rule({ name: gql || nameOf(method, url), method, how: 'exact', url: bare(url), match: { gql }, bodies: { JSON: Decoy.SAMPLE.JSON } });
  }
  function har(j) {
    const seen = new Set(), out = [];
    for (const e of j.log.entries || []) {
      const c = e.response?.content || {}, ctype = c.mimeType || '';
      if (!e.request || !/^https?:/.test(e.request.url) || !/json|xml|csv|text\/plain|event-stream/i.test(ctype) || /svg/i.test(ctype) || !(e.response.status >= 200)) continue;
      let gql = '';
      try { gql = /graphql/i.test(e.request.url) ? JSON.parse(e.request.postData.text).operationName || '' : ''; } catch { /* no body */ }
      const key = e.request.method + bare(e.request.url) + gql;
      if (seen.has(key)) continue;
      seen.add(key);
      let body = c.text ?? '';
      if (c.encoding === 'base64') body = new TextDecoder().decode(Uint8Array.from(atob(body), (x) => x.charCodeAt(0)));
      out.push(fromReply({ method: e.request.method, url: e.request.url, status: e.response.status, ctype, headers: (e.response.headers || []).map((h) => [h.name, h.value]), body, gql }));
    }
    return out;
  }
  function postman(j) {
    const out = [], vars = Object.fromEntries((j.variable || []).map((v) => [v.key, v.value]));
    const urlOf = (u) => { const raw = (typeof u === 'string' ? u : u?.raw || '').replace(/\{\{([^}]+)\}\}/g, (m, k) => vars[k] ?? m); return bare(raw).replace(/^\{\{[^}]+\}\}/, '').replace(/\{\{[^}]+\}\}|(?<=\/):[\w-]+/g, '*'); };
    const walk = (items) => { for (const it of items || []) {
      if (it.item) { walk(it.item); continue; }
      if (!it.request) continue;
      const r = typeof it.request === 'string' ? { url: it.request } : it.request, url = urlOf(r.url), how = url.includes('*') ? 'wildcard' : /^https?:/.test(url) || url[0] === '/' ? 'exact' : 'contains';
      const list = it.response?.length ? it.response : [{}];
      list.forEach((x, i) => {
        const ctype = (x.header || []).find((h) => /^content-type$/i.test(h?.key))?.value || (x._postman_previewlanguage ? 'text/' + x._postman_previewlanguage : 'application/json');
        out.push(Decoy.rule({ ...fromReply({ method: r.method || 'GET', url, status: x.code || 200, ctype, headers: [], body: x.body || Decoy.SAMPLE.JSON }), name: it.name + (x.name && list.length > 1 ? ', ' + x.name : ''), url, how, on: i === 0 }));
      });
    } };
    walk(j.item);
    return out;
  }
  function openapi(j) {
    const ref = (o) => { for (let i = 0; o?.$ref && i < 20; i++) o = o.$ref.startsWith('#/') ? o.$ref.slice(2).split('/').reduce((a, k) => a?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], j) : {}; return o || {}; };
    function make(s, d = 0) {
      s = ref(s);
      if (s.example !== undefined) return s.example;
      if (Array.isArray(s.examples) && s.examples.length) return s.examples[0];
      if (s.default !== undefined) return s.default;
      if (s.const !== undefined) return s.const;
      if (s.enum) return s.enum[0];
      if (d > 6) return null;
      if (s.allOf) return Object.assign({}, ...s.allOf.map((x) => { const v = make(x, d + 1); return v && typeof v === 'object' ? v : {}; }), s.properties ? make({ properties: s.properties }, d + 1) : {});
      if (s.oneOf || s.anyOf) return make((s.oneOf || s.anyOf)[0], d + 1);
      const t = Array.isArray(s.type) ? s.type.find((x) => x !== 'null') : s.type;
      if (t === 'object' || s.properties) return Object.fromEntries(Object.entries(s.properties || {}).map(([k, v]) => [k, make(v, d + 1)]));
      if (t === 'array') return [make(s.items || {}, d + 1)];
      if (t === 'integer' || t === 'number') return s.minimum ?? 1;
      if (t === 'boolean') return true;
      if (t === 'string') return { uuid: '{{uuid}}', 'date-time': '{{date}}', date: '2026-01-15', email: '{{email}}', uri: 'https://example.com' }[s.format] ?? 'text';
      return null;
    }
    let base = j.swagger ? j.basePath || '' : j.servers?.[0]?.url || '';
    base = base.replace(/\{[^}]+\}/g, '*').replace(/\/$/, '');
    const out = [];
    for (const [path, item] of Object.entries(j.paths || {})) for (const [m, op] of Object.entries(ref(item))) {
      if (!/^(get|post|put|patch|delete|head|options)$/.test(m)) continue;
      const codes = Object.keys(op.responses || {}), code = codes.find((c) => /^2\d\d$/.test(c)) || (codes.includes('default') ? 'default' : codes[0]), res = ref(op.responses?.[code]);
      const media = Object.entries(res.content || {}), pick = media.find(([k]) => /json/.test(k)) || media[0], ctype = pick?.[0] || (res.schema ? 'application/json' : '');
      const mo = pick?.[1] || {}, ex = mo.example ?? ref(Object.values(mo.examples || {})[0]).value ?? res.examples?.['application/json'] ?? (mo.schema || res.schema ? make(mo.schema || res.schema) : undefined);
      const url = base + path.replace(/\{[^}]+\}/g, '*'), type = ctype ? typeOf(ctype) : 'Empty';
      out.push(Decoy.rule({ name: op.summary || op.operationId || m.toUpperCase() + ' ' + path, method: m.toUpperCase(), url, how: url.includes('*') ? 'wildcard' : 'exact', status: Number(code) || 200, type, bodies: Decoy.SAMPLE[type] ? { [type]: typeof ex === 'string' && type !== 'JSON' ? ex : JSON.stringify(ex ?? {}, null, 2) } : {} }));
    }
    // More specific paths first, so /items/new wins over /items/*.
    return out.sort((a, b) => a.url.split('*').length - b.url.split('*').length);
  }
  function file(text, name) {
    let j;
    try { j = JSON.parse(text); } catch { throw new Error('This isn’t a JSON file. For OpenAPI in YAML, save it as JSON first.'); }
    const title = name.replace(/\.[^.]+$/, '');
    let rules, scene = title;
    if (j.decoy) { rules = (j.rules || []).map((r) => Decoy.rule({ ...r, id: '' })); scene = j.name || title; }
    else if (j.log?.entries) rules = har(j);
    else if (j.openapi || j.swagger) { rules = openapi(j); scene = j.info?.title || title; }
    else if (j.item && j.info) { rules = postman(j); scene = j.info.name || title; }
    else throw new Error('Decoy can’t read this file. Use HAR, Postman 2.1, OpenAPI (JSON) or a Decoy file.');
    if (!rules.length) throw new Error('No API replies found in this file.');
    return Decoy.scene({ name: String(scene).slice(0, 60), rules });
  }
  const SECRET = /auth|cookie|token|secret|api-?key|session|password|credential/i;
  function exportScene(sc, secrets) {
    const clean = (l) => l.map((h) => !secrets && SECRET.test(h.n) && !/^access-control-/i.test(h.n) ? { ...h, v: '' } : h);
    return JSON.stringify({ decoy: 1, name: sc.name, rules: sc.rules.map((r) => ({ ...r, req: clean(r.req), res: clean(r.res), match: { ...r.match, header: !secrets && SECRET.test(r.match.header) ? r.match.header.split(':')[0] : r.match.header } })) }, null, 2);
  }
  return { fromReply, curl, file, exportScene };
})();
