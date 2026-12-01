import path from 'node:path';
import { promises as fs } from 'node:fs';
import { randomBytes, randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { readJSON, RequestError, emailOK } from '../account.mjs';

const defaults = { enabled: false, basePrice: 50000, includedPages: 1, extraPagePrice: 7500, monthlyHosting: null,
  monthlySeo: 3500, seoIncludedPages: 4, seoExtraPagePrice: 875,
  twoDiscount: 10, threePlusDiscount: 15, contactEmail: '', priceNote: 'Guide price. Final scope and any applicable VAT will be confirmed before work starts.', embedDemos: [] };
const events = new Set(['open', 'use', 'enquire']);
export async function createCalculator({ configDir, demoExists }) {
  const settingsFile = path.join(configDir, 'calculator-settings.json');
  const statsFile = path.join(configDir, 'calculator-usage.json');
  async function read(file, fallback) { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; return structuredClone(fallback); } }
  let settings = { ...defaults, ...await read(settingsFile, {}) };
  let usage = await read(statsFile, []);
  const retained = usage.filter(row => row.date >= new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10));
  if (retained.length !== usage.length) { usage = retained; await fs.writeFile(statsFile, JSON.stringify(usage), { mode: 0o600 }); }
  const keyPath = path.join(configDir, 'calculator-event.key');
  let key;
  try { key = await fs.readFile(keyPath); } catch (e) { if (e.code !== 'ENOENT') throw e; key = randomBytes(32); await fs.writeFile(keyPath, key, { mode: 0o600, flag: 'wx' }); }
  let tail = Promise.resolve();
  function transaction(fn) { const result = tail.then(fn); tail = result.catch(() => {}); return result; }
  async function write(file, value) { await fs.writeFile(file + '.tmp', JSON.stringify(value), { mode: 0o600 }); await fs.rename(file + '.tmp', file); }
  const sign = payload => createHmac('sha256', key).update(payload).digest('base64url');
  function tokenData(token) {
    if (typeof token !== 'string' || token.length > 1000) throw new RequestError(400, 'Invalid calculator session.');
    const [payload, signature, extra] = token.split('.');
    const expected = sign(payload || '');
    if (extra || !signature || signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new RequestError(400, 'Invalid calculator session.');
    let data; try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { throw new RequestError(400, 'Invalid calculator session.'); }
    if (!data.id || data.expires < Date.now()) throw new RequestError(400, 'Calculator session expired. Refresh the calculator.');
    return data;
  }
  function validate(body) {
    const next = {};
    if (typeof body.enabled !== 'boolean') throw new RequestError(400, 'Choose whether public pricing is enabled.');
    next.enabled = body.enabled;
    for (const name of ['basePrice', 'extraPagePrice', 'monthlyHosting', 'monthlySeo', 'seoExtraPagePrice']) {
      const value = body[name] === undefined && ['monthlySeo', 'seoExtraPagePrice'].includes(name) ? settings[name] : body[name];
      if (name === 'monthlyHosting' && value === null) { next[name] = null; continue; }
      if (!Number.isSafeInteger(value) || value < 0 || value > 10_000_000 || (name === 'basePrice' && value === 0)) throw new RequestError(400, 'Enter valid prices in pounds (up to £100,000).');
      next[name] = value;
    }
    if (!Number.isInteger(body.includedPages) || body.includedPages < 1 || body.includedPages > 50) throw new RequestError(400, 'Include between 1 and 50 pages in the base price.');
    next.includedPages = body.includedPages;
    const seoIncludedPages = body.seoIncludedPages ?? settings.seoIncludedPages;
    if (!Number.isInteger(seoIncludedPages) || seoIncludedPages < 1 || seoIncludedPages > 50) throw new RequestError(400, 'SEO must include between 1 and 50 pages.');
    next.seoIncludedPages = seoIncludedPages;
    for (const name of ['twoDiscount', 'threePlusDiscount']) {
      if (!Number.isInteger(body[name]) || body[name] < 0 || body[name] > 100) throw new RequestError(400, 'Discounts must be between 0 and 100%.');
      next[name] = body[name];
    }
    if (typeof body.contactEmail !== 'string' || (body.contactEmail && !emailOK(body.contactEmail))) throw new RequestError(400, 'Enter a valid enquiry email address or leave it blank.');
    next.contactEmail = body.contactEmail;
    if (typeof body.priceNote !== 'string' || body.priceNote.length > 350) throw new RequestError(400, 'Keep the pricing note under 350 characters.');
    next.priceNote = body.priceNote;
    if (!Array.isArray(body.embedDemos) || body.embedDemos.length > 2000 || body.embedDemos.some(s => typeof s !== 'string')) throw new RequestError(400, 'Choose the demos to show pricing on.');
    next.embedDemos = [...new Set(body.embedDemos)];
    return next;
  }
  return {
    embedded(slug) { return settings.enabled && settings.embedDemos.includes(slug); },
    async pageData(source, preview) {
      source = typeof source === 'string' && await demoExists(source) ? source : 'direct';
      const payload = Buffer.from(JSON.stringify({ id: randomUUID(), source, preview, expires: Date.now() + 86400_000 })).toString('base64url');
      return { settings: preview || settings.enabled ? { ...settings, embedDemos: undefined } : null, preview, token: payload + '.' + sign(payload) };
    },
    async event(req, res, json) {
      // Embedded demos run with an opaque origin. Only this anonymous, token-bound endpoint accepts it.
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.writeHead(204); res.end(); return; }
      if (req.method !== 'POST') throw new RequestError(405, 'Use POST.');
      const body = await readJSON(req, 3000), data = tokenData(body.token);
      if (!events.has(body.event)) throw new RequestError(400, 'Invalid calculator event.');
      if (data.preview) return json(res, 200, { ok: true });
      await transaction(async () => {
        const cutoff = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
        const next = usage.filter(row => row.date >= cutoff);
        let row = next.find(row => row.id === data.id);
        if (!row) { row = { id: data.id, date: new Date().toISOString().slice(0, 10), source: data.source, events: [] }; next.push(row); }
        // One count per stage per opening; repeated slider movements never inflate use counts.
        for (const event of body.event === 'open' ? ['open'] : ['open', body.event]) if (!row.events.includes(event)) row.events.push(event);
        await write(statsFile, next); usage = next;
      });
      json(res, 200, { ok: true });
    },
    async admin(req, res, url, json) {
      if (url.pathname === '/api/calculator/settings') {
        if (req.method === 'GET') return json(res, 200, settings);
        if (req.method !== 'POST') throw new RequestError(405, 'Use GET or POST.');
        const next = validate(await readJSON(req));
        for (const slug of next.embedDemos) if (!await demoExists(slug)) throw new RequestError(400, 'A selected demo is no longer available. Refresh the demo list.');
        await transaction(async () => { await write(settingsFile, next); settings = next; });
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/calculator/stats') {
        if (req.method !== 'GET') throw new RequestError(405, 'Use GET.');
        const today = new Date().toISOString().slice(0, 10);
        const from = url.searchParams.get('from') || new Date(Date.now() - 29 * 86400_000).toISOString().slice(0, 10);
        const to = url.searchParams.get('to') || today;
        const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
        if (!valid(from) || !valid(to) || from > to) throw new RequestError(400, 'Choose a valid date range.');
        const totals = { open: 0, use: 0, enquire: 0 }, sources = new Map();
        for (const row of usage.filter(row => row.date >= from && row.date <= to)) {
          if (!sources.has(row.source)) sources.set(row.source, { source: row.source, open: 0, use: 0, enquire: 0 });
          for (const event of row.events) { totals[event]++; sources.get(row.source)[event]++; }
        }
        return json(res, 200, { from, to, totals, sources: [...sources.values()].sort((a,b) => b.open - a.open) });
      }
    }
  };
}
