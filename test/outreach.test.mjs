import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { simpleParser } from 'mailparser';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server.mjs';
import { classify } from '../lib/mail-feedback.mjs';

const login = { email: 'admin@example.org', password: randomUUID() };
const profile = {
  host: 'smtp.hostinger.com',
  port: 465,
  security: 'tls',
  fromName: 'Ivory Digital',
  fromEmail: 'sales@example.org',
  username: 'sales@example.org',
  password: randomUUID(),
};
const second = {
  ...profile,
  profile: 'second',
  fromEmail: login.email,
  username: login.email,
  password: randomUUID(),
};
const baseDraft = {
  action: 'draft',
  name: 'Parks',
  profile: 'second',
  subject: 'Hi {{name}}',
  body: 'For {{business}}',
  interval: 2,
  follow: 4,
  demos: ['web', 'app'],
  track: true,
  rows: [
    { business: 'Park & Co', person: 'Pat', email: 'park@example.org' },
    { business: 'Duplicate', email: 'PARK@example.org' },
    { business: 'Other', email: 'other@example.org' },
  ],
};
async function fixture(t) {
  const root = await fs.mkdtemp(join(tmpdir(), 'outreach-'));
  const dataDir = join(root, 'data'),
    configDir = join(root, 'private');
  for (const slug of ['web', 'app']) {
    await fs.mkdir(join(dataDir, slug), { recursive: true });
    await fs.writeFile(join(dataDir, slug, 'index.html'), '<body>Demo</body>');
  }
  let app, cookie, url;
  const f = { configDir, now: Date.now(), sent: [], copied: [], feedback: [] };
  async function stop() {
    if (app?.listening) await new Promise((resolve) => app.close(resolve));
  }
  t.after(async () => {
    await stop();
    await fs.rm(root, { recursive: true, force: true });
  });
  const req = async (path, body, isAdmin = true) =>
    fetch(url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: url,
        ...(isAdmin && cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body),
    });
  const post = async (body, code = 200, path = '/api/outreach') => {
    const r = await req(path, body);
    const x = await r.json();
    assert.equal(r.status, code, x.error || 'response status');
    return x;
  };
  async function start() {
    app = await createApp({
      configDir,
      dataDir,
      publicURL: 'https://example.org',
      seedDir: false,
      clock: () => f.now,
      manual: true,
      mailTransport: (s) => ({
        async sendMail(m) {
          if (f.fail) throw f.fail;
          f.sent.push({ s, m });
          return { messageId: m.messageId };
        },
      }),
      saveSentCopy: async (a, m) => {
        f.copied.push({ a, m });
        if (f.failCopy) throw Error('test');
      },
      inbox: async (auth, since, contacts, cb) => {
        if (auth.user === login.email) for (const m of f.feedback) cb(m);
      },
    });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
    url = 'http://127.0.0.1:' + app.address().port;
    const auth = await req(cookie ? '/api/auth/login' : '/api/auth/setup', login);
    cookie = auth.headers.get('set-cookie').split(';')[0];
    f.tick = app.outreach.tick;
    f.visit = app.outreach.visit;
    f.sync = app.outreach.sync;
  }
  await start();
  for (const p of [profile, second]) await post(p, 200, '/api/settings/smtp');
  f.draft = async (p = {}) => (await post({ ...baseDraft, ...p })).current;
  f.schedule = (c, p = {}, status = 200) =>
    post(
      {
        action: 'schedule',
        id: c.id,
        approve: true,
        consent: true,
        trackingConsent: true,
        revision: JSON.stringify(c.config),
        recipients: c.rows.map((r) => r.id).join(','),
        ...p,
      },
      status,
    );
  f.detail = async (c) => (await post({ action: 'detail', id: c.id })).current;
  Object.assign(f, { post, req, stop, start, url: () => url });
  return f;
}
test('two sender identities survive restart. Campaigns are private and approval binds the current draft', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.req('/api/outreach', undefined, false)).status, 401);
  await f.stop();
  await f.start();
  const settings = await f.post(undefined, 200, '/api/settings/smtp');
  assert.equal(settings.fromEmail, profile.fromEmail);
  assert.equal(settings.profiles[1].fromEmail, second.fromEmail);
  assert.doesNotMatch(JSON.stringify(settings), /secret|mail\.key/);
  const file = await fs.readFile(join(f.configDir, 'settings.json'), 'utf8');
  assert(!file.includes(second.password) && !file.includes(profile.password));
  const c = await f.draft();
  assert.equal(c.rows.length, 2);
  await f.tick();
  assert.equal(f.sent.length, 0);
  await f.schedule(c, { consent: false }, 400);
  await f.schedule(c, { trackingConsent: false }, 400);
  const next = await f.draft({ id: c.id });
  await f.schedule(c, {}, 409);
  await f.schedule(next, { due: f.now + 1000 });
  await f.tick();
  assert.equal(f.sent.length, 0);
  f.now += 1100;
  await Promise.all([f.tick(), f.tick()]);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].s.auth.user, second.username);
  assert.deepEqual(f.sent[0].m.raw, f.copied[0].m);
  const m = await simpleParser(f.sent[0].m.raw);
  assert.equal(m.subject, 'Hi Pat');
  assert.match(m.html, /Park &amp; Co/);
  assert.equal(m.from.value[0].address, second.fromEmail);
  await f.tick();
  assert.equal(f.sent.length, 1);
  await f.post({ action: 'pause', id: c.id });
  f.now += 130000;
  await f.tick();
  assert.equal(f.sent.length, 1);
  await f.post({ action: 'resume', id: c.id });
  await f.tick();
  assert.equal(f.sent.length, 2);
  assert.equal((await f.detail(c)).state, 'complete');
  await f.schedule(next, {}, 409);
});
test('open estimates, visible loads, replay, preview exclusion and unsubscribe across senders', async (t) => {
  const f = await fixture(t),
    c = await f.draft();
  await f.schedule(c);
  await f.tick();
  const m = await simpleParser(f.sent[0].m.raw);
  const link = m.html.match(/href="https:\/\/example.org(\/web\/\?iv=[a-f0-9]+)"/)[1];
  const pixel = m.html.match(/<img src="https:\/\/example.org(.*?)"/)[1];
  const stop = m.html.match(/href="https:\/\/example.org(\/demo-analytics\/mail\/stop\/[a-f0-9]+)"/)[1];
  assert(!link.includes('@'));
  assert.match(f.sent[0].m.raw.toString(), /List-Unsubscribe-Post: List-Unsubscribe=One-Click/i);
  await f.req(pixel);
  assert.equal((await f.detail(c)).rows[0].events.length, 1);
  for (let i = 0; i < 2; i++) await f.req(pixel, undefined, false);
  const demo = await (await f.req(link, undefined, false)).text();
  const token = /data-view-token="([^"]+)"/.exec(demo)[1];
  for (let i = 0; i < 2; i++) await f.req('/demo-analytics/event', { token }, false);
  assert.deepEqual(
    (await f.detail(c)).rows[0].events.map((e) => e.kind),
    ['web', 'open', 'sent'],
  );
  await f.req(stop, undefined, false);
  assert.equal((await f.post()).exclusions.length, 0);
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await fetch(f.url() + stop, { method: 'POST', body: 'List-Unsubscribe=One-Click' })).status,
      200,
    );
  assert.equal((await f.post()).exclusions.length, 1);
  assert.equal((await f.detail(c)).rows[0].events.length, 4);
  const d = await f.draft({ profile: 'primary' });
  assert.equal(d.rows[0].state, 'excluded');
  await f.post(
    { to: 'park@example.org', message: 'Test', subject: 'Checking', slugs: [] },
    409,
    '/api/email/send',
  );
});
test('no tracking without opt-in, Sent copy failures are safe, reply sync is idempotent and clears reminders', async (t) => {
  const f = await fixture(t),
    c = await f.draft({ track: false });
  f.failCopy = true;
  await f.schedule(c, { trackingConsent: false });
  await f.tick();
  const m = await simpleParser(f.sent[0].m.raw);
  assert.doesNotMatch(m.html, /<img|\?iv=/);
  assert.match(m.html, /unsubscribe/i);
  const summary = await f.post();
  assert.equal(summary.reminders.length, 1);
  f.feedback.push({ email: c.rows[0].email, kind: 'reply', ref: m.messageId, key: 'reply', at: f.now + 10 });
  await f.sync();
  await f.sync();
  const row = (await f.detail(c)).rows[0];
  assert.equal(row.copy, 'unconfirmed');
  assert.equal(row.events.length, 2);
  assert.equal(row.remind, null);
  f.feedback.push({ email: row.email, kind: 'unsubscribed', key: 'stop', at: f.now + 15 });
  await f.sync();
  assert.equal((await f.post()).exclusions.length, 1);
  await f.post({ action: 'cancel', id: c.id });
  f.now += 180000;
  await f.tick();
  assert.equal(f.sent.length, 1);
});
test('unknown SMTP result and interrupted send never auto-retry', async (t) => {
  const f = await fixture(t);
  const c = await f.draft();
  await f.schedule(c);
  f.fail = Error('simulated timeout');
  await f.tick();
  assert.equal((await f.detail(c)).state, 'paused');
  assert.equal((await f.detail(c)).rows[0].state, 'uncertain');
  await f.stop();
  const db = new DatabaseSync(join(f.configDir, 'outreach.sqlite'));
  db.exec("UPDATE sends SET state='scheduled'; UPDATE people SET state='sending' WHERE state='pending'");
  db.close();
  await f.start();
  await f.tick();
  assert.equal((await f.detail(c)).state, 'paused');
  assert.equal((await f.detail(c)).rows[1].state, 'uncertain');
  assert.equal(f.sent.length, 0);
});
test('inbox recognises permanent failures, opt-outs and quoted unsubscribe footers', async () => {
  const raw = (text, from = 'pat@example.org', sub = 'Demo') =>
    Buffer.from('From: ' + from + '\r\nMessage-ID: <e@example.org>\r\nSubject: ' + sub + '\r\n\r\n' + text);
  assert.equal((await classify(raw('No more emails please'))).kind, 'unsubscribed');
  assert.equal(
    (await classify(raw('Great, can you call?\r\nOn Tuesday Mark wrote:\r\n> Unsubscribe'))).kind,
    'reply',
  );
  assert.equal(
    (
      await classify(
        raw(
          'Final-Recipient: rfc822; pat@example.org\r\nAction: failed\r\nStatus: 5.1.1',
          'mailer-daemon@example.org',
        ),
      )
    ).kind,
    'bounced',
  );
  assert.equal(await classify(raw('Out', 'pat@example.org', 'Automatic reply: Hi')), undefined);
});

test('hard mailbox failures exclude the address and a late opt-out blocks a pending contact', async (t) => {
  const f = await fixture(t);
  const c = await f.draft({ variable: true });
  await f.schedule(c);
  f.fail = Object.assign(Error('Mailbox'), {
    responseCode: 550,
    response: '550 5.1.1 Receiver unknown',
    command: 'RCPT TO',
  });
  await f.tick();
  const first = await f.detail(c);
  assert.equal(first.rows[0].events[0].kind, 'bounced');
  await f.post({ action: 'exclude', email: 'Other@example.org' });
  f.now += 180000;
  f.fail = null;
  await f.tick();
  assert.equal((await f.detail(c)).state, 'complete');
  assert.equal(f.sent.length, 0);
  assert.equal((await f.post()).exclusions.length, 2);
});
test('private history import is read-only, deduplicates after restart and keeps the opt-out', async (t) => {
  const f = await fixture(t);
  await f.stop();
  const p = {
    business: 'Old project',
    email: 'park@example.org',
    at: f.now - 100000,
    msg: '<example@example.org>',
    outcome: 'unsubscribed',
    received: f.now - 100,
    key: 'reply-key',
  };
  const seed = {
    exclusions: [{ email: p.email, kind: p.outcome, at: p.received }],
    history: [{ id: 'old', name: 'Previous', from: login.email, created: p.at, people: [p] }],
  };
  for (let i = 0; i < 2; i++) {
    await fs.writeFile(join(f.configDir, 'outreach-history.import.json'), JSON.stringify(seed));
    await f.start();
    const s = await f.post();
    assert.equal(s.lists.length, 1);
    assert.equal(s.lists[0].sent, 1);
    assert.equal(s.exclusions.length, 1);
    const c = await f.detail(s.lists[0]);
    await f.schedule(c, {}, 409);
    await f.tick();
    assert.equal(f.sent.length, 0);
    await f.stop();
  }
});
test('a CRM block added after approval is honoured, template is reusable and deleted demos pause the queue', async (t) => {
  const f = await fixture(t);
  const c = await f.draft();
  await f.schedule(c);
  const r = await f.post({
    action: 'template',
    name: 'New',
    subject: 'For {{business}}',
    body: 'Dear {{name}}',
  });
  assert.equal(r.templates[0].name, 'New');
  const crm = new DatabaseSync(join(f.configDir, 'ivory-crm.sqlite'));
  crm
    .prepare('INSERT INTO records(id,rev,body) VALUES(?,?,?)')
    .run(randomUUID(), 1, JSON.stringify({ blocked: true, email: c.rows[0].email }));
  crm.close();
  await f.tick();
  assert.equal((await f.detail(c)).rows[0].state, 'excluded');
  await fs.rm(join(f.configDir, '../data/web/index.html'));
  await f.tick();
  assert.equal((await f.detail(c)).state, 'paused');
  assert.equal(f.sent.length, 0);
});
