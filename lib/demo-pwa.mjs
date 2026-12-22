import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { deflateSync, crc32 } from 'node:zlib';

const assets = ['manifest.webmanifest','icon-192.png','icon-512.png','apple-touch-icon.png'];
const routes = new Set(['offline.html','sw.js',...assets]);
const digest = data=>createHash('sha256').update(data).digest('hex');
const park = 'priory-hill-guest-app-demo';
const directory = '.ivory-pwa/';
export function pwaRequest(parts, url) {
  if (parts.length===2 && parts[1]==='index.html' && !url.searchParams.has('__iv_frame')) return 'home';
  if (parts.length===3 && parts[1]==='.ivory-pwa' && routes.has(parts[2])) return parts[2];
  return null;
}
// Runs in the trusted outer page. The uploaded park UI stays in an opaque sandbox.
function boot() {
  const root=document.body.dataset.root;
  const bar=document.querySelector('#bar');
  const help=document.querySelector('dialog');
  const frame = document.querySelector('iframe');
  const banner = document.querySelector('#status');
  const savedCopy = document.body.hasAttribute('data-saved');
  let promptEvent, installed = false, failed = false, retry = false;
  const standalone = matchMedia('(display-mode: standalone)');
  function sync() {
    if(bar) bar.hidden=installed || standalone.matches || navigator.standalone===true;
    if(help?.open && (installed || promptEvent)) help.close();
    frame.contentWindow.postMessage({park:'state', available:!!promptEvent,
      installed:installed || standalone.matches || navigator.standalone === true}, '*');
  }
  function status() {
    const offline = !navigator.onLine;
    banner.hidden = !(offline || savedCopy || failed);
    banner.querySelector('span').textContent = offline ? 'Offline · Saved demo. Live services unavailable.'
      : savedCopy ? 'Saved demo · Reopen online for the latest version.'
      : failed ? 'Offline access unavailable on this device.' : '';
    banner.querySelector('button').hidden = offline || !savedCopy;
  }
  banner.querySelector('button').onclick = () => location.reload();
  addEventListener('offline', status);
  addEventListener('online', () => {status(); if (retry) start()});
  status();
  frame.addEventListener('load', sync);
  if (!savedCopy) {
    const child=new URL(location.href);
    child.searchParams.set('__iv_frame','1');
    frame.src=child.href;
  }
  sync();
  if (bar) {
    bar.querySelector('button').onclick=async()=>{
      if (promptEvent) {
        const offer=promptEvent;
        promptEvent=null;
        try {
          await offer.prompt();
          if ((await offer.userChoice).outcome==='accepted') installed=true;
          sync();
          return;
        } catch {}
      }
      const ua=navigator.userAgent;
      const apple=/iPad|iPhone|iPod/.test(ua) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints>1);
      help.querySelector('p').textContent=apple
        ? 'Open in Safari. Tap Share, then Add to Home Screen. Keep Open as Web App on if shown and tap Add.'
        : /SamsungBrowser/.test(ua)
        ? 'In Samsung Internet, open the menu and choose Add page to, then Home screen. You can also open this link in Chrome.'
        : /Android/.test(ua)
        ? 'Open this link in Chrome. Open the menu and choose Add to Home screen, then Install if offered.'
        : 'Open in Chrome or Edge and choose the install option in the address bar or browser menu. In Safari on Mac, choose File then Add to Dock.';
      help.showModal();
    };
    help.querySelector('button').onclick=()=>help.close();
  }
  standalone.addEventListener?.('change',sync);
  addEventListener('beforeinstallprompt', e => {e.preventDefault(); promptEvent=e; sync()});
  addEventListener('appinstalled', () => {installed=true; promptEvent=null; sync()});
  addEventListener('message', async e => {
    if (bar || e.source !== frame.contentWindow || e.origin !== 'null') return;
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
      const reg=await navigator.serviceWorker.register(root+'.ivory-pwa/sw.js',{scope:root,updateViaCache:'none'});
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
  const prefix='ivory-app:'+scope+':';
  const name=prefix+version;
  const urls=files.map(f=>new URL('.ivory-pwa/'+f,scope).href);
  const offline=new URL('.ivory-pwa/offline.html',scope).href;
  self.addEventListener('install', event => event.waitUntil((async()=>{
    const cache=await caches.open(name);
    try {
      const resources=await Promise.all([offline,...urls].map(async url=>{
        const response=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error'});
        if (response.status!==200 || response.headers.get('X-Demo-PWA')!==version)
          throw Error('Incomplete app release');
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
    if(req.method!=='GET' || req.destination==='iframe' || new URL(req.url).searchParams.has('__iv_frame'))return;
    const url=new URL(req.url);
    url.search='';url.hash='';
    if(req.mode==='navigate' && [scope,scope+'index.html'].includes(url.href)){
      event.respondWith((async()=>{
        try {
          const response=await fetch(req);
          if(response.status<500){
            if([404,410].includes(response.status) ||
              (response.ok && !response.headers.has('X-Demo-PWA'))){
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

// Reuse the park's own installation dialog and QR code. No access to Studio's origin.
export function parkUI(source) {
  if (!source.includes('window.parkInstallEvent') || !source.includes('id="parkAdd"')) return source;
  return source.replace(/<link rel="manifest"[^>]+>/,'')
    .replace(/<script>[^]*?<\/script>/,()=>'<script>'+script(bridge)+'</script>')
    .replace('window.parkInstallEvent && android','window.parkInstallEvent')
    .replace('if(android&&panel.open','if(panel.open')
    .replace('if(desktop){', "if(desktop || (mode==='native' && device==='desktop')){nativeButton=mode==='native';")
    .replace('Get the app on your phone','Get the park app')
    .replace('Scan this code with your camera to open the guest and resident demo.', 'Scan with your phone to open the guest and resident demo.')
    .replace("shapes.save+'Install app'", "shapes.save+(device==='desktop'?'Install on this computer':'Install app')")
    .replace('Open your passes and see what’s on without scanning the code again.', 'Open the park demo from your Home Screen and explore it offline after the first download.')
    ;
}

// Generate a small tile with the Ivory monogram for demos without their own icon.
function tile(n) {
  const u32=value=>{const b=Buffer.alloc(4);b.writeUInt32BE(value);return b};
  function chunk(type,bytes) {
    const b=Buffer.concat([Buffer.from(type),bytes]);
    return Buffer.concat([u32(bytes.length),b,u32(crc32(b))]);
  }
  const rgb=Buffer.alloc(n*(3*n+1));
  for(let j=0;j<n;j++) for(let i=0;i<n;i++){
    const x=i/n-.5,y=j/n-.5;
    const colour=(Math.abs(x)<.065 && Math.abs(y)<.265) || (Math.abs(x)<.16 && Math.abs(y)>.21 && Math.abs(y)<.265)
      ? 0xfff7e5 : (x-.2)**2+(y+.145)**2<.002 ? 0xf0b768 : 0x1c3142;
    rgb.writeUIntBE(colour,j*(n*3+1)+1+i*3,3);
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR',Buffer.concat([u32(n),u32(n),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(rgb)),chunk('IEND',Buffer.alloc(0))]);
}
const fallback=new Map([180,192,512].map(n=>[n,tile(n)]));
let parkIcons;
function iconsFromPark(source){
  const icons=new Map();
  const add=(n,uri)=>{
    if(!uri?.startsWith('data:image/png;base64,')) return;
    const bytes=Buffer.from(uri.split(',')[1],'base64');
    if(bytes.length>=24 && bytes.length<1024*1024 && bytes.readUInt32BE(0)===0x89504e47 &&
      bytes.readUInt32BE(16)===n && bytes.readUInt32BE(20)===n) icons.set(n,bytes);
  };
  try {
    const encoded=source.match(/manifest\+json;base64,([^"]+)/)?.[1];
    const data=JSON.parse(Buffer.from(encoded,'base64').toString());
    for(const icon of data.icons) add(parseInt(icon.sizes,10),icon.src);
    add(180,source.match(/rel="apple-touch-icon"[^>]+href="([^"]+)"/)?.[1]);
  } catch { /* Use the standard tile if the file has been replaced. */ }
  return icons;
}

const style=`
*{box-sizing:border-box}body{height:100vh;height:100dvh;margin:0;background:#f7f5ef;display:flex;flex-direction:column;
padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);font:500 14px/1.4 system-ui;color:#1c3142}
iframe{flex:1;min-height:0;width:100%;border:0}#status,#bar{background:#1c3142;color:#fff;text-align:center;padding:8px 14px}
#bar:not([hidden]){display:flex;gap:12px;justify-content:space-between;align-items:center}
#bar span{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
button{border:0;border-radius:20px;background:#ffdb9b;color:#162d3d;min-height:40px;padding:8px 16px;font-weight:bold;white-space:nowrap;cursor:pointer}
#status button{margin-left:10px}dialog{max-width:min(380px,92vw);padding:24px;border:0;border-radius:20px;color:inherit}
dialog::backdrop{background:#13223099}dialog h2{margin:0}dialog p{font-size:16px;line-height:1.55}dialog button{width:100%}`;
const sandbox='sandbox="allow-forms allow-popups allow-downloads allow-scripts"';
const version=digest(script(boot)+worker.toString()+bridge.toString()+style+parkUI.toString()+tile.toString());
const policy="default-src 'none'; script-src 'self' 'sha256-"+createHash('sha256').update(script(boot)).digest('base64')+
  "'; frame-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; img-src 'self'; connect-src 'self'; "+
  "worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'";

export async function servePwa(req,res,demo,route,home,tracker) {
  const root='/'+demo.slug+'/', base=root+directory, priory=demo.slug===park;
  const name=demo.appName || demo.slug.split('-').map(w=>w[0].toUpperCase()+w.slice(1)).join(' ');
  const short=priory && name==='Priory Hill & Nutts Farm' ? 'Priory Hill' : Array.from(name).slice(0,16).join('');
  const release=digest(version+demo.revision).slice(0,24);
  const theme=priory?'#292759':'#1c3142';
  const headers={'Cache-Control':'no-cache','X-Demo-PWA':release};
  function send(type,body) {
    res.writeHead(200,{...headers,'Content-Type':type,'Content-Length':Buffer.byteLength(body)});
    res.end(req.method==='HEAD'?undefined:body);
  }
  if(route==='manifest.webmanifest'){
    return send('application/manifest+json',JSON.stringify({
      id:root,scope:root,start_url:root,name,short_name:short,display:'standalone',lang:'en-GB',
      background_color:'#f7f5ef',theme_color:theme,prefer_related_applications:false,
      icons:[192,512].map(n=>({src:base+'icon-'+n+'.png',sizes:n+'x'+n,type:'image/png',purpose:'any maskable'}))
    }));
  }
  if(route==='sw.js'){
    headers['Service-Worker-Allowed']=root;
    headers['Content-Security-Policy']="default-src 'none'; connect-src 'self'";
    return send('text/javascript; charset=utf-8','('+worker.toString()+')('+JSON.stringify(release)+','+JSON.stringify(assets)+');');
  }
  if(route.endsWith('.png')){
    if(priory && parkIcons?.release!==release)
      parkIcons={release,images:iconsFromPark(await readFile(home,'utf8'))};
    const n=route==='apple-touch-icon.png'?180:parseInt(route.slice(5),10);
    return send('image/png',(priory && parkIcons.images.get(n)) || fallback.get(n));
  }
  const saved=route==='offline.html';
  // Online the iframe has its own normal URL and opaque sandbox. Offline srcdoc
  // inherits the parent's CSP, so permit local demo scripts in this copy.
  headers['Content-Security-Policy']=saved
    ? "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'"
    : policy;
  if(!saved) headers['Cache-Control']='no-store';
  let source='';
  if(saved || priory) source=await readFile(home,'utf8');
  const ownDialog=priory && source.includes('window.parkInstallEvent') && source.includes('id="parkAdd"');
  const bar=ownDialog?'':`<div id="bar" hidden><span>${escape(name)}</span><button>Install app</button></div>
    <dialog aria-labelledby="installation"><h2 id="installation">Install ${escape(short)}</h2><p></p><button>Done</button></dialog>`;
  const content=saved?'srcdoc="'+escape(ownDialog?parkUI(source):source)+'"':'';
  return send('text/html; charset=utf-8',`<!doctype html><html lang="en-GB"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
    <title>${escape(name)}</title><meta name="robots" content="noindex,nofollow">
    <meta name="theme-color" content="${theme}"><meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="${escape(short)}">
    <link rel="manifest" href="${base}manifest.webmanifest"><link rel="icon" href="${base}icon-192.png">
    <link rel="apple-touch-icon" sizes="180x180" href="${base}apple-touch-icon.png"><style>${style}</style></head>
    <body data-root="${root}" ${saved?'data-saved':''}>${bar}<div id="status" hidden role="status"><span></span><button hidden>Reload</button></div>
    <iframe title="${escape(name)}" ${sandbox} ${content}></iframe>
    <script>${script(boot)}</script>${saved?'':tracker()}</body></html>`);
}
