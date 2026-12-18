import { isIP, BlockList } from 'node:net';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { randomBytes, randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { readJSON, RequestError } from '../account.mjs';

const DAY = 86400_000;
const dayKey = time => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
const robot = /bot|crawler|spider|preview|facebookexternalhit|facebot|slurp|headless|lighthouse|pingdom|uptime/i;

// The local Nginx proxy appends its client at the right edge of X-Forwarded-For.
// Never take the leftmost (client-supplied) entry or use this for authentication.
const local = new BlockList();
for (const [net, prefix] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8]]) local.addSubnet(net, prefix);
local.addAddress('::1', 'ipv6');
local.addSubnet('fc00::', 7, 'ipv6');
function normalise(input) {
  const ip = String(input || '').trim().replace(/^::ffff:(?=\d+\.)/i, '');
  if (ip.includes('%') || !isIP(ip)) return null;
  return isIP(ip) === 6 ? new URL('http://[' + ip + ']/').hostname.slice(1, -1) : ip;
}
function viewAddress(req) {
  const peer = normalise(req.socket?.remoteAddress);
  if (!peer || !local.check(peer, isIP(peer) === 6 ? 'ipv6' : 'ipv4')) return peer;
  const forwarded = req.headers['x-forwarded-for'];
  return forwarded == null ? peer : normalise(String(forwarded).split(',').at(-1));
}
const retention = 30 * DAY;
const maxEntries = 50_000;

export async function createDemoAnalytics({ configDir, now = Date.now, onVisit }) {
  await fs.mkdir(configDir, { recursive: true });
  const file = path.join(configDir, 'demo-views.json');
  let state;
  try { state = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; state = { version: 1, startedAt: new Date(now()).toISOString(), totals: {}, days: {}, recent: {} }; await fs.writeFile(file, JSON.stringify(state), { mode: 0o600, flag: 'wx' }); }
  if (state.version !== 1 || !state.totals || !state.days || !state.recent) throw new Error('Invalid demo counter data.');
  const keyFile = path.join(configDir, 'demo-views.key');
  let key;
  try { key = await fs.readFile(keyFile); }
  catch (error) { if (error.code !== 'ENOENT') throw error; key = randomBytes(32); await fs.writeFile(keyFile, key, { mode: 0o600, flag: 'wx' }); }
  let tail = Promise.resolve();
  const sign = value => createHmac('sha256', key).update(value).digest('base64url');
  const serial = fn => { const job = tail.then(fn); tail = job.catch(() => {}); return job; };
  function decode(token) {
    if (typeof token !== 'string' || token.length > 1600) throw new RequestError(400, 'Invalid view token.');
    const [payload, signature, extra] = token.split('.');
    const expected = sign(payload || '');
    if (extra || !/^[A-Za-z0-9_-]{43}$/.test(signature || '') || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new RequestError(400, 'Invalid view token.');
    let data;
    try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { throw new RequestError(400, 'Invalid view token.'); }
    if (!/^[a-f0-9-]{36}$/.test(data.id || '') || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.slug || '') || data.slug.length > 80 || !Number.isFinite(data.expires) || data.expires < now()) throw new RequestError(400, 'View token expired. Reload the demo.');
    return data;
  }
  async function save(next) {
    await fs.writeFile(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
    await fs.rename(file + '.tmp', file);
    state = next;
  }
  const retained = () => {
    const cutoff = now() - retention;
    return (state.history || []).filter(row => row.time > cutoff);
  };
  const clean = () => serial(async () => {
    const history = retained();
    if (history.length !== (state.history || []).length) await save({ ...state, history });
  });
  await clean();
  const timer = setInterval(() => clean().catch(() => console.error('Could not expire demo history.')), 3600_000);
  timer.unref();
  function prune(next) {
    const cutoff = dayKey(now() - 89 * DAY);
    for (const date of Object.keys(next.days)) if (date < cutoff) delete next.days[date];
    for (const id of Object.keys(next.recent)) if (next.recent[id] < now()) delete next.recent[id];
    // Deduplication covers retries for a full token lifetime; bound retained events.
    const ids = Object.keys(next.recent);
    for (let i = 0; i < ids.length - 50_000; i++) delete next.recent[ids[i]];
  }
  return {
    close() { clearInterval(timer); },
    forget(slug) {
      return serial(async () => {
        const history = retained().filter(row => row.slug !== slug);
        if (history.length !== (state.history || []).length) await save({ ...state, history });
      });
    },
    history(slug) {
      const rows = retained().filter(row => row.slug === slug).reverse()
        .map(({ time, ip, log }) => ({ at: new Date(time).toISOString(), ip, ...(log === true ? { log: true } : {}) }));
      const firstDay = dayKey(now() - 89 * DAY);
      const days = Object.entries(state.days)
        .filter(([day, counts]) => day >= firstDay && Object.hasOwn(counts, slug))
        .map(([day, counts]) => ({ day, views: counts[slug] }))
        .sort((a, b) => b.day.localeCompare(a.day));
      return { rows, days, distinct: new Set(rows.map(row => row.ip).filter(Boolean)).size,
        total: Object.hasOwn(state.totals, slug) ? state.totals[slug].views : 0 };
    },
    script(slug, req, preview) {
      if (preview || robot.test(req.headers['user-agent'] || '') || /prefetch|prerender/i.test(String(req.headers['purpose'] || '') + String(req.headers['sec-purpose'] || ''))) return '';
      const ref = new URL(req.url || '/', 'http://local').searchParams.get('iv');
      const campaign = /^[a-f0-9]{48}$/.test(ref || '') ? ref : undefined;
      const payload = Buffer.from(JSON.stringify({ id: randomUUID(), campaign, slug, expires: now() + DAY })).toString('base64url');
      return `<script src="/demo-analytics/view.js" data-view-token="${payload}.${sign(payload)}"></script>`;
    },
    async event(req, res, json, preview) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.writeHead(204); return res.end(); }
      if (req.method !== 'POST') throw new RequestError(405, 'Use POST.');
      const { token } = await readJSON(req, 2000), data = decode(token);
      if (preview || robot.test(req.headers['user-agent'] || '')) return json(res, 200, { ok: true });
      await serial(async () => {
        if (state.recent[data.id] >= now()) return;
        const next = structuredClone(state), at = new Date(now()).toISOString(), today = dayKey(now());
        prune(next);
        next.recent[data.id] = data.expires;
        const total = Object.hasOwn(next.totals, data.slug) ? next.totals[data.slug] : { views: 0, lastViewed: null };
        next.totals[data.slug] = { views: total.views + 1, lastViewed: at };
        next.days[today] ||= {};
        next.days[today][data.slug] = (Object.hasOwn(next.days[today], data.slug) ? next.days[today][data.slug] : 0) + 1;
        next.history = retained().slice(1 - maxEntries);
        next.history.push({ slug: data.slug, time: Date.parse(at), ip: viewAddress(req) });
        await save(next);
        if(data.campaign) onVisit?.(data.slug,data.campaign);
      });
      return json(res, 200, { ok: true });
    },
    snapshot(slugs) {
      const today = dayKey(now()), week = dayKey(now() - 6 * DAY), month = dayKey(now() - 29 * DAY);
      const rows = Object.fromEntries(slugs.map(slug => [slug, { views: (Object.hasOwn(state.totals, slug) ? state.totals[slug].views : 0), today: 0, last7Days: 0, last30Days: 0, lastViewed: (Object.hasOwn(state.totals, slug) ? state.totals[slug].lastViewed : null) }]));
      for (const [date, counts] of Object.entries(state.days)) {
        if (date > today || date < month) continue;
        for (const [slug, count] of Object.entries(counts)) {
          if (!Object.hasOwn(rows, slug)) continue;
          if (date === today) rows[slug].today += count;
          if (date >= week) rows[slug].last7Days += count;
          rows[slug].last30Days += count;
        }
      }
      const totals = { views: 0, today: 0, last7Days: 0, last30Days: 0 };
      for (const row of Object.values(rows)) for (const name of Object.keys(totals)) totals[name] += row[name];
      return { startedAt: state.startedAt, timezone: 'Europe/London', totals, demos: rows };
    }
  };
}
