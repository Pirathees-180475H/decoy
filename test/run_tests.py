"""End-to-end test: headless Chrome + the real extension + two local servers. Needs only Python and Chrome.
   python run_tests.py            runs all three parts at the same time
   python run_tests.py 2 [folder] runs one part, saving screenshots to the folder
   python run_tests.py docs       takes the README screenshots again, into docs/
Works on Windows, Linux and macOS. Set CHROME to the browser's path if it isn't found."""
import base64, json, os, re, shutil, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
WIN = os.name == 'nt'
if WIN: import msvcrt
else: import fcntl
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'extension')
def find_chrome():
    if os.environ.get('CHROME'): return os.environ['CHROME']
    if WIN: paths = [os.path.join(os.environ.get(v, ''), r'Google\Chrome\Application\chrome.exe') for v in ('ProgramFiles', 'ProgramFiles(x86)', 'LocalAppData')]
    else: paths = [shutil.which(n) or '' for n in ('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser')] + ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    return next((x for x in paths if os.path.isfile(x)), None) or sys.exit('Chrome was not found. Set CHROME to its full path.')
CHROME = find_chrome()
if len(sys.argv) < 2:
    ps = [subprocess.Popen([sys.executable, '-u', __file__, n], stdout=subprocess.PIPE, text=True) for n in '123']
    for q in ps: print(q.communicate()[0])
    sys.exit(any(q.returncode for q in ps))
DOCS = sys.argv[1] == 'docs'
PART = 4 if DOCS else int(sys.argv[1]); SHOTS = os.path.join(ROOT, 'docs') if DOCS else sys.argv[2] if len(sys.argv) > 2 else None
if SHOTS: os.makedirs(SHOTS, exist_ok=True)
A, B = 8790 + PART * 10, 8791 + PART * 10
ports = lambda t: t.replace('8801', str(A)).replace('8802', str(B))
hits = []

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def go(self):
        n = int(self.headers.get('content-length') or 0); body = self.rfile.read(n).decode('utf-8', 'replace')
        port = self.server.server_port; hits.append(f'{port} {self.command} {self.path}')
        if self.path == '/' : out, ct = b'<!doctype html><title>t</title><h1>Test shop</h1><script>window.early=fetch("/early").then(r=>r.text()).catch(e=>"ERR "+e.message)</script>', 'text/html'
        elif self.path == '/sse': out, ct = b'data: real\n\n', 'text/event-stream'
        else: out, ct = json.dumps({'real': True, 'port': port, 'path': self.path, 'method': self.command, 'body': body, 'nested': {'a': 1, 'b': 2}, 'headers': {k.lower(): v for k, v in self.headers.items()}}).encode(), 'application/json'
        self.send_response(200); self.send_header('content-type', ct); self.send_header('content-length', str(len(out))); self.send_header('x-real', 'yes')
        if self.path.startswith('/cors'): self.send_header('access-control-allow-origin', '*')
        self.end_headers(); self.wfile.write(out)
    do_GET = do_POST = do_PUT = do_OPTIONS = go
for p in (A, B): threading.Thread(target=ThreadingHTTPServer(('127.0.0.1', p), H).serve_forever, daemon=True).start()

tmp = tempfile.mkdtemp(prefix='decoy-test-'); ext = os.path.join(tmp, 'ext'); shutil.copytree(SRC, ext)
mf = os.path.join(ext, 'manifest.json'); m = json.load(open(mf))
# A real user clicks Allow. The test copy gets localhost up front instead.
m['host_permissions'] = ['http://*.localhost/*', 'https://*.localhost/*'] if DOCS else ['http://localhost/*', 'http://127.0.0.1/*']; json.dump(m, open(mf, 'w'))

r1, w1 = os.pipe(); r2, w2 = os.pipe()
args = [CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--window-size=1360,900', '--user-data-dir=' + os.path.join(tmp, 'profile')]
if WIN:
    hr, hw = msvcrt.get_osfhandle(r1), msvcrt.get_osfhandle(w2)
    for h in (hr, hw): os.set_handle_inheritable(h, True)
    args.append(f'--remote-debugging-io-pipes={hr},{hw}'); extra = {}
else:
    # Chrome reads commands from descriptor 3 and answers on 4. Copy ours out of that range first so neither is overwritten.
    hr, hw = (fcntl.fcntl(f, fcntl.F_DUPFD_CLOEXEC, 20) for f in (r1, w2))
    extra = {'preexec_fn': lambda: (os.dup2(hr, 3), os.dup2(hw, 4))}
    if os.geteuid() == 0: args.append('--no-sandbox')  # Chrome refuses to start as root otherwise
proc = subprocess.Popen(args + ['about:blank'], close_fds=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **extra)
if not WIN: os.close(hr); os.close(hw)
os.close(r1); os.close(w2)
seq, replies, events = 0, {}, []; cv = threading.Condition()
def reader():
    buf = b''
    while True:
        try: d = os.read(r2, 1 << 20)
        except OSError: d = b''
        if not d: break
        buf += d
        while b'\0' in buf:
            x, buf = buf.split(b'\0', 1); j = json.loads(x)
            with cv:
                if 'id' in j: replies[j['id']] = j
                else: events.append(j)
                cv.notify_all()
threading.Thread(target=reader, daemon=True).start()
def cdp(method, params=None, sid=None, timeout=15):
    global seq; seq += 1; i = seq; o = {'id': i, 'method': method, 'params': params or {}}
    if sid: o['sessionId'] = sid
    data = json.dumps(o).encode() + b'\0'
    while data: data = data[os.write(w1, data):]
    with cv:
        if not cv.wait_for(lambda: i in replies, timeout): raise TimeoutError(method)
        j = replies.pop(i)
    if 'error' in j: raise RuntimeError(method + ': ' + j['error']['message'])
    return j['result']
def ev(sid, js):
    js = ports(js)
    r = cdp('Runtime.evaluate', {'expression': '(async()=>{' + js + '})()', 'awaitPromise': True, 'returnByValue': True, 'userGesture': True}, sid)
    if 'exceptionDetails' in r: return 'THROWN ' + r['exceptionDetails'].get('exception', {}).get('description', '?')
    return r['result'].get('value')
def until(test, what, limit=15):
    end = time.time() + limit
    while time.time() < end:
        try:
            if test(): return
        except RuntimeError: pass  # the page is changing
        time.sleep(.05)
    raise TimeoutError(what)
def attach(tid):
    s = cdp('Target.attachToTarget', {'targetId': tid, 'flatten': True})['sessionId']
    cdp('Runtime.enable', None, s); return s
def tab(url):
    s = attach(cdp('Target.createTarget', {'url': url})['targetId']); cdp('Page.enable', None, s); time.sleep(1.2); return s
def shot(sid, name):
    if SHOTS: cdp('Page.bringToFront', None, sid); open(os.path.join(SHOTS, name + '.png'), 'wb').write(base64.b64decode(cdp('Page.captureScreenshot', None, sid)['data']))
bad = 0; total = 0
def ok(name, cond, got=''):
    global bad, total; total += 1
    if not cond: bad += 1
    print(('ok    ' if cond else 'FAIL  ') + name + ('' if cond else '  -> ' + str(got)[:600]))

try:
    eid = cdp('Extensions.loadUnpacked', {'path': ext})['id']; time.sleep(1.5)
    work = tab(f'chrome-extension://{eid}/workspace.html')
    page = tab(ports('http://localhost:8801/'))
    def use(*rules, **o):
        """Save these mocks as the only scenario and reload the page."""
        ev(work, 'await chrome.storage.session.set({log:[]});await chrome.storage.session.remove("errors");await chrome.storage.local.set({on:%s,rec:true,scene:"s",scenes:[{id:"s",name:"Test",rules:%s}]});' % (json.dumps(o.get('on', True)), json.dumps([{'id': f'r{i}', 'name': f'r{i}', **r} for i, r in enumerate(rules)])))
        # The background worker writes "errors" once the browser has taken the new rules.
        until(lambda: ev(work, 'return "errors" in await chrome.storage.session.get("errors")') is True, 'rules applied')
        ev(page, 'window.oldPage=1'); hits.clear(); cdp('Page.reload', None, page)
        until(lambda: ev(page, 'return !window.oldPage&&document.readyState==="complete"') is True, 'page reloaded')
    J = lambda o: {'JSON': json.dumps(o)}
    X = '''const xhr=(m,u,o={})=>new Promise(ok=>{const x=new XMLHttpRequest(),ev=[];x.open(m,u);for(const[k,v]of Object.entries(o.h||{}))x.setRequestHeader(k,v);if(o.rt)x.responseType=o.rt;if(o.to)x.timeout=o.to;x.onreadystatechange=()=>ev.push(x.readyState);for(const n of['load','error','abort','timeout'])x['on'+n]=()=>ev.push(n);x.onloadend=()=>ok({s:x.status,st:x.statusText,r:o.rt==='blob'?x.response.size:x.response,ev,h:x.getResponseHeader('x-a'),all:x.getAllResponseHeaders()});x.send(o.b);if(o.abort)setTimeout(()=>x.abort(),o.abort)});'''

    if PART == 1:
        use({'url': '/early', 'type': 'Text', 'bodies': {'Text': 'early mock'}}, {'url': '/v1/items', 'method': 'GET', 'status': 201, 'bodies': {'JSON': '{"p":"{{query.page}}","id":"{{uuid}}","n":"{{name}}"}'}, 'res': [{'op': 'Set', 'n': 'X-A', 'v': 'hi'}]})
        ok('request fired before the page finished loading is mocked', ev(page, 'return await early') == 'early mock', ev(page, 'return await early'))
        r = ev(page, 'const r=await fetch("/v1/items?page=7&q=%22");return [r.status,r.statusText,r.headers.get("x-a"),r.headers.get("content-type"),r.url,r.ok,await r.json()]')
        ok('fetch mock: status, headers, url, fake data', r[:4] == [201, 'Created', 'hi', 'application/json'] and r[4].endswith('/v1/items?page=7&q=%22') and r[6]['p'] == '7' and len(r[6]['id']) == 36 and ' ' in r[6]['n'], r)
        ok('mocked call never reaches the server', not any('/v1/items' in h for h in hits), hits)
        r = ev(page, X + 'return await xhr("GET","/v1/items?page=2",{rt:"json"})')
        ok('XHR mock with events in order', r['s'] == 201 and r['r']['p'] == '2' and r['ev'] == [1, 2, 3, 4, 'load'] or r['ev'] == [2, 3, 4, 'load'] and r['h'] == 'hi', r)
        r = ev(page, 'const r=await fetch(new Request("/v1/items",{method:"POST",body:"abc"}));return await r.json()')
        ok('other method goes to the real server with its body', r['real'] and r['body'] == 'abc', r)
        r = ev(page, X + 'return await xhr("POST","/v1/items",{b:"zz",h:{"X-Q":"1"}})')
        ok('real XHR is untouched', json.loads(r['r'])['body'] == 'zz' and json.loads(r['r'])['headers']['x-q'] == '1', r)

        use({'url': '/v1/items', 'bodies': J({'m': 1})}, on=False)
        ok('master switch off means real replies', ev(page, 'return (await (await fetch("/v1/items")).json()).real') is True)
        use({'url': '/v1/items', 'bodies': J({'m': 1}), 'on': False})
        ok('single mock off means real replies', ev(page, 'return (await (await fetch("/v1/items")).json()).real') is True)

        for t, b, ct in [('Text', 'x', 'text/plain'), ('HTML', '<b>', 'text/html'), ('XML', '<a/>', 'application/xml'), ('CSV', 'a,b', 'text/csv')]:
            use({'url': '/t', 'type': t, 'bodies': {t: b}}); r = ev(page, 'const r=await fetch("/t");return [r.headers.get("content-type"),await r.text()]')
            ok(f'{t} reply', r[0].startswith(ct) and r[1] == b, r)
        use({'url': '/f', 'type': 'File', 'file': {'name': 'a.png', 'type': 'image/png', 'data': base64.b64encode(bytes(range(256))).decode()}})
        r = ev(page, X + 'const b=await(await fetch("/f")).blob();return [b.type,b.size,(await xhr("GET","/f",{rt:"blob"})).r]'); ok('file reply', r == ['image/png', 256, 256], r)
        use({'url': '/e', 'type': 'Empty', 'status': 204}); r = ev(page, X + 'const r=await fetch("/e");return [r.status,await r.text(),(await xhr("GET","/e")).s]'); ok('204 empty reply', r == [204, '', 204], r)

        use({'url': '/sse', 'type': 'Stream', 'bodies': {'Stream': 'data: one\n\nevent: done\ndata: {"a":1}\n\n'}})
        r = ev(page, 'return await new Promise(ok=>{const o=[],e=new EventSource("/sse");e.onopen=()=>o.push("open");e.onmessage=x=>o.push(x.data);e.addEventListener("done",x=>{o.push(x.data);e.close();ok(o)});setTimeout(()=>ok(o),4000)})'); ok('EventSource stream mock', r == ['open', 'one', '{"a":1}'], r)
        r = ev(page, 'const t0=performance.now(),rd=(await fetch("/sse")).body.getReader();let n=0;while(!(await rd.read()).done)n++;return [n,performance.now()-t0]'); ok('fetch stream arrives in pieces', r[0] == 2 and r[1] > 200, r)
        use({'url': '/other', 'type': 'Empty'}); r = ev(page, 'return await new Promise(ok=>{const e=new EventSource("/sse");e.onmessage=x=>{e.close();ok(x.data)};setTimeout(()=>ok("none"),4000)})'); ok('real EventSource still works', r == 'real', r)

    if PART == 2:
        use({'url': '/a', 'delay': 600, 'bodies': J(1)}); r = ev(page, 'const t=performance.now();await fetch("/a");return performance.now()-t'); ok('delay', 580 < r < 1500, r)
        r = ev(page, 'const c=new AbortController();setTimeout(()=>c.abort(),50);try{await fetch("/a",{signal:c.signal})}catch(e){return e.name}'); ok('page can abort a delayed mock', r == 'AbortError', r)
        r = ev(page, X + 'return [(await xhr("GET","/a",{abort:50})).ev,(await xhr("GET","/a",{to:80})).ev]'); ok('XHR abort and timeout events', r[0][-1] == 'abort' and r[1][-1] == 'timeout', r)
        use({'url': '/off', 'fail': 'Offline'}, {'url': '/can', 'fail': 'Cancelled'}, {'url': '/tim', 'fail': 'Timeout'})
        r = ev(page, X + 'const f=u=>fetch(u,{signal:AbortSignal.timeout(500)}).then(()=>"ok",e=>e.name);return [await f("/off"),await f("/can"),await f("/tim"),(await xhr("GET","/off")).ev.at(-1)]'); ok('offline, cancelled, timeout', r == ['TypeError', 'AbortError', 'TimeoutError', 'error'], r)
        use({'url': '/l'}, {'url': '/s', 'steps': [500, 429, 200], 'bodies': J({'fine': 1})}); r = ev(page, 'const o=[];for(let i=0;i<4;i++){const r=await fetch("/s");o.push(r.status,Object.keys(await r.json())[0])}return o'); ok('replies in order, last repeats', r == [500, 'error', 429, 'error', 200, 'fine', 200, 'fine'], r)
        use({'url': '/c', 'chance': 0}, {'url': '/l', 'match': {'limit': '1'}, 'bodies': J({'m': 1})}); r = ev(page, 'const g=async u=>!!(await(await fetch(u)).json()).real;return [await g("/c"),await g("/l"),await g("/l")]'); ok('chance 0% and use limit', r == [True, False, True], r)

        use({'url': '/m', 'match': {'query': 'a=1', 'header': 'X-T: demo', 'body': '"plan":"pro"'}, 'bodies': J({'hit': 1})})
        r = ev(page, 'const g=async(u,h,b)=>!!(await(await fetch(u,{method:"POST",headers:h,body:b})).json()).hit;const b=\'{"plan":"pro"}\',h={"x-t":"demo"};return [await g("/m?a=1",h,b),await g("/m?a=2",h,b),await g("/m?a=1",{},b),await g("/m?a=1",h,"{}")]'); ok('query, header and body conditions', r == [True, False, False, False], r)
        use({'url': '/graphql', 'match': {'gql': 'Cart'}, 'bodies': J({'hit': 1})})
        r = ev(page, X + 'const g=async q=>!!(await(await fetch("/graphql",{method:"POST",body:JSON.stringify({query:q})})).json()).hit;return [await g("query Cart { a }"),await g("query Other { a }"),JSON.parse((await xhr("POST","/graphql",{b:\'{"operationName":"Cart"}\'})).r).hit]'); ok('GraphQL operation', r == [True, False, 1], r)
        use({'url': '/x', 'match': {'site': 'elsewhere.test'}}, {'url': '/y', 'match': {'site': 'localhost'}, 'bodies': J({'hit': 1})}); r = ev(page, 'const g=async u=>!!(await(await fetch(u)).json()).hit;return [await g("/x"),await g("/y")]'); ok('only on this site', r == [False, True], r)
        use({'how': 'exact', 'url': '/v1/a', 'bodies': J({'k': 'exact'})}, {'how': 'wildcard', 'url': '/v2/*/z', 'bodies': J({'k': 'wild'})}, {'how': 'regex', 'url': r'/v3/\d+$', 'bodies': J({'k': 'regex'})}, {'url': '/v1/', 'bodies': J({'k': 'low'})})
        r = ev(page, 'const g=async u=>(await(await fetch(u)).json()).k||"real";return [await g("/v1/a?x=1"),await g("/v1/ab"),await g("/v2/9/z"),await g("/v2/9/zz"),await g("/v3/12"),await g("/v3/1a")]'); ok('exact, wildcard, regex and list order', r == ['exact', 'low', 'wild', 'real', 'regex', 'real'], r)

    if PART == 3:
        use({'url': '/v1', 'action': 'edit', 'edit': {'status': 503, 'type': 'JSON', 'text': '{"nested":{"b":9},"new":null}'}, 'res': [{'op': 'Set', 'n': 'X-A', 'v': 'r'}, {'op': 'Remove', 'n': 'x-real', 'v': ''}], 'req': [{'op': 'Set', 'n': 'Authorization', 'v': 'Bearer t'}, {'op': 'Set', 'n': 'User-Agent', 'v': 'Fake/1'}, {'op': 'Remove', 'n': 'Accept-Language', 'v': ''}, {'op': 'Add', 'n': 'X-Extra', 'v': 'e'}]})
        r = ev(page, 'const r=await fetch("/v1",{method:"POST",body:"keep"});return [r.status,r.headers.get("x-a"),r.headers.get("x-real"),await r.json()]'); d = r[3]
        ok('edit real reply: status, JSON fields, response headers', r[:3] == [503, 'r', None] and d['nested'] == {'a': 1, 'b': 9} and d['new'] is None and d['real'] and d['body'] == 'keep', r)
        ok('request headers set, added, removed on the wire', d['headers'].get('authorization') == 'Bearer t' and d['headers'].get('user-agent') == 'Fake/1' and 'accept-language' not in d['headers'] and d['headers'].get('x-extra') == 'e', d['headers'])
        use({'url': '/v1', 'action': 'edit', 'match': {'query': 'a=1'}, 'req': [{'op': 'Set', 'n': 'X-Sel', 'v': 'y'}]}); r = ev(page, 'const g=async u=>(await(await fetch(u,{method:"POST",body:"b"})).json());return [(await g("/v1?a=1")).headers["x-sel"],(await g("/v1?a=1")).body,(await g("/v1")).headers["x-sel"]||null]'); ok('conditional request header', r == ['y', 'b', None], r)

        use({'url': '127.0.0.1:8802/api', 'action': 'edit', 'res': [{'op': 'Set', 'n': 'Access-Control-Allow-Origin', 'v': '*'}]}); r = ev(page, 'return [await fetch("http://127.0.0.1:8802/api").then(r=>r.status,e=>e.name),await fetch("http://127.0.0.1:8802/no").then(r=>r.status,e=>e.name)]'); ok('Allow CORS works on a real cross-site call', r == [200, 'TypeError'], r)
        use({'url': 'localhost:8801/v2', 'action': 'redirect', 'to': 'http://127.0.0.1:8802/cors'}); r = ev(page, 'const d=await(await fetch("/v2/items?x=1")).json();return [d.port,d.path]'); ok('redirect keeps the rest of the address', r == [B, '/cors/items?x=1'], r)
        use({'url': '/v2', 'action': 'redirect', 'to': 'http://localhost:8801/moved', 'delay': 100}, {'how': 'wildcard', 'url': '/w/*/x', 'action': 'redirect', 'to': 'http://localhost:8801/n/$1'}); r = ev(page, 'const g=async u=>(await(await fetch(u)).json()).path;return [await g("/v2/items"),await g("/w/55/x")]'); ok('delayed redirect and wildcard $1', len(r) == 2 and r[0].endswith('/moved/items') and r[1] == '/n/55', r)
        use({'url': '/pic', 'action': 'block'}, {'url': '/cb', 'action': 'block', 'match': {'query': 'z'}}); r = ev(page, 'const g=u=>fetch(u).then(()=>"ok",e=>e.name);return [await g("/pic"),await g("/cb?z=1"),await g("/cb"),await new Promise(o=>{const i=new Image;i.onerror=()=>o("err");i.src="/pic.png"})]'); ok('block, including images', r == ['TypeError', 'TypeError', 'ok', 'err'] and not any('/pic' in h for h in hits), [r, hits])
        use({'url': '(?=x)a', 'how': 'regex', 'action': 'block'}, {'url': '/ok', 'action': 'block'}); r = ev(page, 'return await fetch("/ok").then(()=>"ok",e=>e.name)'); e = ev(work, 'return (await chrome.storage.session.get("errors")).errors'); ok('one unsupported regex does not break other mocks, and is reported', r == 'TypeError' and list(e) == ['r0'], [r, e])

        use({'url': '/mocked', 'bodies': J({'a': 1})}); ev(page, X + 'await fetch("/mocked");await fetch("/v9/things?q=1");await xhr("GET","/v9/xhr");return 1'); time.sleep(.6)
        log = ev(work, 'return (await chrome.storage.session.get("log")).log'); by = {re.sub(r'^http://[^/]+|\?.*', '', l['url']): l for l in log}
        ok('live requests logged, mocks marked', by['/mocked']['rule'] == 'r0' and not by['/v9/things']['rule'] and '"real"' in by['/v9/things']['body'] and '/v9/xhr' in by, log)
        ev(work, 'document.querySelector("[data-k=navlive]").click()'); time.sleep(.3); shot(work, 'live')
        ev(work, '[...document.querySelectorAll("#live tr")].find(t=>t.textContent.includes("/v9/things")).querySelector("button").click()'); time.sleep(.6)
        hits.clear(); r = ev(page, 'return [await(await fetch("/v9/things?q=1")).json()]'); ok('"Mock this" works at once, without a reload', r[0]['real'] and not any('/v9/things' in h for h in hits), [r, hits])

        # Workspace controls
        cdp('Page.bringToFront', None, work)
        ev(work, 'document.getElementById("body").value=\'{"typed":1}\';document.getElementById("body").dispatchEvent(new Event("input"))'); time.sleep(.7)
        ok('typing in the editor reaches the page', ev(page, 'return (await(await fetch("/v9/things")).json()).typed') == 1, ev(work, 'return (await Decoy.load()).scenes[0].rules[0]'))
        n = lambda: ev(work, 'return (await Decoy.load()).scenes[0].rules.length'); clk = lambda t: ev(work, f'[...document.querySelectorAll("button")].find(b=>b.textContent==={json.dumps(t)}).click();await new Promise(r=>setTimeout(r,200))')
        a = n(); clk('Duplicate'); b = n(); clk('Delete'); c = n(); clk('Undo'); ok('duplicate, delete, undo', [a, b, c, n()] == [2, 3, 2, 3], [a, b, c, n()])
        for t in ['Response', 'Headers', 'Matching', 'Behaviour']: clk(t); shot(work, t.lower())
        r = ev(work, '''const c=Importer.curl("curl 'https://a.test/v1/x?y=1' -H 'A: b' --data-raw '{\\"q\\":1}' --compressed");
          const h=Importer.file(JSON.stringify({log:{entries:[{request:{method:"GET",url:"https://a.test/v1/h?z=1"},response:{status:200,headers:[{name:"X-Y",value:"1"},{name:"Set-Cookie",value:"s"}],content:{mimeType:"application/json",text:"{\\"a\\":1}"}}}]}}),"s.har");
          const o=Importer.file(JSON.stringify({openapi:"3.0.0",info:{title:"Shop"},servers:[{url:"https://a.test/v1"}],paths:{"/i/{id}":{get:{responses:{200:{content:{"application/json":{schema:{$ref:"#/components/schemas/I"}}}}}}},"/i/new":{get:{responses:{204:{}}}}},components:{schemas:{I:{type:"object",properties:{id:{type:"string",format:"uuid"},self:{$ref:"#/components/schemas/I"}}}}}}),"o.json");
          const p=Importer.file(JSON.stringify({info:{name:"P"},item:[{item:[{name:"Get",request:{method:"GET",url:{raw:"{{base}}/users/:id?x=1"}},response:[{code:404,header:[{key:"Content-Type",value:"application/json"}],body:"{}"}]}]}]}),"p.json");
          const sc=Decoy.scene({name:"E",rules:[{url:"/a",req:[{op:"Set",n:"Authorization",v:"SECRET"}]}]}),x=Importer.exportScene(sc,false),back=Importer.file(x,"e.json");
          return [[c.method,c.url],[h.rules[0].url,h.rules[0].res.length,h.rules[0].bodies.JSON],o.rules.map(r=>[r.url,r.status,r.type]),[p.rules[0].url,p.rules[0].how,p.rules[0].status],x.includes("SECRET"),back.rules[0].url]''')
        ok('imports and export', r[0] == ['POST', 'https://a.test/v1/x'] and r[1][:2] == ['https://a.test/v1/h', 1] and r[2][0] == ['https://a.test/v1/i/new', 204, 'Empty'] and r[2][1][0] == 'https://a.test/v1/i/*' and r[3] == ['/users/*', 'wildcard', 404] and r[4] is False and r[5] == '/a', r)
        for v in ('import', 'sites'): ev(work, f'document.querySelector("[data-k=nav{v}]").click()'); time.sleep(.2); shot(work, v)
        r = ev(work, 'const o=[];for(const h of ["localhost","127.0.0.1","www.shop.test","api.shop.co.uk"])o.push(typeof await Decoy.hasSite(h));return o'); ok('site access patterns are accepted by the browser', r == ['boolean'] * 4, r)
        pop = tab(f'chrome-extension://{eid}/popup.html'); cdp('Emulation.setDeviceMetricsOverride', {'width': 390, 'height': 560, 'deviceScaleFactor': 1, 'mobile': False}, pop); shot(pop, 'popup')
        ok('popup draws', 'mocks on' in (ev(pop, 'return document.body.innerText') or ''), ev(pop, 'return document.body.innerText'))
    if DOCS:
        shop = {'id': 'shop', 'name': 'Shop checkout', 'rules': [
            {'id': 'cart', 'name': 'Cart with two items', 'method': 'GET', 'url': '/v1/cart', 'bodies': {'JSON': json.dumps({'id': '{{uuid}}', 'customer': '{{name}}', 'items': [{'sku': 'MUG-01', 'qty': 2, 'price': 9.5}, {'sku': 'TEE-07', 'qty': 1, 'price': 18}], 'total': 37}, indent=2)}, 'res': [{'op': 'Set', 'n': 'X-Mocked-By', 'v': 'Decoy'}]},
            {'id': 'pay', 'name': 'Payment fails, then works', 'method': 'POST', 'url': '/v1/payments', 'steps': [500, 429, 200], 'delay': 800, 'bodies': {'JSON': '{"paid": true}'}},
            {'id': 'user', 'name': 'Signed in as admin', 'url': '/v1/me', 'action': 'edit', 'edit': {'type': 'JSON', 'text': '{"role": "admin"}'}, 'req': [{'op': 'Set', 'n': 'Authorization', 'v': 'Bearer test-token'}, {'op': 'Set', 'n': 'Accept-Language', 'v': 'fr'}, {'op': 'Remove', 'n': 'X-Debug', 'v': ''}], 'res': [{'op': 'Set', 'n': 'Cache-Control', 'v': 'no-store'}]},
            {'id': 'ads', 'name': 'Block tracking', 'url': '/track', 'action': 'block'}]}
        ev(work, 'await chrome.storage.session.set({log:[]});await chrome.storage.local.set({on:true,rec:true,scene:"shop",scenes:[%s]});location.reload()' % json.dumps(shop)); time.sleep(1.2)
        cdp('Page.reload', None, page); time.sleep(.8)
        ev(work, 'await chrome.storage.session.set({log:[]})'); time.sleep(.3)
        ev(page, 'for(const[u,m]of[["/v1/cart"],["/v1/me"],["/v1/payments","POST"],["/v1/products?page=1"],["/v1/shipping?zip=10115"]])await fetch(u,{method:m||"GET"}).catch(()=>{});await fetch("/track").catch(()=>{})'); time.sleep(.8)
        click = lambda k: (ev(work, f'document.querySelector({json.dumps(chr(91) + "data-k=" + json.dumps(k) + chr(93))}).click()'), time.sleep(.4))
        for rule, name in [('cart', 'Response'), ('user', 'Headers'), ('cart', 'Matching'), ('pay', 'Behaviour')]: click('item' + rule); click('tab' + name); shot(work, name.lower())
        for v in ('live', 'import', 'sites'): click('nav' + v); shot(work, v)
        inst = tab('chrome://extensions/'); cdp('Emulation.setDeviceMetricsOverride', {'width': 1100, 'height': 420, 'deviceScaleFactor': 1, 'mobile': False}, inst)
        ev(inst, 'document.querySelector("extensions-manager").shadowRoot.querySelector("extensions-toolbar").shadowRoot.querySelector("#devMode").click()'); time.sleep(.8); shot(inst, 'install')
        # A real popup acts on the tab behind it. Opened as a page it would see itself, so name the tab for it.
        for name, host in [('popup-turn-on', 'shop.example.com'), ('popup', 'localhost')]:
            pop = tab('about:blank'); cdp('Emulation.setDeviceMetricsOverride', {'width': 390, 'height': 900, 'deviceScaleFactor': 2, 'mobile': False}, pop)
            cdp('Page.addScriptToEvaluateOnNewDocument', {'source': f'if(self.chrome&&chrome.tabs)chrome.tabs.query=async()=>[{{id:1,url:"http://{host}/"}}]'}, pop)
            cdp('Page.navigate', {'url': f'chrome-extension://{eid}/popup.html'}, pop); time.sleep(.8)
            cdp('Emulation.setDeviceMetricsOverride', {'width': 390, 'height': int(ev(pop, 'return Math.ceil(document.body.getBoundingClientRect().height)')), 'deviceScaleFactor': 2, 'mobile': False}, pop); shot(pop, name)
    errs = [e['params']['exceptionDetails'].get('exception', {}).get('description', '') for e in events if e['method'] == 'Runtime.exceptionThrown']
    ok('no script errors anywhere', not errs, errs)
finally:
    try: cdp('Browser.close', timeout=5)
    except Exception: pass
    try: proc.wait(10)
    except Exception: proc.kill()
    shutil.rmtree(tmp, ignore_errors=True)
print(f'\n{total - bad} of {total} passed'); sys.exit(bool(bad))
