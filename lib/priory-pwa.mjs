import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export const parkSlug = 'priory-hill-guest-app-demo';
const root = '/' + parkSlug + '/';
const digest = data => createHash('sha256').update(data).digest('hex');
const sourceHash = 'e150ea140110b968310bb2cd4f53d93b2cdf2517f917e18f32756997874382ed';
const assets = ['manifest.webmanifest','icon-192.png','icon-512.png','apple-touch-icon.png'];
const routes = new Set(['', 'index.html', 'offline.html', 'sw.js', ...assets]);

// Runs in the trusted outer page. The uploaded park UI stays in an opaque sandbox.
function boot() {
  const frame = document.querySelector('iframe');
  const banner = document.querySelector('#status');
  const savedCopy = document.body.hasAttribute('data-saved');
  let promptEvent, installed = false, failed = false, retry = false;
  const standalone = matchMedia('(display-mode: standalone)');
  function sync() {
    frame.contentWindow.postMessage({park:'state', available:!!promptEvent,
      installed:installed || standalone.matches || navigator.standalone === true}, '*');
  }
  function status() {
    const offline = !navigator.onLine;
    banner.hidden = !(offline || savedCopy || failed);
    banner.querySelector('span').textContent = offline ? 'Offline · Demo only. Nothing will be sent.'
      : savedCopy ? 'Saved demo · Reopen online for the latest version.'
      : failed ? 'Offline access unavailable on this device.' : '';
    banner.querySelector('button').hidden = offline || !savedCopy;
  }
  banner.querySelector('button').onclick = () => location.reload();
  addEventListener('offline', status);
  addEventListener('online', () => {status(); if (retry) start()});
  status();
  frame.addEventListener('load', sync);
  standalone.addEventListener?.('change',sync);
  addEventListener('beforeinstallprompt', e => {e.preventDefault(); promptEvent=e; sync()});
  addEventListener('appinstalled', () => {installed=true; promptEvent=null; sync()});
  addEventListener('message', async e => {
    if (e.source !== frame.contentWindow || e.origin !== 'null') return;
    if (e.data === 'park-ready') return sync();
    if (e.data !== 'park-install') return;
    let outcome='unavailable';
    const offer=promptEvent;
    if (offer && navigator.userActivation?.isActive !== false) {
      promptEvent=null;
      try { await offer.prompt(); outcome=(await offer.userChoice).outcome } catch {}
    }
    frame.contentWindow.postMessage({park:'result',outcome},'*');
    sync();
  });
  async function start() {
    retry=false;
    try {
      const reg=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
      const check=()=>{
        failed=!reg.active && !reg.installing && !reg.waiting;
        retry=failed;
        status();
      };
      const watch=()=>{reg.installing?.addEventListener('statechange',check);check()};
      reg.addEventListener('updatefound', watch);
      watch();
    } catch {failed=true; retry=true; status()}
  }
  start();
}

// Only installation state crosses the frame boundary, never form data.
function bridge() {
  let resolve;
  addEventListener('message', e=>{
    if (e.source!==parent || !e.data) return;
    if (e.data.park==='result') {
      resolve?.({outcome:e.data.outcome});
      resolve=null;
    }
    if (e.data.park!=='state') return;
    if (e.data.installed) return dispatchEvent(new Event('appinstalled'));
    window.parkInstallEvent=e.data.available ? {
      prompt:()=>new Promise(done=>{resolve=done;parent.postMessage('park-install','*')})
    } : null;
    if (window.parkInstallEvent) dispatchEvent(new Event('park-install-ready'));
  });
  parent.postMessage('park-ready','*');
}

// Cache a clean, token-free shell, never the online document or arbitrary requests.
function worker(version, files) {
  const scope=self.registration.scope;
  const prefix='ivory-priory-guest-';
  const name=prefix+version;
  const urls=files.map(f=>new URL(f,scope).href);
  const offline=new URL('offline.html',scope).href;
  self.addEventListener('install', event => event.waitUntil((async()=>{
    const cache=await caches.open(name);
    try {
      const resources=await Promise.all([offline,...urls].map(async url=>{
        const response=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error'});
        if (response.status!==200 || response.headers.get('X-Park-Release')!==version)
          throw Error('Incomplete park release');
        return [url,response];
      }));
      for(const [url,response] of resources) await cache.put(url,response);
    } catch(err) {await caches.delete(name);throw err}
  })()));
  self.addEventListener('activate',event=>event.waitUntil((async()=>{
    for(const key of await caches.keys()) if(key.startsWith(prefix) && key!==name) await caches.delete(key);
    await self.clients.claim();
  })()));
  self.addEventListener('fetch',event=>{
    const req=event.request;
    if(req.method!=='GET')return;
    const url=new URL(req.url);
    url.search='';url.hash='';
    if(req.mode==='navigate' && [scope,scope+'index.html'].includes(url.href)){
      event.respondWith((async()=>{
        try {
          const response=await fetch(req);
          if(response.status<500){
            if([404,410].includes(response.status) ||
              (response.ok && !response.headers.has('X-Park-Release'))){
              await caches.delete(name);
              await self.registration.unregister();
            }
            return response;
          }
          return (await caches.match(offline,{cacheName:name})) || response;
        } catch {
          return (await caches.match(offline,{cacheName:name})) || Response.error();
        }
      })());
    } else if(urls.includes(req.url)){
      event.respondWith(fetch(req).catch(()=>caches.match(req.url,{cacheName:name})));
    }
  });
}

const script = fn => '('+fn.toString()+')();';
const escape = text => text.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const hashScript = js => "'sha256-"+createHash('sha256').update(js.replace(/\r\n?/g,'\n')).digest('base64')+"'";

function build(source) {
  const manifest=JSON.parse(Buffer.from(source.match(/manifest\+json;base64,([^"]+)/)[1],'base64'));
  const resources=new Map();
  const png=(file,src)=>resources.set(file,['image/png',Buffer.from(src.split(',')[1],'base64')]);
  for(const icon of manifest.icons){
    const file='icon-'+parseInt(icon.sizes,10)+'.png';
    png(file,icon.src);
    icon.src=root+file;
  }
  png('apple-touch-icon.png',source.match(/rel="apple-touch-icon"[^>]+href="([^"]+)"/)[1]);
  Object.assign(manifest,{id:root,start_url:root,scope:root,short_name:'Priory Hill',display:'standalone'});
  resources.set('manifest.webmanifest',['application/manifest+json',JSON.stringify(manifest)]);
  const inner=source.replace(/<link rel="manifest"[^>]+>/,'')
    .replace(/<script>[^]*?<\/script>/,()=>'<script>'+script(bridge)+'</script>')
    .replace('window.parkInstallEvent && android','window.parkInstallEvent')
    .replace('if(android&&panel.open','if(panel.open')
    .replace('if(desktop){', "if(desktop || (mode==='native' && device==='desktop')){nativeButton=mode==='native';")
    .replace('Get the app on your phone','Get the park app')
    .replace('Scan this code with your camera to open the guest and resident demo.', 'Scan with your phone to open the guest and resident demo.')
    .replace("shapes.save+'Install app'", "shapes.save+(device==='desktop'?'Install on this computer':'Install app')")
    .replace('Open your passes and see what’s on without scanning the code again.', 'Open the park demo from your Home Screen and explore it offline after the first download.')
    ;
  const hashes=[hashScript(script(boot)),...Array.from(inner.matchAll(/<script>([^]*?)<\/script>/g),m=>hashScript(m[1]))];
  const policy="default-src 'none'; base-uri 'none'; frame-ancestors 'self'; object-src 'none'; "+
    "script-src 'self' "+hashes.join(' ')+"; style-src 'unsafe-inline'; img-src 'self' data: blob:; "+
    "font-src data:; frame-src 'self' about:; manifest-src 'self'; worker-src 'self'; connect-src 'self'; form-action 'none'";
  const before=`<!doctype html><html lang="en-GB"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Priory Hill &amp; Nutts Farm | Guest &amp; resident app</title>
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#292759">
<meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Priory Hill">
<link rel="manifest" href="./manifest.webmanifest"><link rel="icon" href="./icon-192.png">
<link rel="apple-touch-icon" sizes="180x180" href="./apple-touch-icon.png">
<style>*{box-sizing:border-box}body{height:100vh;height:100dvh;margin:0;background:#f7f5ef;display:flex;flex-direction:column;
padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
iframe{flex:1;min-height:0;width:100%;border:0}#status{background:#292759;color:white;text-align:center;padding:9px 10px;font:500 14px/1.4 system-ui}
button{border:0;border-radius:18px;background:#ffb330;color:#201f48;margin-left:8px;padding:9px 14px;font-weight:bold;cursor:pointer}</style></head>`;
  const after=`<div id="status" hidden role="status"><span></span><button hidden>Reload</button></div>
<iframe title="Priory Hill guest and resident app" sandbox="allow-forms allow-popups allow-downloads allow-scripts" srcdoc="${escape(inner)}"></iframe>
<script>${script(boot)}</script>`;
  const offline=before+'<body data-saved>'+after+'</body></html>';
  const release=digest(offline+worker.toString()+policy+resources.get('manifest.webmanifest')[1]).slice(0,20);
  resources.set('offline.html',['text/html; charset=utf-8',offline]);
  resources.set('sw.js',['text/javascript; charset=utf-8','('+worker.toString()+')('+JSON.stringify(release)+','+JSON.stringify(assets)+');']);
  return {release,policy,resources,online:before+'<body>'+after};
}

let compiled;
export async function servePark(req,res,pathname,file,tracker) {
  if (!pathname.startsWith(root) || !routes.has(pathname.slice(root.length))) return false;
  const route=pathname.slice(root.length);
  const bytes=await readFile(file);
  // An edited / replaced upload must fall back to the regular sandbox.
  if (digest(bytes)!==sourceHash) return false;
  compiled ??= build(bytes.toString('utf8'));
  const {policy,resources,release,online}=compiled;
  const [type,body]=resources.get(route) || ['text/html; charset=utf-8',online+tracker()+'</body></html>'];
  const headers={'Content-Type':type,'Content-Length':Buffer.byteLength(body),
    'Cache-Control':resources.has(route)?'no-cache':'no-store','X-Park-Release':release};
  if (type.startsWith('text/html')) headers['Content-Security-Policy']=policy;
  if (route==='sw.js') {
    headers['Service-Worker-Allowed']=root;
    headers['Content-Security-Policy']="default-src 'none'; connect-src 'self'";
  }
  res.writeHead(200,headers);
  res.end(req.method==='HEAD'?undefined:body);
  return true;
}
