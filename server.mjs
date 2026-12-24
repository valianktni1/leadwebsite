import { servePwa, pwaRequest, parkUI } from './lib/demo-pwa.mjs';
import { openDemoStorage } from './lib/demo-storage.mjs';
import { openOutreach } from './lib/outreach.mjs';
import { openCRM } from './lib/crm.mjs';
import { designQueue } from './lib/design-queue.mjs';
import { createCalculator } from './lib/calculator.mjs';
import { createDemoAnalytics } from './lib/demo-analytics.mjs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createAccountStore, readJSON, RequestError } from './account.mjs';
import { createLeadService } from './lib/leads.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.avif': 'image/avif' };
const RESERVED = new Set(['admin', 'api', 'healthz', 'favicon.ico', 'robots.txt', 'calculator', 'website-calculator', 'demo-analytics']);
const slugOK = s => typeof s === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) && s.length <= 80 && !RESERVED.has(s);
const inside = (root, candidate) => candidate === root || candidate.startsWith(root + path.sep);
const safeParts = parts => parts.every(p => p && !p.startsWith('.') && !/[\\:\x00-\x1f]/.test(p));
const json = (res, status, value) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };

function unavailable(req, res) {
  // Previously installed workers recognise 410 and retire the saved app on the next online launch.
  res.writeHead(410, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'"
  });
  res.end(req.method === 'HEAD' ? undefined : `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Demo unavailable | Ivory Digital</title>
<style>
body{margin:0;padding:24px;box-sizing:border-box;min-height:100vh;display:grid;place-items:center;
background:#f6f7f3;color:#17332d;font:1.05rem/1.55 system-ui,sans-serif}
main{max-width:26rem}strong{font-size:.8rem;letter-spacing:.12em;text-transform:uppercase}
h1{font:normal clamp(2.1rem,7vw,3rem)/1.08 Georgia,serif;margin:1rem 0}
</style><main><strong>Ivory Digital</strong><h1>This demo is currently unavailable</h1>
<p>To restore access, please contact the person who shared this link with you.</p></main></html>`);
}

export async function createApp(options = {}) {
  const data = path.resolve(options.dataDir || process.env.DATA_DIR || './data');
  const publicURL = (options.publicURL || process.env.PUBLIC_URL || 'https://websites.ivorydigital.uk').replace(/\/$/, '');
  await fs.mkdir(data, { recursive: true });
  const dataReal = await fs.realpath(data);
  const configDir = path.resolve(options.configDir || process.env.CONFIG_DIR || './config');
  if (inside(dataReal, configDir)) throw new Error('CONFIG_DIR must be outside the public demo dataset.');
  const { withDemo, describe, publish, renameDemo, isPublic } = await openDemoStorage(dataReal, slugOK);
  // Email and outreach may only share public demos. Private Studio tools retain access.
  const demoExists = slug => withDemo(slug, async () => {
    try { return (await describe(slug)).publicEnabled; } catch { return false; }
  });
  const demoStored = slug => withDemo(slug, async () => {
    try { const real = await fs.realpath(path.join(data, slug, 'index.html')); return slugOK(slug) && inside(path.join(dataReal, slug), real); } catch { return false; }
  });
  // One-time migration of the guest demo only. New uploads always store an explicit flag.
  const park = 'priory-hill-guest-app-demo';
  if (await demoStored(park)) {
    try {
      const meta = await fs.readFile(path.join(dataReal, park, '.demo.json'), 'utf8')
        .catch(e => { if (e.code !== 'ENOENT') throw e; return '{}'; });
      if (!Object.hasOwn(JSON.parse(meta), 'pwa')) {
        const existing = await describe(park);
        await renameDemo(park, existing.name, existing.revision, {pwa:true, appName:'Priory Hill & Nutts Farm'});
      }
    } catch { console.error('Priory Hill settings could not be migrated. Check the demo details.'); }
  }
  const designs = designQueue(configDir, demoStored, id=>leads.prepareLead(id), (id,slug)=>leads.attachDemo(id,slug));
  let crm, outreach;
  const account = await createAccountStore({ getCRM:()=>crm, suppressed:email=>outreach?.excluded(email), prepareLead:id=>leads.prepareLead(id),recordMail:(id,entry)=>leads.recordMail(id,entry), configDir, publicURL, mailTransport: options.mailTransport, saveSentCopy: options.saveSentCopy, apifyToken: options.apifyToken, apifyClient: options.apifyClient, demoExists });
  const calculator = await createCalculator({ configDir, demoExists: demoStored });
  const demoAnalytics = await createDemoAnalytics({ configDir, onVisit:(slug,code)=>outreach.visit(slug,code) });
  let calculatorPage = await fs.readFile(path.join(ROOT, 'public/calculator.html'), 'utf8');
  const calculatorHash = createHash('sha256');
  for (const file of ['public/calculator.js', 'public/calculator.css', 'lib/calculator-math.mjs']) calculatorHash.update(await fs.readFile(path.join(ROOT, file)));
  calculatorPage = calculatorPage.replaceAll('{{calculatorVersion}}', calculatorHash.digest('hex').slice(0, 16));
  const embedVersion = createHash('sha256').update(await fs.readFile(path.join(ROOT, 'public/calculator-embed.js'))).digest('hex').slice(0, 16);
  const leads=await createLeadService({configDir,getToken:account.getApifyToken,apify:options.apifyClient,inspect:options.inspectWebsite});
  crm=openCRM(configDir);
  outreach=openOutreach({configDir,publicURL,crm,account,demoExists,inbox:options.inbox,clock:options.clock,manual:options.manual});
  const deleted = path.join(configDir, 'deleted-demos');
  await fs.mkdir(deleted, { recursive: true, mode: 0o700 });
  // Finish removing a detached folder if the process stopped during deletion.
  for (const name of await fs.readdir(deleted)) {
    if (/^pending-[a-f0-9-]{36}$/.test(name)) {
      await fs.rm(path.join(dataReal, '.' + name), { recursive: true, force: true });
      await fs.unlink(path.join(deleted, name));
    }
  }
  if (options.seedDir !== false) {
    const seeds = options.seedDir || path.join(ROOT, 'seed-demos');
    for (const entry of await fs.readdir(seeds, { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; })) {
      if (!entry.isDirectory() || !slugOK(entry.name)) continue;
      try { await fs.access(path.join(deleted, 'seed-' + entry.name)); continue; }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
      const destination = path.join(data, entry.name);
      try { await fs.lstat(destination); continue; } catch (e) { if (e.code !== 'ENOENT') throw e; }
      const stage = path.join(data, `.seed-${randomUUID()}`);
      try { await fs.cp(path.join(seeds, entry.name), stage, { recursive: true, errorOnExist: true, force: false }); await fs.rename(stage, destination); }
      finally { await fs.rm(stage, { force: true, recursive: true }); }
    }
  }
  async function serve(res, filename, demo = false, method = 'GET', req = null) {
    let stat;
    try { stat = await fs.stat(filename); } catch { return json(res, 404, { error: 'Page not found' }); }
    if (!stat.isFile()) return json(res, 404, { error: 'Page not found' });
    const headers = { 'Content-Type': MIME[path.extname(filename).toLowerCase()] || 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': res.getHeader('Cache-Control') || 'no-cache' };
    // Opaque origins keep uploaded demos isolated from authenticated management APIs.
    if (demo) headers['Content-Security-Policy'] = "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors 'self'";
    if (demo === true && /\.html?$/i.test(filename)) {
      const slug = path.relative(dataReal, filename).split(path.sep)[0];
      const framed = req && new URL(req.url, 'http://localhost').searchParams.has('__iv_frame');
      const parkFrame = framed && slug === park && path.basename(filename) === 'index.html';
      const tracker = req && !framed ? demoAnalytics.script(slug, req, account.authenticated(req)) : '';
      const calculatorScript = calculator.embedded(slug) ? `<script src="/calculator/embed.js?v=${embedVersion}" data-source="${slug}"></script>` : '';
      const walkthroughScript = slug === 'appointmentdemo' && path.basename(filename) === 'index.html' ? '<script src="/bridal-walkthrough/watch.js?v=1"></script>' : '';
      // Only forward a shared campaign code to the public bridal trial link.
      // No visitor ID, outreach token, arbitrary URL or analytics history is forwarded.
      const code = walkthroughScript && req && new URL(req.url, 'http://localhost').searchParams.get('ivc');
      const referral = /^[0-9a-f]{20}$/.test(code || '') && code.length === 20
        ? `<script>document.querySelectorAll('a[href="https://bridebook.ivorydigital.uk/signup"]').forEach(a=>{a.href='https://bridebook.ivorydigital.uk/signup?ivc=${code}'})</script>` : '';
      const scripts = tracker + calculatorScript + walkthroughScript + referral;
      // Signed per-document tokens and preview exclusions must never be shared from cache.
      headers['Cache-Control'] = 'no-store';
      if (scripts || parkFrame) {
        const raw = await fs.readFile(filename, 'utf8');
        const original = parkFrame ? parkUI(raw) : raw;
        const html = /<\/body\s*>/i.test(original) ? original.replace(/<\/body\s*>/i, scripts + '</body>') : original + scripts;
        headers['Content-Length'] = Buffer.byteLength(html);
        res.writeHead(200, headers); return res.end(method === 'HEAD' ? undefined : html);
      }
    }
    if (/\.mp4$/i.test(filename)) {
      headers['Accept-Ranges'] = 'bytes';
      if (req?.headers.range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        let start, end;
        if (match && (match[1] || match[2])) {
          if (!match[1]) { const suffix = Number(match[2]); start = Math.max(0, stat.size - suffix); end = stat.size - 1; }
          else { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1; }
        }
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= stat.size || end < start) {
          res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}`, 'Content-Length': 0 }); return res.end();
        }
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end-start+1 });
        if (method === 'HEAD') return res.end();
        return (await fs.open(filename)).createReadStream({ start, end }).on('error', () => res.destroy()).pipe(res);
      }
    }
    res.writeHead(200, headers);
    if (method === 'HEAD') return res.end();
    (await fs.open(filename)).createReadStream().on('error', () => res.destroy()).pipe(res);
  }
  async function serveUpload(req, res, parts, preview = false) {
    let real;
    try { real = await fs.realpath(path.join(data, ...parts)); }
    catch { return json(res, 404, { error: 'Page not found' }); }
    if (!inside(path.join(dataReal, parts[0]), real)) return json(res, 404, { error: 'Page not found' });
    return serve(res, real, preview ? 'preview' : true, req.method, req);
  }
  let adminPage = await fs.readFile(path.join(ROOT, 'public/admin.html'), 'utf8');
  for (const script of ['outreach.js','outreach.css','style.css', 'app.js', 'leads.js', 'calculator-admin.js', 'crm.css', 'crm.js']) {
    const bytes = await fs.readFile(path.join(ROOT, 'public', script));
    const version = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    adminPage = adminPage.replace('{{' + script + '}}', version);
  }
  const server=http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      if (pathname === '/healthz') return json(res, 200, { status: 'ok' });
      if (pathname === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('User-agent: *\nDisallow: /\n'); }
      if (pathname.startsWith('/demo-analytics/mail/')) return await outreach.publicRequest(req,res,pathname,account.authenticated(req));
      if (pathname === '/demo-analytics/event') return await demoAnalytics.event(req, res, json, account.authenticated(req));
      if (pathname === '/demo-analytics/view.js') {
        if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: 'Use GET.' });
        return serve(res, path.join(ROOT, 'public/demo-view.js'), false, req.method);
      }
      if (pathname === '/calculator/event') return await calculator.event(req, res, json);
      const calculatorAssets = { '/calculator/style.css': 'public/calculator.css', '/calculator/app.js': 'public/calculator.js', '/calculator/embed.js': 'public/calculator-embed.js', '/calculator/math.mjs': 'lib/calculator-math.mjs' };
      if (calculatorAssets[pathname]) {
        if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: 'Use GET.' });
        res.setHeader('Access-Control-Allow-Origin', '*');
        return serve(res, path.join(ROOT, calculatorAssets[pathname]), false, req.method);
      }
      if (pathname === '/website-calculator' || pathname === '/website-calculator/') {
        if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: 'Use GET.' });
        res.setHeader('Cache-Control', 'no-store');
        const preview = account.authenticated(req);
        const data = await calculator.pageData(url.searchParams.get('source'), preview);
        const html = calculatorPage.replace('{{calculatorData}}', JSON.stringify(data).replace(/</g, '\\u003c'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(req.method === 'HEAD' ? undefined : html);
      }
      const managed = pathname === '/admin' || pathname.startsWith('/admin/') || pathname === '/api' || pathname.startsWith('/api/');
      if (managed) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        if (!['GET', 'HEAD'].includes(req.method) && (req.headers['sec-fetch-site'] === 'cross-site' || ![publicURL, `http://${req.headers.host}`].includes(req.headers.origin))) throw new RequestError(403, 'Use the dashboard to make changes.');
        if (await designs(req, res, pathname, json, account.authenticated(req))) return;
        if (await account.handle(req, res, pathname, json)) return;
        if (pathname === '/admin' || pathname === '/admin/') {
          if (!account.authenticated(req)) return serve(res, path.join(ROOT, 'public/auth.html'));
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(req.method === 'HEAD' ? undefined : adminPage);
        }
        if (['/admin/outreach.js','/admin/outreach.css','/admin/crm.css','/admin/crm.js','/admin/app.js', '/admin/style.css', '/admin/auth.js', '/admin/leads.js', '/admin/leads.css', '/admin/calculator-admin.js', '/admin/calculator-admin.css'].includes(pathname)) return serve(res, path.join(ROOT, 'public', path.basename(pathname)));
        // Keep private previews outside the public PWA scope. Serve only sandboxed
        // upload files, without tracking, a service worker or a shareable token.
        if (pathname.startsWith('/admin/preview/') && ['GET', 'HEAD'].includes(req.method)) {
          const parts = pathname.slice('/admin/preview/'.length).split('/');
          if (parts.at(-1) === '') parts[parts.length - 1] = 'index.html';
          if (parts.length < 2 || !slugOK(parts[0]) || !safeParts(parts))
            return json(res, 404, { error: 'Page not found' });
          if (!account.canPreview(req, res, parts[0])) return json(res, 401, { error: 'Open the private preview from your Studio.' });
          return await withDemo(parts[0], () => serveUpload(req, res, parts, true));
        }
        if (!account.authenticated(req)) return json(res, 401, { error: 'Please sign in to manage your demos.' });
        if (pathname === '/api/outreach') return await outreach.api(req,res,json);
        const history = /^\/api\/demos\/([a-z0-9-]+)\/history$/.exec(pathname);
        if (history) {
          if (req.method !== 'GET') return json(res, 405, { error: 'Use GET.' });
          if (!slugOK(history[1]) || !await demoStored(history[1])) return json(res, 404, { error: 'Demo not found.' });
          return json(res, 200, demoAnalytics.history(history[1]));
        }
        if (pathname === '/api/crm') return await crm.handle(req,res,url,json);
        if (['/api/calculator/settings', '/api/calculator/stats'].includes(pathname)) return await calculator.admin(req, res, url, json);
        if(await leads.handle(req,res,pathname,json))return;
        if (pathname === '/api/demos' && req.method === 'GET') {
          const entries = await fs.readdir(data, { withFileTypes: true });
          const demos = [];
          for (const entry of entries) {
            if (!entry.isDirectory() || !slugOK(entry.name)) continue;
            try {
              const demo = await withDemo(entry.name, () => describe(entry.name));
              demos.push({ ...demo, url: publicURL + '/' + entry.name + '/' });
            } catch (err) {
              if (err.status !== 404) console.warn('Skipping unreadable demo:', entry.name, err.message);
            }
          }
          demos.sort((a, b) => b.created.localeCompare(a.created));
          const analytics = demoAnalytics.snapshot(demos.map(demo => demo.slug));
          for (const demo of demos) demo.stats = analytics.demos[demo.slug];
          return json(res, 200, { demos, publicURL, analytics: { startedAt: analytics.startedAt, timezone: analytics.timezone, totals: analytics.totals } });
        }
        const target = /^\/api\/demos\/([a-z0-9-]+)$/.exec(pathname);
        if (target && req.method === 'PATCH') {
          const slug = target[1];
          if (!slugOK(slug)) return json(res, 404, { error: 'Demo not found.' });
          const body = await readJSON(req, 4096);
          if (Object.keys(body).some(key => !['name', 'revision', 'pwa', 'appName', 'publicEnabled'].includes(key)))
            return json(res, 400, { error: 'Only demo details can be changed here.' });
          if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 160)
            return json(res, 400, { error: 'Enter a demo name of up to 160 characters.' });
          await renameDemo(slug, body.name.trim(), body.revision, body);
          return json(res, 200, { url: publicURL + '/' + slug + '/' });
        }
        if (target && req.method === 'DELETE') {
          const slug = target[1];
          if (!slugOK(slug)) return json(res, 404, { error: 'Demo not found.' });
          return await withDemo(slug, async () => {
            await describe(slug);
            const folder = path.join(dataReal, slug);
            const ticket = 'pending-' + randomUUID();
            const detached = path.join(dataReal, '.' + ticket);
            await fs.writeFile(path.join(deleted, ticket), slug, { flag: 'wx', mode: 0o600 });
            await fs.writeFile(path.join(deleted, 'seed-' + slug), '', { mode: 0o600 });
            await demoAnalytics.forget(slug);
            await fs.rename(folder, detached);
            await fs.rm(detached, { recursive: true, force: true, maxRetries: 3 });
            await fs.unlink(path.join(deleted, ticket));
            return json(res, 200, { ok: true });
          });
        }
        const editing = target && req.method === 'PUT';
        if (editing || (pathname === '/api/demos' && req.method === 'POST')) {
          if (req.headers['content-type'] !== 'application/json') return json(res, 415, { error: 'Upload from the management dashboard' });
          let size = 0;
          const chunks = [];
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 72 * 1024 * 1024) return json(res, 413, { error: 'Upload is too large. Maximum total file size is 50 MB.' });
            chunks.push(chunk);
          }
          let body;
          try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { return json(res, 400, { error: 'Invalid upload data' }); }
          if (editing && (!slugOK(target[1]) || target[1] !== body?.slug))
            return json(res, 400, { error: 'The link cannot change when editing a demo.' });
          if (!slugOK(body?.slug) || typeof body.name !== 'string' || !body.name.trim() || body.name.length > 160 || !Array.isArray(body.files) || !body.files.length || body.files.length > 1000) return json(res, 400, { error: 'Enter a company name, valid URL slug and 1–1,000 files.' });
          const files = [], seen = new Set(); let total = 0;
          for (const file of body.files) {
            if (typeof file?.path !== 'string' || file.path.length > 1024 || file.path.split('/').length > 64 || !safeParts(file.path.split('/')) || typeof file.content !== 'string' || file.content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.content)) return json(res, 400, { error: 'Invalid file path or content. Hidden files are not allowed.' });
            const key = file.path.toLowerCase();
            if (seen.has(key)) return json(res, 400, { error: 'Duplicate file paths' });
            seen.add(key);
            const content = Buffer.from(file.content, 'base64'); total += content.length;
            files.push({ path: file.path, content });
          }
          const pages = files.map(f => f.path).filter(name => !name.includes('/') && /\.html?$/i.test(name));
          const homepage = body.homepage || pages.find(name => name.toLowerCase() === 'index.html') || (pages.length === 1 ? pages[0] : '');
          if (!pages.includes(homepage) || (seen.has('index.html') && homepage.toLowerCase() !== 'index.html'))
            return json(res, 400, { error: 'Select a top-level HTML homepage. An existing index.html is always the homepage.' });
          if (total > 50 * 1024 * 1024) return json(res, 413, { error: 'Maximum total file size is 50 MB.' });
          if (!files.find(f => f.path === homepage).content.toString('utf8').trim())
            return json(res, 400, { error: 'The homepage is empty. Choose a complete HTML file.' });
          for (const file of files) {
            const key = file.path.toLowerCase();
            for (let i = key.indexOf('/'); i !== -1; i = key.indexOf('/', i + 1)) {
              if (seen.has(key.slice(0, i))) return json(res, 400, { error: 'A file and a folder have the same path.' });
            }
          }
          await publish({ slug: body.slug, name: body.name, files, homepage, revision: body.revision, pwa: body.pwa, appName: body.appName, publicEnabled: body.publicEnabled }, editing);
          return json(res, editing ? 200 : 201, { url: publicURL + '/' + body.slug + '/' });
        }
        return json(res, 404, { error: 'Not found' });
      }
      if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: 'Method not allowed' });
      if (pathname === '/') {
        if (!account.hasAccount()) { res.writeHead(302, { Location: '/admin' }); return res.end(); }
        return serve(res, path.join(ROOT, 'public/index.html'), false, req.method);
      }
      if (pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const parts = pathname.slice(1).split('/');
      if (!slugOK(parts[0])) return json(res, 404, { error: 'Demo not found' });
      if (parts.at(-1) === '') parts[parts.length - 1] = 'index.html';
      const embedded = req.headers['sec-fetch-dest'] === 'iframe' && parts.length === 2;
      const route = !embedded && pathname === url.pathname && pwaRequest(parts, url);
      if (!safeParts(parts) && !route) return json(res, 404, { error: 'Page not found' });
      // Open the file before releasing the slug so a concurrent edit cannot mix versions.
      return await withDemo(parts[0], async () => {
        if (!await isPublic(parts[0])) return unavailable(req, res);
        if (parts.length === 1) {
          res.writeHead(308, { Location: `/${parts[0]}/${url.search}` }); return res.end();
        }
        if (route) {
          const home = path.join(dataReal, parts[0], 'index.html');
          if ((await fs.realpath(home).catch(() => null)) === home) {
            const demo = await describe(parts[0]);
            if (demo.pwa) return servePwa(req, res, demo, route, home,
              () => demoAnalytics.script(demo.slug, req, account.authenticated(req)));
          }
          if (route !== 'home') return json(res, 404, { error: 'App unavailable' });
        }
        return serveUpload(req, res, parts);
      });
    } catch (error) {
      if (error instanceof RequestError) return json(res, error.status, { error: error.message });
      if (error instanceof URIError) return json(res, 400, { error: 'Invalid URL' });
      console.error('Request failed:', error.message);
      if (!res.headersSent) json(res, 500, { error: 'Unable to complete the request. Check server logs and dataset permissions.' });
      else res.destroy();
    }
  });
  server.on('close',()=>{outreach.close();demoAnalytics.close();crm.close();leads.close().catch(()=>{});});
  if(options.manual)server.outreach=outreach;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await createApp();
  app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log(`Lead websites listening on port ${process.env.PORT || 3000}`));
}


