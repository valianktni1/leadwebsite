import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server.mjs';

const park = 'priory-hill-guest-app-demo';
const home = '<h1>Example</h1><script>window.inDemo=true</script>';
const upload = (slug, html=home) => ({slug,name:'Private label',
  files:[{path:'index.html',content:Buffer.from(html).toString('base64')}]});
async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-pwa-'));
  const dataDir=path.join(dir,'demos'), configDir=path.join(dir,'private');
  for(const slug of [park,'office']){
    const folder=path.join(dataDir,slug);
    await fs.mkdir(folder,{recursive:true});
    await fs.writeFile(path.join(folder,'index.html'),home);
    await fs.writeFile(path.join(folder,'.demo.json'),JSON.stringify({name:'Private label',untouched:72}));
  }
  let app, base, cookie='';
  const api=(method,url,body,auth=true)=>fetch(base+url,{method,
    headers:{Origin:base,Cookie:auth?cookie:'','Content-Type':'application/json'},body:JSON.stringify(body)});
  const guest=(url,options)=>fetch(base+url,options);
  const list=async slug=>(await (await api('GET','/api/demos')).json()).demos.find(d=>d.slug===slug);
  const save=(d,fields)=>api('PATCH','/api/demos/'+d.slug,{name:d.name,revision:d.revision,...fields});
  const account={email:'test@example.org', password:randomUUID()};
  async function stop(){
    if(app)await new Promise(resolve=>{app.close(resolve);app.closeAllConnections()});
  }
  async function start(mode='setup'){
    app=await createApp({dataDir,configDir,manual:true,seedDir:false});
    await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
    base='http://127.0.0.1:'+app.address().port;
    const r=await api('POST','/api/auth/'+mode,account);
    cookie=r.headers.get('set-cookie').split(';')[0];
  }
  t.after(async()=>{await stop();await fs.rm(dir,{recursive:true,force:true})});
  await start();
  return {dataDir,api,guest,list,save,restart:async()=>{await stop();await start('login')}};
}
test('upgrade enables only the existing park app once and honours a later opt-out',async t=>{
  const f=await fixture(t);
  const p=await f.list(park);
  assert.equal(p.pwa,true);
  assert.equal(p.appName,'Priory Hill & Nutts Farm');
  assert.equal((await f.list('office')).pwa,false);
  assert.equal((await f.guest('/office/.ivory-pwa/sw.js')).status,404);
  assert.match((await f.guest('/office/')).headers.get('content-security-policy'),/sandbox/);
  assert.equal((await f.save(p,{pwa:false})).status,200);
  await f.restart();
  assert.equal((await f.list(park)).pwa,false);
  const folder=path.join(f.dataDir,park);
  assert.equal(JSON.parse(await fs.readFile(path.join(folder,'.demo.json'))).untouched,72);
  assert.equal(await fs.readFile(path.join(folder,'index.html'),'utf8'),home);
});
test('new app has its own worker, name, scope, PNG icons and tracker-free saved copy',async t=>{
  const f=await fixture(t);
  const n='Sea & Sand';
  assert.equal((await f.api('POST','/api/demos',{...upload('sand'),pwa:true,appName:n})).status,201);
  const shell=await f.guest('/sand/');
  const html=await shell.text();
  assert.equal(shell.headers.get('cache-control'),'no-store');
  assert.equal((html.match(/data-view-token=/g)||[]).length,1);
  assert.ok(!html.includes('Private label') && !html.includes('window.inDemo'));
  const path='/sand/.ivory-pwa/';
  const frame=await f.guest('/sand/?__iv_frame=1');
  assert.match(frame.headers.get('content-security-policy'),/sandbox/);
  assert.equal(await frame.text(),home);
  const offline=await f.guest(path+'offline.html');
  const copy=await offline.text();
  assert.ok(!copy.includes('data-view-token=') && copy.includes('&lt;h1&gt;Example'));
  const sw=await f.guest(path+'sw.js');
  assert.equal(sw.headers.get('service-worker-allowed'),'/sand/');
  assert.match(sw.headers.get('content-type'),/javascript/);
  assert.equal(sw.headers.get('x-demo-pwa'),offline.headers.get('x-demo-pwa'));
  const m=await (await f.guest(path+'manifest.webmanifest')).json();
  assert.equal(m.name,n);
  assert.equal(m.display,'standalone');
  for(const k of ['id','start_url','scope'])assert.equal(m[k],'/sand/');
  for (const size of [180,192,512]){
    const img=await f.guest(path+(size===180?'apple-touch-icon':'icon-'+size)+'.png');
    assert.equal(img.headers.get('content-type'),'image/png');
    const b=Buffer.from(await img.arrayBuffer());
    for(const offset of [16,20])assert.equal(b.readUInt32BE(offset),size);
  }
  assert.equal((await f.guest('/sand/.demo.json')).status,404);
  assert.equal((await f.guest('/sand/.ivory-pwa/unknown.js')).status,404);
});
test('settings-only edit retains URL, visits and files, rejects stale, malformed and anonymous updates',async t=>{
  const f=await fixture(t);
  const page=await (await f.guest('/office/')).text();
  const token=page.match(/data-view-token="([^"]+)"/)[1];
  assert.ok((await f.api('POST','/demo-analytics/event',{token},false)).ok);
  const d=await f.list('office');
  assert.equal(d.stats.views,1);
  assert.equal((await f.api('PATCH','/api/demos/office',{name:'bad',revision:d.revision,pwa:true},false)).status,401);
  for(const bad of [{pwa:'true'},{appName:123},{appName:'x'.repeat(49)}])
    assert.equal((await f.save(d,bad)).status,400);
  assert.ok((await f.save(d,{pwa:true,appName:'</title><script>fake()</script>'})).ok);
  assert.equal((await f.save(d,{pwa:false})).status,409);
  assert.ok(!(await (await f.guest('/office/')).text()).includes('<script>fake()'));
  const enabled=await f.list('office');
  assert.equal(enabled.url,d.url);
  assert.deepEqual(enabled.stats,d.stats);
  assert.equal(await fs.readFile(path.join(f.dataDir,'office/index.html'),'utf8'),home);
  assert.ok((await f.save(enabled,{pwa:false})).ok);
  assert.equal((await f.guest('/office/.ivory-pwa/manifest.webmanifest')).status,404);
});
test('replacing an upload retains app settings, versions offline files, and releases its scope after deletion',async t=>{
  const f=await fixture(t);
  const url='/api/demos/sun';
  const asset='/sun/.ivory-pwa/offline.html';
  assert.ok((await f.api('POST','/api/demos',upload('sun'))).ok);
  const initial=await f.list('sun');
  assert.equal(initial.pwa,false);
  assert.ok((await f.save(initial,{pwa:true,appName:'Sun'})).ok);
  const first=await f.guest(asset);
  const current=await f.list('sun');
  assert.ok((await f.api('PUT',url,{...upload('sun','Updated copy'),revision:current.revision})).ok);
  const next=await f.guest(asset);
  assert.notEqual(first.headers.get('x-demo-pwa'),next.headers.get('x-demo-pwa'));
  assert.ok((await next.text()).includes('Updated copy'));
  assert.equal((await f.list('sun')).appName,'Sun');
  assert.ok((await f.api('DELETE',url)).ok);
  assert.equal((await f.guest(asset)).status,404);
  assert.equal((await f.guest('/'+park+'/.ivory-pwa/sw.js')).status,200);
});

test('pause blocks the entire public demo but keeps private previews, history and the original PWA', async t => {
  const f = await fixture(t);
  const root = '/' + park + '/';
  const folder = path.join(f.dataDir, park);
  await fs.mkdir(path.join(folder, 'assets'));
  await fs.writeFile(path.join(folder, 'assets/movie.mp4'), 'Private file');
  await fs.writeFile(path.join(folder, 'other.html'), 'Private page');
  const page = await (await f.guest(root)).text();
  const token = page.match(/data-view-token="([^"]+)"/)[1];
  assert.ok((await f.api('POST','/demo-analytics/event',{token},false)).ok);
  const original = await f.list(park);
  assert.equal(original.publicEnabled, true);
  assert.equal(original.stats.views, 1);
  const endpoint = '/api/demos/' + park;
  const history = async () => (await f.api('GET',endpoint + '/history')).json();
  const visits = await history();
  for (const invalid of ['false',0,null,{}]) {
    assert.equal((await f.save(original,{publicEnabled:invalid})).status,400);
  }
  assert.equal((await f.api('PATCH',endpoint,{...original,publicEnabled:false},false)).status,401);
  assert.ok((await f.save(original,{publicEnabled:false})).ok);
  assert.equal((await f.save(original,{publicEnabled:true})).status,409);
  await f.restart();
  const paused = await f.list(park);
  assert.equal(paused.publicEnabled,false);
  assert.equal(paused.pwa,true);
  assert.equal(paused.url,original.url);
  assert.equal(paused.appName,original.appName);
  assert.equal((await f.guest('/office/')).status,200);
  for (const suffix of ['', 'index.html', '?__iv_frame=1', '?preview=1', 'other.html', 'assets/movie.mp4',
    '.ivory-pwa/sw.js', '.ivory-pwa/offline.html', '.ivory-pwa/manifest.webmanifest', '.ivory-pwa/icon-192.png']) {
    const response = await f.guest(root + suffix);
    assert.equal(response.status,410,suffix);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const body = await response.text();
    assert.match(body,/This demo is currently unavailable/);
    assert.doesNotMatch(body,/data-view-token|Example|Private|Priory/);
  }
  assert.equal((await f.api('GET',root)).status,410);
  assert.equal((await f.guest(root.slice(0,-1), {redirect:'manual'})).status,410);
  assert.equal((await f.guest(root+'assets/movie.mp4', {headers:{Range:'bytes=0-3'}})).status,410);
  const head = await f.api('HEAD',root);
  assert.equal(head.status,410);
  assert.equal(await head.text(),'');
  const preview = '/admin/preview' + root;
  assert.equal((await f.guest(preview)).status,401);
  assert.equal((await f.guest(preview + 'other.html')).status,401);
  assert.equal((await f.api('GET',preview+'.demo.json')).status,404);
  const privatePage = await f.api('GET',preview);
  assert.match(privatePage.headers.get('content-security-policy'),/sandbox/);
  assert.equal(privatePage.headers.get('cache-control'),'no-store');
  assert.equal(await privatePage.text(),home);
  assert.equal(await (await f.api('GET',preview+'assets/movie.mp4')).text(),'Private file');
  assert.deepEqual(await history(), visits);
  assert.ok((await f.save(paused,{name:'New label'})).ok);
  assert.equal((await f.guest(root)).status,410);
  assert.ok((await f.save(await f.list(park),{publicEnabled:true})).ok);
  assert.equal((await f.guest(root)).status,200);
  assert.equal((await f.guest(root+'.ivory-pwa/sw.js')).status,200);
  assert.deepEqual(await history(), visits);
  assert.equal(await fs.readFile(path.join(folder,'index.html'),'utf8'),home);
});

test('regular demos can start paused and stay paused through replacements and changes to installation',async t=>{
  const f=await fixture(t);
  assert.equal((await f.api('POST','/api/demos',{...upload('sample'),publicEnabled:false})).status,201);
  const check = async () => assert.equal((await f.guest('/sample/')).status,410);
  await check();
  const first=await f.list('sample');
  assert.ok((await f.api('PUT','/api/demos/sample',{...upload('sample','Replaced'),revision:first.revision})).ok);
  await check();
  assert.ok((await f.save(await f.list('sample'),{pwa:true})).ok);
  await check();
  assert.ok((await f.save(await f.list('sample'),{pwa:false,publicEnabled:true})).ok);
  assert.match(await (await f.guest('/sample/')).text(),/Replaced/);
  await fs.writeFile(path.join(f.dataDir,'sample','.demo.json'),'{');
  await check();
});

test('private preview grants only read files for one demo and expire on logout', async t => {
  const f = await fixture(t);
  assert.ok((await f.save(await f.list('office'),{publicEnabled:false})).ok);
  const path = '/admin/preview/office/';
  const page = await f.api('GET',path);
  const cookie = page.headers.get('set-cookie');
  assert.match(cookie,/HttpOnly; Secure; SameSite=None; Path=\/admin\/preview\/office\//);
  const read = url => f.guest(url,{headers:{Cookie:cookie.split(';')[0]}});
  assert.equal(await (await read(path+'index.html')).text(),home);
  assert.equal((await read('/office/')).status,410);
  assert.equal((await read('/admin/preview/'+park+'/')).status,401);
  assert.equal((await read('/api/demos')).status,401);
  assert.ok((await f.api('POST','/api/auth/logout',{})).ok);
  assert.equal((await read(path+'index.html')).status,401);
});

test('Studio retains both edit controls and the website calculator in one release',async t=>{
 const f=await fixture(t);
 const markup=await (await f.api('GET','/admin')).text();
 for(const id of ['public-enabled','pwa','app-name'])assert.ok(markup.includes('id="'+id+'"'),id);
 const js=await (await f.guest('/admin/app.js')).text();
 for(const value of ['public-enabled','Private preview','pwa-options'])assert.ok(js.includes(value),value);
 assert.match(await (await f.guest('/website-calculator/')).text(),/id="ivq-link"/);
});
