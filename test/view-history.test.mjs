import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server.mjs';
import { createDemoAnalytics } from '../lib/demo-analytics.mjs';

const tokenFrom = html => html.match(/data-view-token="([^"]+)"/)[1];
async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'history-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
test('history preserves earlier counts, isolates demos, normalises proxy IPs and expires details', async t => {
  const configDir = await temp(t);
  const file = path.join(configDir, 'demo-views.json');
  let time = Date.parse('2026-07-02T12:00:00Z');
  await fs.writeFile(file, JSON.stringify({ version: 1, startedAt: '2026-07-01T00:00:00Z', totals: { first: { views: 4, lastViewed: '2026-07-01T12:00:00Z' } }, days: { '2026-07-01': { first: 4 } }, recent: {} }));
  let counter = await createDemoAnalytics({ configDir, now: () => time });
  assert.deepEqual(counter.history('first'), { total: 4, rows: [], distinct: 0, days: [{ day: '2026-07-01', views: 4 }] });
  async function record(slug, peer, forwarded) {
    const token = tokenFrom(counter.script(slug, { headers: {} }, false));
    for (let i = 0; i < 2; i++) {
      const request = Object.assign(Readable.from([Buffer.from(JSON.stringify({ token }))]), {
        method: 'POST', socket: { remoteAddress: peer }, headers: { 'content-type': 'application/json', 'x-forwarded-for': forwarded }
      });
      await counter.event(request, { setHeader() {} }, () => {}, false);
    }
    time += 1000;
  }
  await record('first', '::ffff:172.18.0.2', '203.0.113.234, 198.51.100.5');
  await record('first', '198.51.100.5', '203.0.113.234');
  await record('second', '10.0.0.2', '192.0.2.1');
  await record('first', '10.0.0.2', '2001:db8:0::5');
  counter.close();
  counter = await createDemoAnalytics({ configDir, now: () => time });
  assert.deepEqual(counter.history('first').rows.map(r => r.ip), ['2001:db8::5', '198.51.100.5', '198.51.100.5']);
  assert.equal(counter.history('first').distinct, 2);
  assert.equal(counter.history('first').rows[0].log, undefined);
  counter.close();
  const imported = JSON.parse(await fs.readFile(file, 'utf8'));
  imported.history[0].log = true;
  await fs.writeFile(file, JSON.stringify(imported));
  counter = await createDemoAnalytics({ configDir, now: () => time });
  assert.equal(counter.history('first').rows.at(-1).log, true);
  assert.equal(counter.history('first').rows[0].log, undefined);
  assert.equal(counter.history('first').total, 7);
  assert.equal(counter.history('second').rows.length, 1);
  await counter.forget('second');
  assert.equal(counter.history('second').rows.length, 0);
  assert.equal(counter.history('first').rows.length, 3);
  counter.close();
  time += 30 * 86400_000;
  counter = await createDemoAnalytics({ configDir, now: () => time });
  assert.equal(counter.history('first').rows.length, 0);
  assert.equal(counter.history('first').total, 7);
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), /198\.51|2001:db8/);
  counter.close();
});

test('only the signed-in studio can read individual views', async t => {
  const root = await temp(t), dataDir = path.join(root, 'data');
  await fs.mkdir(path.join(dataDir, 'studio-test'), { recursive: true });
  await fs.writeFile(path.join(dataDir, 'studio-test', 'index.html'), '<body>Test</body>');
  const app = await createApp({ dataDir, configDir: path.join(root, 'config'), seedDir: false });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + app.address().port;
    const post = (p, data, headers = {}) => fetch(base + p, { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json', Origin: base, ...headers } });
    const setup = await post('/api/auth/setup', { email: 'test@example.org', password: randomUUID() });
    assert.ok(setup.ok);
    const headers = { Cookie: setup.headers.get('set-cookie').split(';')[0] };
    const url = base + '/api/demos/studio-test/history';
    assert.equal((await fetch(url)).status, 401);
    const token = tokenFrom(await (await fetch(base + '/studio-test/')).text());
    assert.ok((await post('/demo-analytics/event', { token }, { 'X-Forwarded-For': '203.0.113.10' })).ok);
    const report = await fetch(url, { headers });
    assert.equal(report.headers.get('cache-control'), 'no-store');
    assert.equal((await report.json()).rows[0].ip, '203.0.113.10');
    assert.equal((await fetch(base + '/api/demos/absent/history', { headers })).status, 404);
    assert.doesNotMatch(await (await fetch(base + '/api/demos', { headers })).text(), /203\.0\.113/);
    const studio = await (await fetch(base + '/admin', { headers })).text();
    for (const id of ['tab-crm', 'view-history', 'demo-view-totals', 'today-viewings', 'today-dialog', 'today-list', 'today-close', 'today-refresh']) assert.ok(studio.includes('id="' + id + '"'));
    const css = studio.match(/href="(\/admin\/style\.css\?v=[a-f0-9]{16})"/)[1];
    const sheet = await (await fetch(base + css)).text();
    assert.match(sheet, /\.demo-view-totals\{display:grid;grid-template-columns:repeat\(4,/);
    assert.match(sheet, /\.demo-card-metrics\{display:grid;grid-template-columns:repeat\(3,/);
    assert.match(sheet, /\.view-history-link\{/);
    assert.match(await (await fetch(base + '/admin/app.js')).text(), /'View history'/);
    assert.doesNotMatch(await (await fetch(base + '/studio-test/', { headers })).text(), /data-view-token/);
  } finally {
    await new Promise(resolve => app.close(resolve));
  }
});

test('today’s dialog uses UK counts across the collection and keeps same-name demos separate', async () => {
  const script = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const helper = script.slice(script.indexOf('function viewedToday('), script.indexOf('async function refreshToday('));
  const viewedToday = runInNewContext(helper + '\nviewedToday');
  const items = [
    { name: 'Example', slug: 'example', stats: { today: 2, lastViewed: '2026-07-01T23:10:00Z' } },
    { name: 'Yesterday', slug: 'previous', stats: { today: 0, lastViewed: '2026-07-01T22:59:00Z' } },
    { name: 'Example', slug: 'example-app', publicEnabled: false, stats: { today: 3, lastViewed: '2026-07-02T09:15:00Z' } },
    { name: 'New', slug: 'new' }
  ];
  const rows = viewedToday(items);
  assert.deepEqual(rows.map(d => d.slug), ['example-app', 'example']);
  assert.equal(rows.reduce((sum, d) => sum + d.stats.today, 0), 5);
  assert.equal(items[0].slug, 'example');
  assert.deepEqual(viewedToday([items[1], items[3]]), []);
});
