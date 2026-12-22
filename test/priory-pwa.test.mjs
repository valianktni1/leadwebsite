import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { servePark, parkSlug } from '../lib/priory-pwa.mjs';

const root='/'+parkSlug+'/';
test('Priory cannot claim management or other demo paths',async()=>{
  for(const path of ['/admin','/api/demos','/another-demo/sw.js',root+'nested/sw.js',root+'index.js'])
    assert.equal(await servePark({}, {}, path, '/missing', null),false);
});
test('an arbitrary upload at the park slug never enables a worker or unsandboxed output',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'park-check-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'index.html');
  await writeFile(file,'<html><title>Priory Hill</title></html>');
  for(const path of ['', 'index.html', 'sw.js','manifest.webmanifest','offline.html','icon-512.png'])
    assert.equal(await servePark({}, {},root+path,file,null),false);
});

// The park's copyrighted artwork and demo are private to the deployment.
const guest=process.env.PRIORY_DEMO_FIXTURE;
test('park release is scoped and offline navigation excludes analytics',{skip:!guest},async()=>{
  const get=async (path,method='GET')=>{
    const res={writeHead(code,headers){this.headers=headers;assert.equal(code,200)},end(body){this.body=body}};
    assert.equal(await servePark({method},res,root+path,guest,()=>'<script data-view-token="fixture"></script>'),true);
    if(method!=='HEAD')assert.equal(res.headers['Content-Length'],Buffer.byteLength(res.body));
    return res;
  };
  const home=await get('');
  assert.equal(home.headers['Cache-Control'],'no-store');
  assert.ok(home.body.includes('data-view-token="fixture"'));
  assert.ok(home.body.includes('sandbox="allow-forms allow-popups allow-downloads allow-scripts"'));
  assert.ok(!home.body.includes('allow-same-origin'));
  assert.equal((await get('index.html','HEAD')).body,undefined);
  const offline=await get('offline.html');
  assert.ok(!offline.body.includes('data-view-token'));
  assert.ok(offline.body.includes('<body data-saved>'));
  const sw=await get('sw.js');
  assert.equal(sw.headers['Service-Worker-Allowed'],root);
  assert.equal(sw.headers['X-Park-Release'],offline.headers['X-Park-Release']);
  assert.match(sw.headers['Content-Type'],/javascript/);
  const manifest=JSON.parse((await get('manifest.webmanifest')).body);
  assert.equal(manifest.display,'standalone');
  for(const field of ['id','scope','start_url'])assert.equal(manifest[field],root);
  for(const [file,size] of [['icon-192.png',192],['icon-512.png',512],['apple-touch-icon.png',180]]){
    const icon=await get(file);
    assert.equal(icon.body.readUInt32BE(16),size);
    assert.equal(icon.body.readUInt32BE(20),size);
    assert.equal(icon.headers['X-Park-Release'],home.headers['X-Park-Release']);
  }
});
