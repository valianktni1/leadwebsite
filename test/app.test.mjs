import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../server.mjs';
import nodemailer from 'nodemailer';

const withoutCounter = html => html.replace(/<script src="\/demo-analytics\/view\.js" data-view-token="[^"]+"><\/script>/g, '');
const email = 'owner@example.com', password = 'test-password-unique-123';
const calculatorData = html => JSON.parse(html.match(/<script id="calculator-data" type="application\/json">(.*?)<\/script>/s)[1]);
const viewToken = html => html.match(/data-view-token="([^"]+)"/)?.[1];
async function fixture(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'leadwebsites-'));
  const data = path.join(root, 'demos'), config = path.join(root, 'config');
  let server, base, cookie = '';
  const start = async () => {
    server = await createApp({ dataDir: data, configDir: config, publicURL: 'https://websites.ivorydigital.uk', seedDir: false, ...options });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${server.address().port}`;
  };
  await start();
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(root, { recursive: true, force: true }); });
  return {
    data, config, get base() { return base; }, get cookie() { return cookie; },
    async api(route, body, custom = {}) {
      const response = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { Origin: 'https://websites.ivorydigital.uk', 'Content-Type': 'application/json' }), ...custom }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return response;
    },
    async setup() { const response = await this.api('/api/auth/setup', { email, password }); assert.equal(response.status, 201); return response; },
    async restart() { await new Promise(resolve => server.close(resolve)); await start(); }
  };
}

test('first-run setup, login/logout, password hashing and persistence', async t => {
  const f = await fixture(t);
  assert.equal((await fetch(f.base, { redirect: 'manual' })).headers.get('location'), '/admin');
  assert.equal((await (await f.api('/api/auth/status')).json()).needsSetup, true);
  assert.match(await (await f.api('/admin')).text(), /Create admin account|auth-form/);
  assert.equal((await f.api('/api/demos')).status, 401);
  assert.equal((await f.api('/api/auth/setup', { email, password: 'short' })).status, 400);
  const setup = await f.setup();
  assert.match(setup.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.match(setup.headers.get('set-cookie'), /Secure/);
  assert.equal((await (await f.api('/api/auth/status')).json()).email, email);
  assert.equal((await f.api('/api/auth/setup', { email: 'other@example.com', password })).status, 409);
  const stored = await fs.readFile(path.join(f.config, 'settings.json'), 'utf8');
  assert.equal(stored.includes(password), false); assert.equal(JSON.parse(stored).admin.hash.length, 128);
  assert.match(await (await f.api('/admin')).text(), /Email settings/);
  assert.equal((await f.api('/admin')).headers.get('cache-control'), 'no-store');
  await f.api('/api/auth/logout', {});
  assert.equal((await f.api('/api/demos')).status, 401);
  assert.equal((await f.api('/api/auth/login', { email, password: 'incorrect' })).status, 401);
  assert.equal((await f.api('/api/auth/login', { email, password })).status, 200);
  await f.restart();
  assert.equal((await (await f.api('/api/auth/status')).json()).needsSetup, false);
  assert.equal((await f.api('/api/demos')).status, 401);
  assert.equal((await f.api('/api/auth/login', { email: email.toUpperCase(), password })).status, 200);
  assert.equal((await f.api('/api/demos')).status, 200);
});

test('setup is single use even for simultaneous requests; origins and brute force blocked', async t => {
  const f = await fixture(t);
  assert.equal((await f.api('/api/auth/setup', { email, password }, { Origin: 'null' })).status, 403);
  const results = await Promise.all([f.api('/api/auth/setup', { email, password }), f.api('/api/auth/setup', { email, password })]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  for (let i = 0; i < 16; i++) await f.api('/api/auth/login', { email, password: 'incorrect' });
  assert.equal((await f.api('/api/auth/login', { email, password })).status, 429);
});

test('demo uploads, assets, traversal protection and direct filesystem discovery', async t => {
  const f = await fixture(t); await f.setup();
  const content = '<h1>Willow & Stone</h1><link rel="stylesheet" href="./assets/site.css">';
  const body = { name: 'Willow & Stone', slug: 'willow-and-stone', files: [{ path: 'index.html', content: Buffer.from(content).toString('base64') }, { path: 'assets/site.css', content: Buffer.from('body{color:green}').toString('base64') }] };
  assert.equal((await fetch(`${f.base}/healthz`)).status, 200);
  assert.match(await (await fetch(f.base)).text(), /Site designed by Ivory Digital/);
  const created = await f.api('/api/demos', body); assert.equal(created.status, 201);
  assert.equal((await created.json()).url, 'https://websites.ivorydigital.uk/willow-and-stone/');
  const list = await (await f.api('/api/demos')).json(); assert.equal(list.demos.length, 1); assert.equal(list.demos[0].name, body.name);
  const redirect = await fetch(`${f.base}/willow-and-stone`, { redirect: 'manual' }); assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/willow-and-stone/');
  const demo = await fetch(`${f.base}/willow-and-stone/`); assert.equal(withoutCounter(await demo.text()), content);
  assert.match(demo.headers.get('content-security-policy'), /sandbox/);
  assert.equal(demo.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.equal(await (await fetch(`${f.base}/willow-and-stone/assets/site.css`)).text(), 'body{color:green}');
  assert.ok(Number((await fetch(`${f.base}/willow-and-stone/`, { method: 'HEAD' })).headers.get('content-length')) > Buffer.byteLength(content));
  assert.equal((await f.api('/api/demos', body)).status, 409);
  assert.equal((await f.api('/api/demos', { ...body, slug: 'admin' })).status, 400);
  assert.equal((await f.api('/api/demos', { ...body, slug: 'no-index', files: [body.files[1]] })).status, 400);
  for (const badPath of ['../secret.txt', 'assets\\secret.txt', '.demo.json']) assert.equal((await f.api('/api/demos', { ...body, slug: 'unsafe', files: [...body.files, { path: badPath, content: '' }] })).status, 400);
  assert.equal((await fetch(`${f.base}/willow-and-stone/.demo.json`)).status, 404);
  assert.equal((await fetch(`${f.base}/willow-and-stone/%2e%2e%2fserver.mjs`)).status, 404);
  assert.equal((await fetch(`${f.base}/willow-and-stone/%ZZ`)).status, 400);
  assert.equal((await f.api('/api/demos', body, { Origin: 'null' })).status, 403);
  await fs.mkdir(path.join(f.data, 'manual-company')); await fs.writeFile(path.join(f.data, 'manual-company/index.html'), '<h1>Manual</h1>');
  assert.equal((await fetch(`${f.base}/manual-company/`)).status, 200);
  assert.equal((await (await f.api('/api/demos')).json()).demos.length, 2);
});

test('encrypted SMTP settings, password retention, test and demo messages, delivery failures', async t => {
  const calls = []; let fail = false;
  const f = await fixture(t, { mailTransport: settings => ({ async sendMail(message) { calls.push({ settings, message }); if (fail) throw new Error('Sensitive server diagnostic'); return { accepted: [message.to.address], rejected: [] }; } }) });
  assert.equal((await f.api('/api/settings/smtp')).status, 401); await f.setup();
  assert.equal((await f.api('/api/email/test', {})).status, 400);
  const settings = { host: 'smtp.example.com', port: 587, security: 'starttls', fromName: 'Ivory Digital', fromEmail: 'hello@example.com', username: 'hello@example.com', password: 'mail-test-secret-123' };
  assert.equal((await f.api('/api/settings/smtp', settings)).status, 200);
  const saved = await (await f.api('/api/settings/smtp')).json(); assert.equal(saved.passwordSaved, true); assert.equal(saved.password, undefined); assert.equal(saved.secret, undefined);
  assert.equal((await fs.readFile(path.join(f.config, 'settings.json'), 'utf8')).includes(settings.password), false);
  assert.equal((await f.api('/api/settings/smtp', { ...settings, password: '', fromName: 'New name' })).status, 200);
  assert.equal((await f.api('/api/settings/smtp', { ...settings, host: 'other.example.com', password: '' })).status, 400);
  assert.equal((await f.api('/api/settings/smtp', { ...settings, security: 'none' })).status, 400);
  assert.equal((await f.api('/api/email/test', {})).status, 200);
  assert.equal(calls[0].message.to.address, email); assert.equal(calls[0].settings.auth.pass, settings.password);
  assert.equal(calls[0].settings.requireTLS, true); assert.equal(calls[0].settings.secure, false);
  await fs.mkdir(path.join(f.data, 'company')); await fs.writeFile(path.join(f.data, 'company/index.html'), '<h1>Company</h1>');
  const message = { to: 'lead@example.com', subject: 'Your new website', message: 'Please take a look.', slug: 'company' };
  assert.equal((await f.api('/api/email/send', message)).status, 200);
  assert.match(calls[1].message.text, /https:\/\/websites.ivorydigital.uk\/company\//);
  assert.equal((await f.api('/api/email/send', { ...message, to: 'a@example.com,b@example.com' })).status, 400);
  assert.equal((await f.api('/api/email/send', { ...message, subject: 'Subject\r\nBcc: x@example.com' })).status, 400);
  assert.equal((await f.api('/api/email/send', { ...message, slug: 'missing' })).status, 404);
  await fs.mkdir(path.join(f.data, 'studio'));
  await fs.writeFile(path.join(f.data, 'studio/index.html'), '<h1>Studio</h1>');
  const draft = { to: message.to, subject: message.subject, message: 'Edited introduction.' };
  for (const slugs of [[], ['studio'], ['studio', 'company']]) {
    assert.equal((await f.api('/api/email/send', { ...draft, slugs })).status, 200);
    const sent = calls.at(-1).message;
    assert.ok(sent.text.startsWith(draft.message));
    assert.deepEqual(sent.text.match(/https:\/\/[^\s]+/g) || [], slugs.map(slug => `https://websites.ivorydigital.uk/${slug}/`));
  }
  const before = calls.length;
  for (const slugs of [['studio', 'studio'], ['studio', 'company', 'third'], 'studio']) {
    assert.equal((await f.api('/api/email/send', { ...draft, slugs })).status, 400);
  }
  assert.equal((await f.api('/api/email/send', { ...draft, slugs: ['studio', 'missing'] })).status, 404);
  assert.equal(calls.length, before);
  await f.restart(); await f.api('/api/auth/login', { email, password });
  assert.equal((await f.api('/api/email/test', {})).status, 200);
  assert.equal(calls.at(-1).settings.auth.pass, settings.password);
  fail = true; const failure = await f.api('/api/email/test', {}); assert.equal(failure.status, 502); assert.equal((await failure.text()).includes('Sensitive'), false);
});

test('saved sales sender reaches actual MIME headers and envelope for both send routes', async t => {
  const deliveries = [];
  const copies = [];
  const f = await fixture(t, { saveSentCopy: async (auth, raw) => {
    assert.equal(auth.user, 'sales@ivorydigital.uk');
    copies.push(raw);
    if (copies.length === 2) throw new Error('IMAP unavailable');
  }, mailTransport: settings => {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
    return { async sendMail(message) { const result = await transport.sendMail(message); deliveries.push({ settings, result }); return result; } };
  } });
  await f.setup();
  const smtp = { host: 'smtp.hostinger.com', port: 465, security: 'tls', fromName: 'Ivory Digital', fromEmail: 'email@ivorydigital.uk', username: 'sales@ivorydigital.uk', password: 'test-mailbox-password' };
  assert.equal((await f.api('/api/settings/smtp', smtp)).status, 200);
  const saved = await f.api('/api/settings/smtp', { ...smtp, fromEmail: 'sales@ivorydigital.uk', password: '' });
  assert.equal((await saved.json()).fromEmail, 'sales@ivorydigital.uk');
  await f.restart(); await f.api('/api/auth/login', { email, password });
  const tested = await f.api('/api/email/test', {}); assert.equal(tested.status, 200);
  const receipt = await tested.json(); assert.equal(receipt.fromEmail, 'sales@ivorydigital.uk'); assert.ok(receipt.messageId);
  assert.equal(receipt.sentCopy, 'saved');
  assert.ok(copies[0].includes('Message-ID: ' + receipt.messageId));
  assert.match(receipt.message, /Email from sales@ivorydigital.uk accepted by smtp.hostinger.com/);
  await fs.mkdir(path.join(f.data, 'company')); await fs.writeFile(path.join(f.data, 'company/index.html'), '<h1>Company</h1>');
  const demo = await f.api('/api/email/send', { to: 'lead@example.com', subject: 'Your demo', message: 'Take a look.', slug: 'company' });
  assert.equal(demo.status, 200);
  assert.equal((await demo.json()).sentCopy, 'unconfirmed');
  assert.equal(deliveries.length, 2);
  assert.equal(copies.length, 2);
  for (const [index, copy] of copies.entries()) {
    assert.equal(copy.toString().trimEnd(), deliveries[index].result.message.toString().replace(/\r?\n/g, '\r\n').trimEnd());
  }
  for (const { settings, result } of deliveries) {
    assert.equal(settings.auth.user, 'sales@ivorydigital.uk'); assert.equal(settings.secure, true);
    assert.equal(result.envelope.from, 'sales@ivorydigital.uk');
    const mime = result.message.toString();
    assert.match(mime, /^From: Ivory Digital <sales@ivorydigital.uk>\r?$/m);
    assert.match(mime, /^Reply-To: Ivory Digital <sales@ivorydigital.uk>\r?$/m);
    assert.match(mime, /^X-Ivory-Digital-App: leadwebsite\r?$/m);
    assert.equal(mime.includes('email@ivorydigital.uk'), false);
  }
  assert.deepEqual(deliveries.map(d => d.result.envelope.to), [[email], ['lead@example.com']]);
});

test('bundled demos seed once and never overwrite dataset edits', async t => {
  const f = await fixture(t, { seedDir: path.resolve('seed-demos') }); await f.setup();
  const list = await (await f.api('/api/demos')).json();
  assert.deepEqual(list.demos.map(demo => demo.slug).sort(), ['alder-and-ash', 'bridal-walkthrough', 'little-colour-club', 'vale-plumbing']);
  for (const slug of ['alder-and-ash', 'vale-plumbing']) {
    const html = await (await fetch(`${f.base}/${slug}/`)).text(); assert.match(html, /Site designed by Ivory Digital/);
    assert.equal((await fetch(`${f.base}/${slug}/style.css`)).status, 200);
  }
  await fs.writeFile(path.join(f.data, 'vale-plumbing/index.html'), '<h1>Edited locally</h1>'); await f.restart();
  assert.equal(withoutCounter(await (await fetch(`${f.base}/vale-plumbing/`)).text()), '<h1>Edited locally</h1>');
});

test('private design queue keeps briefs across a restart and requires a paired connector to acknowledge', async t => {
  const { randomUUID, randomBytes, createHash } = await import('node:crypto');
  const f = await fixture(t);
  const job = { id: randomUUID(), company: 'Studio Test', brief: 'Website prompt\n\n' + 'Layout, services and imagery. 漢字\n'.repeat(1700) };
  job.brief = job.brief.slice(0, 50_000);
  assert.equal(job.brief.length, 50_000);
  assert.equal((await f.api('/api/designs', job)).status, 401);
  await f.setup();
  const oversized = await f.api('/api/designs', { ...job, brief: job.brief + 'x' });
  assert.equal(oversized.status, 400);
  assert.match((await oversized.json()).error, /50,000/);
  assert.equal((await f.api('/api/designs', { ...job, source: 'missing' })).status, 400);
  for (let i = 0; i < 2; i++) assert.equal((await f.api('/api/designs', job)).status, 201);
  assert.equal((await (await f.api('/api/designs')).json()).jobs.length, 1);
  const token = randomBytes(32).toString('hex');
  await fs.writeFile(path.join(f.config, 'design-worker.sha256'), createHash('sha256').update(token).digest('hex'));
  await f.restart();
  const next = { action: 'next' }, headers = { Authorization: 'Bearer ' + token };
  assert.equal((await f.api('/api/design-worker', next)).status, 401);
  const restored = (await (await f.api('/api/design-worker', next, headers)).json()).job;
  assert.equal(restored.id, job.id);
  assert.equal(restored.brief, job.brief);
  const ack = { action: 'ack', id: job.id, status: 'Published', slug: 'company' };
  assert.equal((await f.api('/api/design-worker', ack, headers)).status, 400);
  await fs.mkdir(path.join(f.data, 'company'));
  await fs.writeFile(path.join(f.data, 'company', 'index.html'), 'Example');
  assert.equal((await f.api('/api/design-worker', ack, headers)).status, 200);
  assert.equal((await (await f.api('/api/design-worker', next, headers)).json()).job, null);
});
test('campaign workflow ranks, verifies, links published work and records accepted outreach',async t=>{
  const {randomUUID,randomBytes,createHash}=await import('node:crypto');
  let runs=0, sends=0, rejectMail=true;
  const f=await fixture(t,{apifyToken:'test',apifyClient:{search:async options=>{
    runs++;assert.equal(options.budget,0.25);assert.equal(options.webResults,true);
    return {items:[{title:'North Heat Pumps',placeId:'A',emails:['hello@example.com'],countryCode:'GB',website:'https://example.com'},
      {title:'Other listing',placeId:'B',emails:['hello@example.com'],countryCode:'GB',website:'https://example.com'},
      {title:'Gas Care',placeId:'C',countryCode:'GB'}]};
  }},inspectWebsite:async url=>url?{status:'needs-review',score:3,reasons:['Missing mobile viewport.']}:{status:'no-listed-website',score:10,reasons:['No website listed.']},
  mailTransport:()=>({async sendMail(){if(rejectMail)throw Error('rejected');sends++;return {messageId:'test-message'};}})});
  const campaign={name:'Heating',area:'Liverpool',sectorId:'plumbers',limit:5,budget:0.25,weekly:true,include:['heat pump'],exclude:['emergency'],demos:[]};
  assert.equal((await f.api('/api/campaigns',campaign)).status,401);
  await f.setup();const {id}=await (await f.api('/api/campaigns',campaign)).json();
  assert.equal(runs,0);
  const view=async()=>(await (await f.api('/api/campaigns')).json()).campaigns[0];
  assert.ok((await view()).nextRun>Date.now());
  const run=await (await f.api('/api/campaigns/'+id+'/run',{})).json();
  for(let i=0;i<100;i++){if((await(await f.api('/api/leads/searches/'+run.id)).json()).status==='complete')break;await new Promise(r=>setTimeout(r,10));}
  let c=await view();assert.equal(c.ready.length,1);assert.equal(c.ready[0].name,'North Heat Pumps');assert.equal(c.review.length,1);
  const leadId=c.ready[0].id,reviewId=c.review[0].id;
  await f.api('/api/leads/review',{id:reviewId,action:'confirm'});await f.api('/api/leads/review',{id:reviewId,action:'email',email:'gas@example.org'});
  assert.equal((await view()).ready.length,2);
  const jobId=randomUUID();
  assert.equal((await f.api('/api/designs',{id:jobId,company:'North Heat Pumps',leadId})).status,201);
  await fs.mkdir(path.join(f.data,'heat'));await fs.writeFile(path.join(f.data,'heat','index.html'),'Demo');
  const key=randomBytes(32).toString('hex');
  await fs.writeFile(path.join(f.config,'design-worker.sha256'),createHash('sha256').update(key).digest('hex'));
  assert.equal((await f.api('/api/design-worker',{action:'ack',id:jobId,status:'Published',slug:'heat'},{Authorization:'Bearer '+key})).status,200);
  assert.deepEqual((await view()).ready.find(l=>l.id===leadId).demoSlugs,['heat']);
  await f.api('/api/settings/smtp',{host:'smtp.example.com',port:465,security:'tls',fromEmail:'sales@example.com',fromName:'Ivory',username:'sales@example.com',password:'private-test-password'});
  const draft={leadId,to:'hello@example.com',subject:'Website idea',message:'My introduction',slugs:['heat']};
  assert.equal((await f.api('/api/email/send',draft)).status,502);
  assert.equal((await view()).contacted.length,0);
  rejectMail=false;assert.equal((await f.api('/api/email/send',draft)).status,200);
  await f.restart();await f.api('/api/auth/login',{email,password});
  c=await view();assert.equal(c.ready.length,1);assert.equal(c.contacted[0].mail[0].subject,'Website idea');assert.ok(c.contacted[0].followupAt>Date.now());
  assert.equal((await f.api('/api/leads/review',{id:leadId,action:'done'})).status,200);
  await f.api('/api/campaigns',{...campaign,id,weekly:false});
  assert.equal((await view()).weekly,false);assert.equal(runs,1);assert.equal(sends,1);
});
test('named homepage upload, aliases, confirmed storage removal and seed suppression', async t => {
  const seedDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-seed-'));
  t.after(() => fs.rm(seedDir, { recursive:true, force:true }));
  await fs.mkdir(path.join(seedDir,'sample'));
  await fs.writeFile(path.join(seedDir,'sample/index.html'),'Seed');
  const f = await fixture(t,{seedDir});
  const remove = slug => fetch(f.base+'/api/demos/'+slug,{method:'DELETE',headers:{Cookie:f.cookie, Origin:'https://websites.ivorydigital.uk'}});
  assert.equal((await remove('sample')).status,401);
  await f.setup();
  const upload={name:'Merks Car Sales',slug:'merks-car-sales',files:[{path:'merks-car-sales.html',content:Buffer.from('Cars').toString('base64')}]};
  assert.equal((await f.api('/api/demos',upload)).status,201);
  for (const suffix of ['', 'merks-car-sales.html']) assert.equal(withoutCounter(await (await fetch(f.base+'/merks-car-sales/'+suffix)).text()),'Cars');
  upload.slug='multiple';
  upload.files.push({path:'sales.htm',content:Buffer.from('Sales').toString('base64')});
  assert.equal((await f.api('/api/demos',upload)).status,400);
  assert.equal((await f.api('/api/demos',{...upload,homepage:'sales.htm'})).status,201);
  assert.equal(withoutCounter(await (await fetch(f.base+'/multiple/')).text()),'Sales');
  for (const slug of ['merks-car-sales','sample']) {
    assert.equal((await remove(slug)).status,200);
    await assert.rejects(fs.stat(path.join(f.data,slug)),{code:'ENOENT'});
    assert.equal((await fetch(f.base+'/'+slug+'/')).status,404);
  }
  await f.restart();
  assert.deepEqual(await fs.readdir(f.data),['multiple']);
});

test('calculator settings are private, persist, and embed only on selected demos with public pricing enabled', async t => {
  const f = await fixture(t);
  assert.equal((await f.api('/api/calculator/settings')).status, 401);
  assert.equal((await f.api('/api/calculator/stats')).status, 401);
  assert.equal(calculatorData(await (await fetch(f.base + '/website-calculator/')).text()).settings, null);
  await f.setup();
  const settings = await (await f.api('/api/calculator/settings')).json();
  assert.equal(settings.enabled, false);
  assert.equal(settings.monthlySeo, 5500);
  assert.equal(settings.seoIncludedPages, 3);
  assert.equal(settings.seoExtraPagePrice, 675);
  assert.equal((await f.api('/api/calculator/settings', { ...settings, seoExtraPagePrice: -1 })).status, 400);
  const preview = calculatorData(await (await f.api('/website-calculator/')).text());
  assert.equal(preview.preview, true); assert.equal(preview.settings.basePrice, 50000);
  const invalid = { ...settings, basePrice: -1 };
  assert.equal((await f.api('/api/calculator/settings', invalid)).status, 400);
  assert.equal((await f.api('/api/calculator/settings', { ...settings, embedDemos: ['missing'] })).status, 400);
  for (const slug of ['chosen', 'other']) { await fs.mkdir(path.join(f.data, slug)); await fs.writeFile(path.join(f.data, slug, 'index.html'), '<body><h1>Demo</h1></body>'); }
  const enabled = { ...settings, enabled: true, seoExtraPagePrice: 500, embedDemos: ['chosen'], contactEmail: 'hello@example.com', priceNote: '</script><script>alert(1)</script>' };
  assert.equal((await f.api('/api/calculator/settings', enabled, { Origin: 'null' })).status, 403);
  assert.equal((await f.api('/api/calculator/settings', enabled)).status, 200);
  const chosen = await fetch(f.base + '/chosen/');
  assert.match(await chosen.text(), /calculator\/embed.js/);
  assert.match(chosen.headers.get('content-security-policy'), /sandbox/);
  assert.doesNotMatch(await (await fetch(f.base + '/other/')).text(), /calculator\/embed.js/);
  assert.equal(await fs.readFile(path.join(f.data, 'chosen/index.html'), 'utf8'), '<body><h1>Demo</h1></body>');
  const html = await (await fetch(f.base + '/website-calculator/?source=chosen')).text();
  assert.match(html, /calculator\/app\.js\?v=[a-f0-9]{16}/);
  assert.match(html, /calculator\/style\.css\?v=[a-f0-9]{16}/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.equal(calculatorData(html).settings.priceNote, enabled.priceNote);
  for (const asset of ['app.js','style.css','math.mjs','embed.js']) { const response = await fetch(f.base + '/calculator/' + asset); assert.equal(response.status, 200); assert.equal(response.headers.get('access-control-allow-origin'), '*'); }
  await f.restart(); await f.api('/api/auth/login', { email, password });
  assert.deepEqual(await (await f.api('/api/calculator/settings')).json(), enabled);
  assert.equal((await f.api('/api/calculator/settings', { ...enabled, enabled: false })).status, 200);
  assert.doesNotMatch(await (await fetch(f.base + '/chosen/')).text(), /calculator\/embed.js/);
});

test('anonymous calculator usage deduplicates stages, excludes previews and survives restart', async t => {
  const f = await fixture(t); await f.setup();
  const settings = await (await f.api('/api/calculator/settings')).json();
  await f.api('/api/calculator/settings', { ...settings, enabled: true });
  const session = calculatorData(await (await fetch(f.base + '/website-calculator/')).text());
  const preview = calculatorData(await (await f.api('/website-calculator/')).text());
  const event = (token, stage) => fetch(f.base + '/calculator/event', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'null' }, body: JSON.stringify({ token, event: stage }) });
  const options = await fetch(f.base + '/calculator/event', { method: 'OPTIONS', headers: { Origin: 'null' } });
  assert.equal(options.status, 204); assert.equal(options.headers.get('access-control-allow-origin'), '*');
  for (const stage of ['open', 'use', 'use', 'enquire']) assert.equal((await event(session.token, stage)).status, 200);
  assert.equal((await event(preview.token, 'open')).status, 200);
  assert.equal((await event(session.token + 'x', 'open')).status, 400);
  assert.equal((await event(session.token, 'something')).status, 400);
  const stats = await (await f.api('/api/calculator/stats')).json();
  assert.deepEqual(stats.totals, { open: 1, use: 1, enquire: 1 });
  assert.equal(stats.sources[0].source, 'direct');
  assert.equal((await f.api('/api/calculator/stats?from=bad')).status, 400);
  await f.restart(); await f.api('/api/auth/login', { email, password });
  assert.deepEqual((await (await f.api('/api/calculator/stats')).json()).totals, stats.totals);
  const saved = await fs.readFile(path.join(f.config, 'calculator-usage.json'), 'utf8');
  assert.equal(saved.includes('owner@example.com'), false); assert.equal(saved.includes('127.0.0.1'), false);
});


test('demo counters record visible-page events privately without changing demo files or sandboxing', async t => {
  const f = await fixture(t); await f.setup();
  const original = '<!doctype html><html><body><h1>Appointments</h1></body></html>';
  const slug = 'appointmentdemo';
  await f.api('/api/demos', { name: 'Appointments demo', slug, files: [
    { path: 'index.html', content: Buffer.from(original).toString('base64') },
    { path: 'about.htm', content: Buffer.from('<h1>About</h1>').toString('base64') },
    { path: 'site.css', content: Buffer.from('body{}').toString('base64') }
  ] });
  const list = async () => (await (await f.api('/api/demos')).json());
  const send = (token, headers = {}) => fetch(f.base + '/demo-analytics/event', { method: 'POST', headers: { Origin: 'null', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ token }) });
  const response = await fetch(f.base + '/' + slug + '/');
  const html = await response.text(), first = viewToken(html);
  assert.ok(first); assert.equal(withoutCounter(html).replace('<script src="/bridal-walkthrough/watch.js?v=1"></script>',''), original);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('content-security-policy'), /^sandbox /);
  assert.doesNotMatch(response.headers.get('content-security-policy'), /allow-same-origin/);
  assert.equal((await list()).demos[0].stats.views, 0);
  assert.equal(await fs.readFile(path.join(f.data, slug, 'index.html'), 'utf8'), original);
  assert.equal((await send(first)).status, 200);
  assert.equal((await send(first)).status, 200);
  assert.equal((await list()).demos[0].stats.views, 1);
  assert.equal((await fetch(f.base + '/api/demos')).status, 401);
  assert.equal((await fetch(f.base + '/demo-analytics/event')).status, 405);
  assert.equal((await send('invalid')).status, 400);
  const preflight = await fetch(f.base + '/demo-analytics/event', { method: 'OPTIONS', headers: { Origin: 'null' } });
  assert.equal(preflight.status, 204); assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.equal(viewToken(await (await f.api('/' + slug + '/')).text()), undefined);
  assert.equal(viewToken(await (await fetch(f.base + '/' + slug + '/', { headers: { 'User-Agent': 'facebookexternalhit/1.1' } })).text()), undefined);
  assert.equal(viewToken(await (await fetch(f.base + '/' + slug + '/', { headers: { Purpose: 'prefetch' } })).text()), undefined);
  assert.equal((await fetch(f.base + '/' + slug + '/', { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(f.base + '/' + slug + '/site.css')).status, 200);
  assert.equal((await fetch(f.base + '/' + slug + '/missing')).status, 404);
  assert.equal((await list()).demos[0].stats.views, 1);
  const second = viewToken(await (await fetch(f.base + '/' + slug + '/about.htm')).text());
  await send(second); assert.equal((await list()).demos[0].stats.views, 2);
  await f.restart();
  await f.api('/api/auth/login', { email, password });
  await send(first);
  const summary = await list();
  assert.equal(summary.demos[0].stats.views, 2); assert.equal(summary.analytics.totals.views, 2);
  assert.ok(summary.demos[0].stats.lastViewed); assert.equal(summary.analytics.timezone, 'Europe/London');
  assert.match(await (await f.api('/admin')).text(), /Your demo views/);
});


test('bridal walkthrough injection preserves stored demo and only changes its homepage response', async t => {
 const f=await fixture(t,{seedDir:path.resolve('seed-demos')});await fs.mkdir(path.join(f.data,'appointmentdemo'),{recursive:true});
 const original='<!doctype html><body><h1>Existing demo</h1></body>';for(const name of ['index.html','other.html'])await fs.writeFile(path.join(f.data,'appointmentdemo',name),original);
 assert.match(await(await fetch(f.base+'/appointmentdemo/')).text(),/\/bridal-walkthrough\/watch\.js\?v=1/);
 assert.doesNotMatch(await(await fetch(f.base+'/appointmentdemo/other.html')).text(),/watch\.js/);
 assert.equal(await fs.readFile(path.join(f.data,'appointmentdemo/index.html'),'utf8'),original);
 const player=await fetch(f.base+'/bridal-walkthrough/');assert.equal(player.status,200);assert.match(await player.text(),/controls playsinline preload="metadata"/);
 assert.equal((await fetch(f.base+'/bridal-walkthrough/watch.js')).status,200);
});
test('portrait video byte ranges support seeking and reject invalid ranges', async t=>{
 const f=await fixture(t);await fs.mkdir(path.join(f.data,'video'));await fs.writeFile(path.join(f.data,'video/sample.mp4'),Buffer.from('0123456789'));
 for(const [range,body,expected] of [['bytes=0-3','0123','bytes 0-3/10'],['bytes=-3','789','bytes 7-9/10'],['bytes=8-','89','bytes 8-9/10']]){const r=await fetch(f.base+'/video/sample.mp4',{headers:{Range:range}});assert.equal(r.status,206);assert.equal(r.headers.get('content-type'),'video/mp4');assert.equal(r.headers.get('content-range'),expected);assert.equal(await r.text(),body);}
 for(const range of ['bytes=20-30','bytes=5-2','bytes=-0','bytes=0-1,5-6']){const r=await fetch(f.base+'/video/sample.mp4',{headers:{Range:range}});assert.equal(r.status,416);assert.equal(r.headers.get('content-range'),'bytes */10');}
 const head=await fetch(f.base+'/video/sample.mp4',{method:'HEAD',headers:{Range:'bytes=0-3'}});assert.equal(head.status,206);assert.equal(head.headers.get('content-length'),'4');assert.equal(await head.text(),'');
});
