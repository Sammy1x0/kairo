"""Run under a local GTK display with Python 3, WebKitGTK 4.1 and git. No live calls."""
from ctypes import CDLL,c_char_p,c_int,c_void_p
from subprocess import check_output
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
import threading,time,json,sys
root=Path(__file__).resolve().parents[1]
def git(*args):
 return check_output(["git",*args],cwd=root).strip()
ref=git("rev-parse","--verify","--end-of-options",(sys.argv[1] if len(sys.argv)>1 else "origin/feed")+"^{commit}").decode()
fixtures={name:git("show",ref+":"+name) for name in ["mt5.json","live.json","fast.json"]}
clock=json.loads(fixtures["live.json"])["t"]*1000
init="""<script>
window.faults=[];window.onerror=(m,x,l)=>faults.push([m,l]); window.onunhandledrejection=e=>faults.push(String(e.reason));
const nativeFetch=window.fetch.bind(window);
Date.now=()=>FEED_CLOCK;
localStorage.setItem("kairo_last","BTCUSD");
window.fetch=(u,o)=>{const name=u.split("?")[0].split("/").at(-1);
return ["mt5.json","live.json","fast.json"].includes(name)?nativeFetch("/"+name,o):Promise.reject(Error("offline"))};
</script>""".replace("FEED_CLOCK",str(clock))
page=(root/"index.html").read_text().replace('<script src="kairo-core.js">',init+'<script src="kairo-core.js">').replace("https://cdn.jsdelivr.net","'self'",1)
page=page.replace('</body>', '<script>'+(root/"tests/chart-smoke.js").read_text()+'</script></body>')
class Handler(BaseHTTPRequestHandler):
 def do_GET(self):
  p=self.path.split('?')[0][1:]
  if p=='':buf=page.encode(); mime='text/html'
  elif p in fixtures:buf=fixtures[p]; mime="application/json"
  elif p in [i.name for i in root.glob('kairo-*.js')]:buf=(root/p).read_bytes(); mime="text/javascript"
  else:self.send_error(404);return
  self.send_response(200)
  self.send_header("Content-Security-Policy","connect-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'")
  self.send_header('Content-Type',mime);self.end_headers();self.wfile.write(buf)
 def log_message(self,*a): pass
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
def fn(lib,n,r,*args):
 f=getattr(lib,n);f.argtypes=args;f.restype=r;return f
P=c_void_p;I=c_int;C=c_char_p
gtk=CDLL('libgtk-3.so.0')
web=CDLL('libwebkit2gtk-4.1.so.0')
fn(gtk,'gtk_init',None,P,P)(None,None)
for width,height in [(1366,850),(390,844)]:
 win=fn(gtk,'gtk_window_new',P,I)(0)
 fn(gtk,'gtk_window_set_default_size',None,P,I,I)(win,width,height)
 view=fn(web,'webkit_web_view_new',P)()
 fn(gtk,'gtk_container_add',None,P,P)(win,view)
 fn(gtk,'gtk_widget_show_all',None,P)(win)
 fn(web,'webkit_web_view_load_uri',None,P,C)(view,('http://127.0.0.1:%d/?feed=1'%server.server_port).encode())
 title=fn(web,'webkit_web_view_get_title',C,P);step=fn(gtk,'gtk_main_iteration_do',I,I)
 start=time.monotonic()
 while time.monotonic()-start<16:
  for j in range(15):step(0)
  val=(title(view) or b"").decode()
  if val.startswith(('RESULT','ERROR')):break
  time.sleep(.005)
 print(width,val,flush=True)
 fn(gtk,'gtk_widget_destroy',None,P)(win)
 if not val.startswith('RESULT') or json.loads(val[6:])["w"]!=width:sys.exit(1)
server.shutdown()
