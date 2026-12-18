import { DatabaseSync } from 'node:sqlite';
import { randomUUID, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { readFileSync, existsSync, renameSync } from 'node:fs';
import { readJSON, emailOK, RequestError } from '../account.mjs';
import { readFeedback } from './mail-feedback.mjs';

const day = 86400000,
  token = () => randomBytes(24).toString('hex');
const invalid = (msg, status = 400) => {
  throw new RequestError(status, msg);
};
const field = (v, n = 180) => {
  if (typeof v !== 'string' || v.length > n || !v.trim() || /[\x00-\x1f]/.test(v))
    invalid('Check for empty or overlong fields and unexpected line breaks.');
  return v.trim();
};
const clean = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();
const validAddress = (v) => emailOK(v) && /^[^"\\()[\]:\s]+@[a-z0-9.-]+$/i.test(v);
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const expand = (s, r) =>
  s.replace(/\{\{(business|name)\}\}/g, (_, k) => (k === 'business' ? r.business : r.person || 'there'));
const labels = ['Website demo', 'App demo'];
function draft(b) {
  const subject = field(b.subject, 200);
  if (typeof b.body !== 'string' || !b.body.trim() || b.body.length > 16000 || b.body.includes('\0'))
    invalid('Write a message of up to 16,000 characters.');
  const body = b.body.trim();
  if (/[{}]/.test(expand(subject + body, { business: '', person: '' })))
    invalid('Use {{name}} and {{business}} as placeholders.');
  return { subject, body };
}
export function compose(c, r, base) {
  const root = base + '/demo-analytics/mail/',
    stop = root + 'stop/' + r.stop;
  const subject = expand(c.subject, r),
    body = expand(c.body, r);
  const links = c.demos
    .map((s, i) =>
      s ? { title: labels[i], url: base + '/' + s + '/' + (c.track ? '?iv=' + r.visit : '') } : null,
    )
    .filter(Boolean);
  const notice = c.track ? 'This email measures estimated opens and visits to these demos.' : '';
  const text = [
    body,
    ...links.map((l) => l.title + '\n' + l.url),
    notice,
    'Unsubscribe from Ivory Digital emails\n' + stop,
  ]
    .filter(Boolean)
    .join('\n\n');
  const html =
    '<div style="max-width:640px;font:16px/1.55 Arial,sans-serif;color:#203143">' +
    esc(body).replace(/\r?\n/g, '<br>') +
    links.map((l) => '<p><a href="' + esc(l.url) + '">' + l.title + '</a></p>').join('') +
    '<p style="font-size:13px;color:#516173">' +
    (notice ? notice + '<br>' : '') +
    '<a href="' +
    esc(stop) +
    '">Unsubscribe from Ivory Digital emails</a></p>' +
    (c.track ? '<img src="' + esc(root + 'open/' + r.pixel) + '" width="1" height="1" alt="">' : '') +
    '</div>';
  return {
    subject,
    html,
    text,
    to: r.email,
    headers: {
      'X-Ivory-Digital-App': 'leadwebsite',
      'List-Unsubscribe': '<' + stop + '>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}
export function openOutreach({
  configDir,
  publicURL,
  crm,
  account,
  demoExists,
  inbox = readFeedback,
  clock = Date.now,
  manual = false,
}) {
  const db = new DatabaseSync(join(configDir, 'outreach.sqlite'));
  const run = (q, ...v) => db.prepare(q).run(...v),
    one = (q, ...v) => db.prepare(q).get(...v),
    all = (q, ...v) => db.prepare(q).all(...v);
  const atomic = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      db.exec('COMMIT');
      return value;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS sends(id TEXT PRIMARY KEY,name TEXT,created INTEGER,config TEXT,state TEXT,due INTEGER,note TEXT DEFAULT '',approved INTEGER);
    CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY,list TEXT,business TEXT,person TEXT,email TEXT,state TEXT,visit TEXT UNIQUE,pixel TEXT UNIQUE,stop TEXT UNIQUE,sent INTEGER,msg TEXT,copy TEXT,remind INTEGER,UNIQUE(list,email));
    CREATE INDEX IF NOT EXISTS people_list ON people(list,state);
    CREATE INDEX IF NOT EXISTS people_email ON people(email);
    CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,person TEXT,at INTEGER,kind TEXT,external TEXT UNIQUE);
    CREATE INDEX IF NOT EXISTS events_person ON events(person,at);
    CREATE TABLE IF NOT EXISTS exclusions(email TEXT PRIMARY KEY,reason TEXT,at INTEGER);
    CREATE TABLE IF NOT EXISTS templates(name TEXT PRIMARY KEY,subject TEXT,body TEXT);
    CREATE TABLE IF NOT EXISTS meta(name TEXT PRIMARY KEY,value TEXT);`);
  const meta = (k) => one('SELECT value FROM meta WHERE name=?', k)?.value;
  const set = (k, v) => run('INSERT OR REPLACE INTO meta VALUES(?,?)', k, String(v));
  const record = (id, kind, at = clock(), key = null) =>
    run('INSERT OR IGNORE INTO events(person,at,kind,external) VALUES(?,?,?,?)', id, at, kind, key).changes;
  const excluded = (email) => !!one('SELECT 1 FROM exclusions WHERE email=?', clean(email));
  const blocked = (email) => excluded(email) || crm.blocked(clean(email));
  const get = (id) =>
    one('SELECT * FROM sends WHERE id=?', field(id, 110)) || invalid('Campaign not found.', 404);
  const config = (c) => JSON.parse(c.config);
  function exclude(email, reason, at = clock()) {
    const key = clean(email);
    if (!validAddress(key)) invalid('Enter a valid email address.');
    run('INSERT OR IGNORE INTO exclusions VALUES(?,?,?)', key, reason, at);
    run("UPDATE people SET state='excluded' WHERE email=? AND state='pending'", key);
    run('UPDATE people SET remind=NULL WHERE email=?', key);
  }
  function feedback({ key, ref, email, kind, at }, sender) {
    if (!['bounced', 'reply', 'unsubscribed'].includes(kind) || !Number.isFinite(at) || !key) return;
    const r = one(
      `SELECT p.* FROM people p JOIN sends s ON p.list=s.id
      WHERE p.sent IS NOT NULL AND p.sent<=? AND json_extract(s.config,'$.from')=?
      AND (p.msg=? OR p.email=?) ORDER BY (p.msg=?) DESC,p.sent DESC LIMIT 1`,
      at,
      sender,
      ref || '',
      clean(email),
      ref || '',
    );
    if (!r || (r.email !== clean(email) && kind !== 'reply')) return;
    atomic(() => {
      if (!record(r.id, kind, at, key)) return;
      run('UPDATE people SET remind=NULL WHERE id=?', r.id);
      if (kind !== 'reply') exclude(r.email, kind, at);
    });
  }
  // Optional private upgrade input. This format cannot specify a send operation.
  const seed = join(configDir, 'outreach-history.import.json');
  if (existsSync(seed)) {
    const data = JSON.parse(readFileSync(seed, 'utf8'));
    atomic(() => {
      for (const item of data.exclusions || []) exclude(item.email, item.kind, item.at);
      for (const item of data.history || []) {
        const id = 'archive-' + field(item.id, 60);
        if (one('SELECT id FROM sends WHERE id=?', id)) continue;
        run(
          "INSERT INTO sends(id,name,created,config,state) VALUES(?,?,?,?,'archive')",
          id,
          field(item.name),
          item.created,
          JSON.stringify({
            from: item.from,
            track: false,
            demos: [],
            subject: 'Previous campaign',
            body: '',
          }),
        );
        for (const p of item.people) {
          if (!validAddress(p.email) || !Number.isFinite(p.at)) invalid('Invalid historical record.');
          const rid = randomUUID();
          run(
            "INSERT INTO people(id,list,business,person,email,state,sent,msg) VALUES(?,?,?,?,?,'sent',?,?)",
            rid,
            id,
            field(p.business),
            '',
            clean(p.email),
            p.at,
            p.msg,
          );
          record(rid, 'sent', p.at);
          if (p.outcome) record(rid, p.outcome, p.received, p.key);
        }
      }
    });
    renameSync(seed, seed + '.applied');
  }
  // A process may stop after the SMTP acceptance and before the receipt is saved.
  // An interrupted job always requires manual reconciliation, never an automatic retry.
  atomic(() => {
    run(
      "UPDATE sends SET state='paused',note='Interrupted during sending. Check Sent before continuing.' WHERE id IN (SELECT list FROM people WHERE state='sending')",
    );
    run("UPDATE people SET state='uncertain' WHERE state='sending'");
  });
  let busy = false,
    syncing = false,
    closed = false;
  const idleClose = () => {
    if (closed && !busy && !syncing && db.isOpen) db.close();
  };
  function summary() {
    const lists =
      all(`SELECT s.id,s.name,s.state,s.created,s.due,s.note,json_extract(s.config,'$.from') AS sender,
      count(p.id) AS total,count(p.sent) AS sent,sum(p.state='pending') AS remaining
      FROM sends s LEFT JOIN people p ON p.list=s.id GROUP BY s.id ORDER BY s.created DESC,s.rowid DESC`);
    return {
      lists,
      senders: account.senders().map(({ id, fromEmail }) => ({ id, fromEmail })),
      exclusions: all('SELECT * FROM exclusions ORDER BY at DESC'),
      templates: all('SELECT * FROM templates ORDER BY name'),
      reminders:
        all(`SELECT p.id,p.list,p.business,p.email,p.remind,s.name FROM people p JOIN sends s ON s.id=p.list
        WHERE p.remind IS NOT NULL ORDER BY p.remind`).filter((p) => !blocked(p.email)),
      lastSync: meta('sync'),
      syncError: meta('syncError'),
      syncing,
    };
  }
  function detail(id) {
    const c = get(id),
      options = config(c);
    const rows = all(
      'SELECT id,business,person,email,state,sent,copy,remind FROM people WHERE list=? ORDER BY rowid',
      id,
    );
    const byId = new Map(rows.map((p) => [p.id, { ...p, blocked: blocked(p.email), events: [] }]));
    for (const e of all(
      'SELECT events.person,kind,at FROM events JOIN people p ON p.id=events.person WHERE p.list=? ORDER BY at DESC,events.id DESC',
      id,
    ))
      byId.get(e.person).events.push({ at: e.at, kind: e.kind });
    return { ...c, config: options, rows: [...byId.values()] };
  }
  async function validDemos(demos) {
    if (!Array.isArray(demos) || demos.length !== 2 || (demos[0] && demos[0] === demos[1]))
      invalid('Choose different website and app demos.');
    for (const slug of demos)
      if (
        slug !== '' &&
        (typeof slug !== 'string' || !/^[a-z0-9-]{1,80}$/.test(slug) || !(await demoExists(slug)))
      )
        invalid('A selected demo is unavailable. Check your collection.');
  }
  async function saveDraft(b) {
    const name = field(b.name, 110),
      id = b.id ? field(b.id, 45) : randomUUID();
    const message = draft(b);
    if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 1000)
      invalid('Include between 1 and 1,000 recipients.');
    if (!Number.isInteger(b.interval) || b.interval < 1 || b.interval > 1440)
      invalid('Use 1 to 1,440 minutes between emails.');
    if (b.variable !== undefined && typeof b.variable !== 'boolean') invalid('Check the email interval.');
    if (!Number.isInteger(b.follow) || b.follow < 0 || b.follow > 365)
      invalid('Check the reminder interval.');
    await validDemos(b.demos);
    const sender = account.senders().find((s) => s.id === b.profile);
    const cfg = {
      ...message,
      profile: sender?.id || '',
      from: sender?.fromEmail || '',
      demos: b.demos,
      track: b.track === true,
      variable: b.variable === true,
      interval: b.interval,
      follow: b.follow,
    };
    const seen = new Set();
    atomic(() => {
      if (b.id) {
        if (get(id).state !== 'draft') invalid('Only drafts can be edited.', 409);
        run('DELETE FROM people WHERE list=?', id);
        run('UPDATE sends SET name=?,config=? WHERE id=?', name, JSON.stringify(cfg), id);
      } else
        run(
          "INSERT INTO sends(id,name,created,config,state) VALUES(?,?,?,?,'draft')",
          id,
          name,
          clock(),
          JSON.stringify(cfg),
        );
      for (const row of b.rows) {
        const email = clean(row?.email);
        if (!validAddress(email)) invalid('Check each email address.');
        if (seen.has(email)) continue;
        seen.add(email);
        const business = field(row.business || email),
          person = row.person ? field(row.person, 90) : '';
        if (expand(cfg.subject, { business, person }).length > 240)
          invalid('Shorten the subject or business name.');
        run(
          'INSERT INTO people(id,list,business,person,email,state,visit,pixel,stop) VALUES(?,?,?,?,?,?,?,?,?)',
          randomUUID(),
          id,
          business,
          person,
          email,
          blocked(email) ? 'excluded' : 'pending',
          token(),
          token(),
          token(),
        );
      }
    });
    return id;
  }
  const complete = () =>
    run(`UPDATE sends SET state='complete',due=NULL WHERE state='scheduled'
    AND NOT EXISTS (SELECT 1 FROM people WHERE list=sends.id AND state IN ('pending','sending'))`);
  const pause = (id, note) =>
    run("UPDATE sends SET state='paused',note=? WHERE id=? AND state='scheduled'", note, id);
  async function tick() {
    if (closed || busy) return;
    busy = true;
    let c, r;
    try {
      complete();
      if (Number(meta('next') || 0) > clock()) return;
      c = one("SELECT * FROM sends WHERE state='scheduled' AND due<=? ORDER BY due,created LIMIT 1", clock());
      if (!c) return;
      const cfg = config(c);
      const profile = account.senders().find((p) => p.id === cfg.profile);
      if (!profile || profile.fromEmail !== cfg.from)
        return pause(c.id, 'Sender has changed. Restore the original address to continue.');
      await validDemos(cfg.demos);
      if (closed || get(c.id).state !== 'scheduled') return;
      r = one("SELECT * FROM people WHERE list=? AND state='pending' ORDER BY rowid LIMIT 1", c.id);
      if (!r) return;
      if (blocked(r.email)) {
        run("UPDATE people SET state='excluded' WHERE id=?", r.id);
        return;
      }
      if (!run("UPDATE people SET state='sending' WHERE id=? AND state='pending'", r.id).changes) return;
      const mail = compose(cfg, r, publicURL);
      mail.allowed = () => !closed && get(c.id).state === 'scheduled' && !blocked(r.email);
      const copy = await account.deliver(cfg.profile, cfg.from, mail, (msg) =>
        atomic(() => {
          const at = clock();
          run(
            "UPDATE people SET state='sent',sent=?,msg=?,remind=? WHERE id=?",
            at,
            msg,
            cfg.follow ? at + cfg.follow * day : null,
            r.id,
          );
          record(r.id, 'sent', at);
          const next = at + (cfg.variable ? 60000 + Math.floor(Math.random() * 60001) : cfg.interval * 60000);
          set('next', next);
          run('UPDATE sends SET due=? WHERE id=?', next, c.id);
        }),
      );
      if (copy === 'skipped')
        run(
          'UPDATE people SET state=? WHERE id=?',
          blocked(r.email) ? 'excluded' : get(c.id).state === 'cancelled' ? 'cancelled' : 'pending',
          r.id,
        );
      else run('UPDATE people SET copy=? WHERE id=?', copy, r.id);
      complete();
    } catch (e) {
      if (c) {
        if (r) {
          const hard = e.responseCode >= 500 && e.responseCode <= 599 && e.command === 'RCPT TO';
          if (hard && /5\.1\.[012]/.test(String(e.response || ''))) {
            atomic(() => {
              run("UPDATE people SET state='rejected' WHERE id=?", r.id);
              record(r.id, 'bounced');
              exclude(r.email, 'bounced');
              set('next', clock() + (config(c).variable ? 120000 : config(c).interval * 60000));
            });
            return;
          }
          const safe = ['EAUTH', 'EDNS', 'ECONNECTION'].includes(e.code);
          run(
            "UPDATE people SET state=? WHERE id=? AND state='sending'",
            safe ? 'pending' : 'uncertain',
            r.id,
          );
          pause(
            c.id,
            safe
              ? 'Connection failed. Check Email settings before resuming.'
              : 'Delivery is unconfirmed. Check Sent. This address will not be retried.',
          );
        } else pause(c.id, 'Check that both demos are still available.');
      }
    } finally {
      busy = false;
      idleClose();
    }
  }
  async function sync() {
    if (syncing || closed) return;
    syncing = true;
    try {
      let connected = 0,
        failed = 0;
      for (const sender of account.senders()) {
        if (closed) break;
        const auth = account.mailbox(sender.id);
        if (!auth) continue;
        const since = Math.max(clock() - 30 * day, Number(meta('since:' + sender.fromEmail) || 0) - day);
        const candidates = all(
          `SELECT p.email,p.msg,p.sent FROM people p JOIN sends s ON s.id=p.list WHERE
          json_extract(s.config,'$.from')=? AND p.sent>=? ORDER BY p.sent`,
          sender.fromEmail,
          clock() - 30 * day,
        );
        if (!candidates.length) continue;
        try {
          const started = clock();
          await inbox(
            auth,
            Math.max(since, candidates[0].sent),
            new Set(candidates.flatMap((r) => [r.email, r.msg]).filter(Boolean)),
            (m) => feedback(m, sender.fromEmail),
          );
          set('since:' + sender.fromEmail, started);
          connected++;
        } catch {
          failed++;
        }
      }
      if (connected) set('sync', clock());
      set(
        'syncError',
        failed
          ? 'A mailbox could not be checked. Check the saved Hostinger login.'
          : connected
            ? ''
            : 'No connected Hostinger sender has recent campaign mail.',
      );
    } finally {
      syncing = false;
      idleClose();
    }
  }
  function signal(code, kind, slug) {
    if (!/^[a-f0-9]{48}$/.test(code || '')) return;
    const r = one(
      `SELECT p.id,p.email,p.sent,s.config FROM people p JOIN sends s ON s.id=p.list
      WHERE p.${kind === 'open' ? 'pixel' : 'visit'}=? AND p.sent>=?`,
      code,
      clock() - 30 * day,
    );
    if (!r || !config(r).track || blocked(r.email)) return;
    if (kind !== 'open') {
      const i = config(r).demos.indexOf(slug);
      if (i < 0 || !slug) return;
      kind = i ? 'app' : 'web';
    }
    if (!one('SELECT 1 FROM events WHERE person=? AND kind=? AND at>?', r.id, kind, clock() - 10000))
      record(r.id, kind);
  }
  async function publicRequest(req, res, path, preview) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    const m = /^\/demo-analytics\/mail\/(open|stop)\/([a-f0-9]{48})$/.exec(path);
    const end = (status, body = '', type = 'text/plain; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (!m) return end(404);
    if (m[1] === 'open') {
      if (!['GET', 'HEAD'].includes(req.method)) return end(405);
      if (
        req.method === 'GET' &&
        !preview &&
        !/bot|crawler|spider|preview|prefetch|headless/i.test(
          [req.headers['user-agent'], req.headers.purpose, req.headers['sec-purpose']].join(' '),
        )
      )
        signal(m[2], 'open');
      return end(200, Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'), 'image/gif');
    }
    const person = one('SELECT id,email FROM people WHERE stop=? AND sent IS NOT NULL', m[2]);
    if (!person) return end(404, 'This link is unavailable. Reply to the original email to unsubscribe.');
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return end(405);
    if (req.method === 'POST') {
      let data = '';
      for await (const part of req) {
        data += part;
        if (data.length > 512) return end(400);
      }
      if (new URLSearchParams(data).get('List-Unsubscribe') !== 'One-Click') return end(400);
      atomic(() => {
        record(person.id, 'unsubscribed', clock(), 'stop:' + person.id);
        exclude(person.email, 'unsubscribed');
      });
    }
    const body = excluded(person.email)
      ? '<p>You are unsubscribed. You won’t receive any further marketing emails from Ivory Digital.</p>'
      : '<p>Stop receiving marketing emails from Ivory Digital.</p><form method="post"><button name="List-Unsubscribe" value="One-Click">Unsubscribe</button></form>';
    end(
      200,
      '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ivory Digital | Email preferences</title><main><h1>Ivory Digital</h1>' +
        body +
        '</main></html>',
      'text/html; charset=utf-8',
    );
  }
  async function api(req, res, json) {
    if (req.method === 'GET') return json(res, 200, summary());
    if (req.method !== 'POST') return json(res, 405, { error: 'Use GET or POST.' });
    const b = await readJSON(req, 1500000);
    if (b.id !== undefined && b.id !== '') field(b.id, 110);
    let id = b.id;
    switch (b.action) {
      case 'detail':
        break;
      case 'draft':
        id = await saveDraft(b);
        break;
      case 'template': {
        const name = field(b.name, 100),
          m = draft(b);
        run('INSERT OR REPLACE INTO templates VALUES(?,?,?)', name, m.subject, m.body);
        break;
      }
      case 'schedule': {
        const c = get(field(id)),
          cfg = config(c);
        if (
          c.state !== 'draft' ||
          b.revision !== c.config ||
          b.recipients !==
            one('SELECT group_concat(id) AS ids FROM (SELECT id FROM people WHERE list=? ORDER BY rowid)', id)
              .ids
        )
          invalid('The draft changed. Review it again.', 409);
        if (b.approve !== true || b.consent !== true || (cfg.track && b.trackingConsent !== true))
          invalid('Confirm permission and review the campaign first.');
        if (!cfg.from || account.senders().find((p) => p.id === cfg.profile)?.fromEmail !== cfg.from)
          invalid('Edit this draft and choose a saved sender.');
        const due = b.due === 0 || b.due == null ? clock() : b.due;
        if (!Number.isSafeInteger(due) || due < clock() - 60000 || due > clock() + 366 * day)
          invalid('Choose a future date within one year.');
        await validDemos(cfg.demos);
        if (!detail(id).rows.some((r) => !r.blocked && r.state === 'pending'))
          invalid('There are no eligible recipients.');
        if (
          !run(
            "UPDATE sends SET state='scheduled',due=?,approved=? WHERE id=? AND state='draft' AND config=? AND (SELECT group_concat(id) FROM (SELECT id FROM people WHERE list=? ORDER BY rowid))=?",
            due,
            clock(),
            id,
            c.config,
            id,
            b.recipients,
          ).changes
        )
          invalid('Review the latest draft.', 409);
        break;
      }
      case 'pause':
        pause(field(id), 'Paused by you. Any message already in progress may finish.');
        break;
      case 'resume':
        run(
          "UPDATE sends SET state='scheduled',note='',due=max(due,?) WHERE id=? AND state='paused'",
          clock(),
          field(id),
        );
        break;
      case 'cancel':
        atomic(() => {
          if (
            run(
              "UPDATE sends SET state='cancelled',note='',due=NULL WHERE id=? AND state IN ('scheduled','paused','draft')",
              field(id),
            ).changes
          )
            run("UPDATE people SET state='cancelled' WHERE list=? AND state='pending'", id);
        });
        break;
      case 'exclude':
        atomic(() => {
          const email = clean(b.email);
          if (!excluded(email)) {
            const latest = one(
              'SELECT id FROM people WHERE email=? AND sent IS NOT NULL ORDER BY sent DESC LIMIT 1',
              email,
            );
            if (latest) record(latest.id, 'unsubscribed');
            exclude(email, 'manual');
          }
        });
        break;
      case 'done':
        run('UPDATE people SET remind=NULL WHERE id=?', field(b.person));
        break;
      case 'sync':
        await sync();
        break;
      default:
        invalid('Unknown campaign action.');
    }
    return json(res, 200, { ...summary(), current: id ? detail(field(id)) : null });
  }
  const intervals = [];
  function purge() {
    // Stop attributing old links without ever expiring an unsubscribe link.
    const cutoff = clock() - 30 * day;
    atomic(() => {
      run('UPDATE people SET pixel=NULL,visit=NULL WHERE sent<? AND visit IS NOT NULL', cutoff);
      run("DELETE FROM events WHERE at<? AND kind IN ('open','web','app')", cutoff);
    });
  }
  purge();
  if (!manual) {
    const repeat = (fn, ms) => {
      const timer = setInterval(
        () => fn().catch(() => console.error('Outreach task failed. Check the campaign status.')),
        ms,
      );
      timer.unref();
      intervals.push(timer);
    };
    repeat(tick, 5000);
    repeat(sync, 300000);
    repeat(async () => purge(), day);
  }
  return {
    api,
    tick,
    sync,
    visit: (slug, code) => signal(code, 'visit', slug),
    publicRequest,
    excluded,
    close() {
      closed = true;
      intervals.forEach(clearInterval);
      idleClose();
    },
  };
}
