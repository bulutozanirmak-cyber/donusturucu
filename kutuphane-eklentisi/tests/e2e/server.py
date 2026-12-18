import json, ssl, io, sys, os, threading
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from PIL import Image, ImageDraw, ImageFont
import fitz

FONT = sys.argv[1]
CONTAINER = 'c' * 32
HASHES = ['%032x' % (0xabc000 + i) for i in range(1, 7)]  # 6 sayfa
UPLOADS = []
STORE = {}

def page_png(n):
    img = Image.new('RGB', (900, 1200), 'white')
    d = ImageDraw.Draw(img)
    f = ImageFont.truetype(FONT, 42)
    d.text((60, 120), f"SAYFA {n}", fill='black', font=f)
    d.text((60, 220), "Türk Borçlar Kanunu şerhi", fill='black', font=f)
    d.text((60, 320), f"İçtihat ve öğreti {n}", fill='black', font=f)
    b = io.BytesIO(); img.save(b, 'PNG'); return b.getvalue()

def make_pdf():
    doc = fitz.open()
    p = doc.new_page(); p.insert_text((72, 100), "Metin katmanli sayfa: Hukuk devleti ilkesi ve temel haklar uzerine bir inceleme yazisi.", fontsize=11)
    p2 = doc.new_page()
    p2.insert_image(p2.rect, stream=page_png(99))
    return doc.tobytes()
PDF = make_pdf()

READER = """<!doctype html><html><head><title>Borçlar Hukuku Şerhi | Legalbank</title></head><body>
<h1>Borçlar Hukuku Şerhi</h1><div id=v><img id=pg width=450></div><button class="next" onclick="go(1)">Sonraki</button>
<script>
let pages=[], i=0;
const SAS='?sv=2024&sig=TEST';
function show(){ document.getElementById('pg').src='https://legalbooks.blob.core.windows.net/%s/'+pages[i]+'-M'+SAS; }
function go(d){ if(i+d<pages.length){ i+=d; show(); } }
fetch('/api/book/42/pages').then(r=>r.json()).then(j=>{ pages=j.pages.map(p=>p.guid); show(); });
</script></body></html>""" % CONTAINER

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body, ctype, extra=None):
        self.send_response(code); self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        host = self.headers.get('Host', '').split(':')[0]; u = urlparse(self.path)
        if host == 'www.legalbank.net':
            if u.path == '/kitap': return self.send(200, READER.encode(), 'text/html; charset=utf-8')
            if u.path == '/api/book/42/pages':
                return self.send(200, json.dumps({'book': CONTAINER, 'pages': [{'guid': h, 'no': n+1} for n, h in enumerate(HASHES)]}).encode(), 'application/json')
            if u.path == '/kitap2':
                import base64
                enc = base64.b64encode(json.dumps(HASHES).encode()).decode()
                page = READER.replace("fetch('/api/book/42/pages').then(r=>r.json()).then(j=>{ pages=j.pages.map(p=>p.guid); show(); });",
                                      "pages=JSON.parse(atob('%s')); show();" % enc).replace('Borçlar Hukuku Şerhi', 'Gizli Liste Kitabı')
                return self.send(200, page.encode(), 'text/html; charset=utf-8')
            if u.path == '/makale': return self.send(200, b'<!doctype html><title>Makale | Legalbank</title><h1>Bir Makale</h1><embed type="application/pdf" src="/dosya.pdf" width=600 height=800>', 'text/html; charset=utf-8')
            if u.path == '/dosya.pdf': return self.send(200, PDF, 'application/pdf')
        if host == 'www.hukukturk.com' and u.path == '/doktrin':
            body = '<!doctype html><title>Kira Hukuku Makalesi</title><nav><a href=#>Ana</a></nav><article><h1>Kira Hukuku Makalesi</h1>' + '<p>Kiracının temerrüdü halinde kiraya veren sözleşmeyi feshedebilir. ' * 20 + '</p></article>'
            return self.send(200, body.encode(), 'text/html; charset=utf-8')
        if host == 'legalbooks.blob.core.windows.net':
            parts = u.path.strip('/').split('/')
            q = parse_qs(u.query)
            if len(parts) == 2 and parts[0] == CONTAINER and q.get('sig') == ['TEST']:
                h = parts[1].split('-')[0]
                if h in HASHES: return self.send(200, page_png(HASHES.index(h) + 1), 'image/png')
            return self.send(403, b'denied', 'text/plain')
        if host == 'script.google.com':
            q = parse_qs(u.query)
            ok = q.get('token') == ['T' * 20]
            return self.send(200, json.dumps({'ok': ok, 'folder': 'DOKTRİN'} if ok else {'ok': False, 'error': 'Yetkisiz'}).encode(), 'application/json')
        if host == 'script.googleusercontent.com':
            k = parse_qs(u.query).get('k', [''])[0]
            return self.send(200, STORE.pop(k, b'{}'), 'application/json')
        if u.path == '/_uploads': return self.send(200, json.dumps(UPLOADS).encode(), 'application/json')
        self.send(404, b'yok', 'text/plain')
    def do_POST(self):
        host = self.headers.get('Host', '').split(':')[0]
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        if host == 'script.google.com':
            d = json.loads(body)
            if d.get('token') != 'T' * 20: res = {'ok': False, 'error': 'Yetkisiz'}
            else:
                UPLOADS.append({'name': d['name'], 'text': d['text']}); res = {'ok': True, 'name': d['name']}
            k = str(len(STORE) + len(UPLOADS)) + 'x'; STORE[k] = json.dumps(res).encode()
            # Apps Script gibi: 302 ile googleusercontent'e yönlendir
            return self.send(302, b'', 'text/html', {'Location': f'https://script.googleusercontent.com/macros/echo?k={k}'})
        self.send(404, b'', 'text/plain')

srv = ThreadingHTTPServer(('127.0.0.1', 8443), H)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(os.path.join(os.getcwd(), 'cert.pem'), os.path.join(os.getcwd(), 'key.pem'))
srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
print('ready', flush=True); srv.serve_forever()
