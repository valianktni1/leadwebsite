import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../server.mjs';
import { openDemoStorage } from '../lib/demo-storage.mjs';

const file = (path, text) => ({ path, content: Buffer.from(text).toString('base64') });
const original = { slug: 'example', name: 'Example', files: [file('original.htm', '<body>First</body>'), file('old.jpg', 'old')] };
async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-edit-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('the studio can publish a new version at one link and keep the existing visit history', async t => {
  const root = await temp(t);
  const dataDir = path.join(root, 'data');
  const app = await createApp({ dataDir, configDir: path.join(root, 'config'), seedDir: false });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + app.address().port;
  let cookie = '';
  const send = (method, url, body, headers) => fetch(base + url, {
    method, headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cookie, ...headers },
    body: JSON.stringify(body)
  });
  const list = '/api/demos', dest = list + '/example';
  const current = async () => (await (await send('GET', list)).json()).demos.find(d => d.slug === 'example');
  const history = async () => (await send('GET', dest + '/history')).json();
  const get = async () => (await fetch(base + '/example/')).text();
  try {
    const setup = await send('POST', '/api/auth/setup', { email: 'studio@example.org', password: randomUUID() });
    cookie = setup.headers.get('set-cookie').split(';')[0];
    const first = await send('POST', list, original);
    assert.equal(first.status, 201);
    const url = (await first.json()).url;
    const token = (await get()).match(/data-view-token="([^"]+)"/)[1];
    assert.ok((await send('POST', '/demo-analytics/event', { token }, { Cookie: '', 'X-Forwarded-For': '203.0.113.3' })).ok);
    const before = await current(), stats = await history();
    assert.equal(stats.total, 1);
    const update = { ...original, revision: before.revision, name: 'Revised name', files: [file('Revision 2.html', '<body>Second</body>')] };
    assert.equal((await send('PUT', dest, update, { Cookie: '' })).status, 401);
    assert.equal((await send('PUT', dest, update, { Origin: 'https://example.net' })).status, 403);
    assert.equal((await send('PUT', dest, { ...update, slug: 'other' })).status, 400);
    assert.equal((await send('PUT', list + '/unknown', { ...update, slug: 'unknown' })).status, 404);
    assert.equal((await send('POST', list, update)).status, 409);
    for (const files of [[], [file('empty.html', ' ')], [file('note.txt', 'x')], [file('../index.html', 'x')],
      [file('.demo.json','x'), ...update.files], [file('a.html','x'), file('A.html','y')],
      [file('a','x'), file('a/index.html','y'), ...update.files]]) {
      assert.equal((await send('PUT', dest, { ...update, files })).status, 400);
    }
    assert.match(await get(), /First/);
    assert.deepEqual(await current(), before);
    const saved = await send('PUT', dest, update);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).url, url);
    const after = await current();
    assert.equal(after.name, 'Revised name');
    assert.equal(after.created, before.created);
    assert.equal(after.url, before.url);
    assert.ok(after.updated);
    assert.notEqual(after.revision, before.revision);
    assert.deepEqual(after.stats, before.stats);
    assert.deepEqual(await history(), stats);
    assert.match(await get(), /Second/);
    assert.equal((await fetch(base + '/example/old.jpg')).status, 404);
    assert.equal((await fetch(base + '/example/.demo.json')).status, 404);
    assert.equal((await send('PUT', dest, update)).status, 409);
    const folder = { ...update, revision: after.revision, homepage: 'home.html',
      files: [file('home.html', '<body>Third</body>'), file('about.html', 'About'), file('css/main.css', 'body{}')] };
    const [a,b,...reads] = await Promise.all([send('PUT', dest, folder), send('PUT', dest, folder), ...Array.from({ length: 8 }, get)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    for (const html of reads) assert.match(html, /Second|Third/);
    assert.match(await get(), /Third/);
    assert.equal(await (await fetch(base + '/example/css/main.css')).text(), 'body{}');
    assert.match(await (await fetch(base + '/example/about.html')).text(), /About/);
    assert.equal((await fetch(base + '/example/')).headers.get('cache-control'), 'no-store');
    assert.deepEqual(await history(), stats);
    assert.deepEqual(await fs.readdir(dataDir), ['example']);
    assert.equal((await send('DELETE', dest)).status, 200);
    assert.equal((await send('PUT', dest, folder)).status, 404);
  } finally {
    await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); });
  }
});

test('manual sites retain their original date and a failed switch restores the previous site', async t => {
  const root = await temp(t), dir = path.join(root, 'manual');
  const valid = slug => slug === 'manual';
  await fs.mkdir(dir);
  const index = path.join(dir, 'index.html');
  await fs.writeFile(index, 'Previous');
  const { describe, publish } = await openDemoStorage(root, valid);
  const original = await describe('manual');
  const payload = { ...original, homepage: 'index.html', files: [{ path: 'index.html', content: Buffer.from('New') }] };
  const rename = fs.rename;
  const stub = t.mock.method(fs, 'rename', async (from, to) => {
    if (path.basename(from).startsWith('.upload-')) throw new Error('Simulated disk error');
    return rename(from, to);
  });
  try { await assert.rejects(publish(payload, true), /Simulated disk error/); }
  finally { stub.mock.restore(); }
  assert.equal(await fs.readFile(index, 'utf8'), 'Previous');
  const backup = path.join(root, '.replacing-manual.' + randomUUID());
  await fs.rename(dir, backup);
  await openDemoStorage(root, valid);
  assert.equal(await fs.readFile(index, 'utf8'), 'Previous');
  await publish(payload, true);
  assert.equal((await describe('manual')).created, original.created);
  assert.equal(await fs.readFile(index, 'utf8'), 'New');
  assert.deepEqual(await fs.readdir(root), ['manual']);
});
