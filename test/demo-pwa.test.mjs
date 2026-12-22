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
  const guest=url=>fetch(base+url);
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
