(() => {
  const $ = (id) => document.getElementById(id),
    view = $('om-view'),
    panel = $('campaign-panel'),
    dialog = $('om-dialog');
  const esc = (s) =>
    String(s ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const time = (n) =>
    n
      ? new Date(+n).toLocaleString('en-GB', {
          timeZone: 'Europe/London',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
  const keys = {
    sent: 'Sent',
    open: 'Estimated open',
    web: 'Website visit',
    app: 'App visit',
    reply: 'Replied',
    bounced: 'Bounced',
    unsubscribed: 'Unsubscribed',
    manual: 'Excluded',
    pending: 'Waiting',
    excluded: 'Excluded',
    cancelled: 'Cancelled',
    scheduled: 'Scheduled',
    paused: 'Paused',
    sending: 'Sending',
    uncertain: 'Check Sent',
    draft: 'Draft',
    rejected: 'Rejected',
    complete: 'Complete',
    archive: 'Past send',
  };
  const badge = (k) => `<span class="ot ${esc(k)}">${esc(keys[k] || k)}</span>`;
  const button = (a, label, id = '', cls = '') =>
    `<button type="button" class="ob ${cls}" data-do="${a}" data-id="${esc(id)}">${esc(label)}</button>`;
  const opt = (v, t) => `<option value="${esc(v)}">${esc(t)}</option>`;
  const row = (primary, detail, action) =>
    `<div class="orow"><div><strong>${esc(primary)}</strong><small>${esc(detail)}</small></div>${action}</div>`;
  const box = (body) => '<div class="obox">' + body + '</div>';
  const kpis = (stats) =>
    '<div class="okpi">' +
    stats.map(([label, n]) => `<div><small>${esc(label)}</small><strong>${esc(n)}</strong></div>`).join('') +
    '</div>';
  const bars = (title, actions = '') =>
    `<div class="obar"><h2>${esc(title)}</h2><div class="ocontrols">${actions}</div></div>`;
  let data,
    cur,
    page = 'lists',
    loaded = false,
    editing = null,
    collection = [],
    epoch = 0;
  const api = (b) => request('/api/outreach', b);
  function message(s = '', error = false) {
    const node = dialog.open ? $('om-alert') : $('om-msg');
    node.textContent = s;
    node.hidden = !s;
    node.classList.toggle('bad', error);
    if (error) node.scrollIntoView({ block: 'nearest' });
  }
  function guard(fn) {
    return async (e) => {
      const target = e?.target?.closest?.('button');
      if (target) target.disabled = true;
      try {
        await fn(e);
      } catch (err) {
        message(err.message, true);
      } finally {
        if (target) target.disabled = false;
      }
    };
  }
  function modal(title, content) {
    $('om-dialog-body').innerHTML =
      bars(title, button('close', 'Close')) + '<p id="om-alert" role="alert" hidden></p>' + content;
    dialog.setAttribute('aria-label', title);
    dialog.showModal();
  }
  async function show(next, id = '', action = null) {
    const version = ++epoch;
    if (next === 'search') {
      switchPage('search');
      return;
    }
    const result = await api(action || (id ? { action: 'detail', id } : undefined));
    if (version !== epoch) return;
    data = result;
    cur = result.current;
    switchPage(next);
    render();
  }
  function switchPage(next) {
    page = next;
    $('o-new').hidden = page === 'editor';
    view.hidden = page === 'search';
    $('om-search').hidden = !view.hidden;
    message();
    document
      .querySelectorAll('#om-tabs button')
      .forEach((b) =>
        b.setAttribute(
          'aria-pressed',
          String(b.dataset.page === (['detail', 'editor'].includes(page) ? 'lists' : page)),
        ),
      );
  }
  function render() {
    $('om-tabs').querySelector('[data-page=reminders]').textContent =
      'Follow-ups (' + data.reminders.length + ')';
    if (page === 'detail') return detail();
    if (page === 'exclusions') {
      view.innerHTML =
        bars('Excluded addresses') +
        `<p>These addresses are blocked across Studio senders. Your CRM’s Do not contact settings also apply.</p>
        <form id="o-block" class="ocontrols"><input type="email" required placeholder="Email address" aria-label="Email to exclude"><button class="ob primary">Exclude address</button></form>` +
        box(
          data.exclusions.map((r) => row(r.email, time(r.at), badge(r.reason))).join('') ||
            '<p>No addresses excluded yet.</p>',
        );
      $('o-block').onsubmit = guard(async (e) => {
        e.preventDefault();
        const email = e.target.elements[0].value.trim();
        if (confirm('Block future Studio emails to ' + email + '?'))
          await show('exclusions', '', { action: 'exclude', email });
      });
      return;
    }
    if (page === 'reminders') {
      view.innerHTML =
        bars('Follow-ups') +
        '<p>Reminders only. A reply or an exclusion clears the reminder automatically.</p>' +
        box(
          data.reminders
            .map((r) =>
              row(
                r.business,
                time(r.remind) + ' · ' + r.name + ' · ' + r.email,
                '<div class="ocontrols">' +
                  button('view', 'Campaign', r.list) +
                  button('done', 'Mark done', r.id) +
                  '</div>',
              ),
            )
            .join('') || '<p>No follow-ups planned.</p>',
        );
      return;
    }
    const lists = data.lists;
    view.innerHTML =
      kpis([
        ['Sent', lists.reduce((n, c) => n + c.sent, 0)],
        ['Queued', lists.filter((c) => c.state === 'scheduled').reduce((n, c) => n + c.remaining, 0)],
        ['Follow-ups due', data.reminders.filter((x) => x.remind <= Date.now()).length],
        ['Excluded addresses', data.exclusions.length],
      ]) +
      bars('Email campaigns', button('settings', 'Senders') + button('sync', 'Check replies')) +
      box(
        lists
          .map(
            (c) =>
              `<button class="orow olist" data-do="view" data-id="${c.id}"><span><strong>${esc(c.name)}</strong><small>${esc(c.sender || 'Choose a sender')} · ${time(c.state === 'scheduled' ? c.due : c.created)}</small></span><span>${c.sent} of ${c.total} sent</span>${badge(c.state)}<span aria-hidden="true">›</span></button>`,
          )
          .join('') ||
          '<div class="oempty"><h3>Start with a draft</h3><p>Import a CSV or add one business. You can check every email before scheduling.</p>' +
            button('new', 'Create a draft', '', 'primary') +
            '</div>',
      ) +
      '<p class="osub">' +
      esc(
        data.syncError ||
          (data.lastSync
            ? 'Hostinger checked ' + time(data.lastSync) + ' UK'
            : 'Replies and delivery failures are checked every five minutes for connected Hostinger senders.'),
      ) +
      '</p>';
  }
  const counts = (r, k) => r.events.filter((e) => e.kind === k).length;
  const status = (r) =>
    ['unsubscribed', 'bounced', 'reply'].find((k) => counts(r, k)) || (r.blocked ? 'excluded' : r.state);
  const eligible = (r) => !r.blocked && r.state === 'pending';
  function signalLabel(r) {
    if (r.blocked || !r.sent) return '';
    if (counts(r, 'reply')) return 'Reply received';
    if (counts(r, 'app') > 1 || counts(r, 'web') > 1) return 'Repeat demo views';
    if (counts(r, 'app') && counts(r, 'web')) return 'Both demos viewed';
    if (counts(r, 'app') || counts(r, 'web')) return 'Demo viewed';
    return '';
  }
  const person = (r) => `<button class="orow operson" data-do="person" data-id="${r.id}">
    <span><strong>${esc(r.business)}</strong><small>${esc(r.email)}</small>${signalLabel(r) ? '<small class="olink">' + signalLabel(r) + '</small>' : ''}</span>${badge(status(r))}
    <span>${cur.config.track && r.sent ? (counts(r, 'open') ? 'Open signal' : 'Unknown') : '—'}</span>
    <span>${cur.config.track && r.sent ? counts(r, 'web') + ' web · ' + counts(r, 'app') + ' app' : '—'}</span>
    <span aria-hidden="true">›</span></button>`;
  function detail() {
    const c = cur,
      cfg = c.config,
      rows = c.rows,
      track = cfg.track,
      stat = (k) => rows.filter((r) => counts(r, k)).length;
    const total = (k) => rows.reduce((n, r) => n + counts(r, k), 0);
    const actions =
      {
        draft: button('edit', 'Edit draft') + button('review', 'Review and schedule', '', 'primary'),
        scheduled: button('pause', 'Pause sending'),
        paused: button('resume', 'Resume sending'),
      }[c.state] || '';
    const menu =
      (c.state !== 'archive' ? button('reuse', 'Copy message') : '') +
      (['paused', 'scheduled', 'draft'].includes(c.state)
        ? button('cancel', c.state === 'draft' ? 'Discard draft' : 'Cancel remaining')
        : '') +
      actions;
    view.innerHTML =
      button('back', 'All emails', '', 'plain') +
      bars(c.name, menu) +
      `<div class="ocontrols">${badge(c.state)}<span>${esc(cfg.from || 'Sender not set')} · ${rows.length} recipients · ${c.state === 'scheduled' ? 'Next from ' + time(c.due) : time(c.created)} UK</span></div>` +
      (c.note ? '<p class="ocaution">' + esc(c.note) + '</p>' : '') +
      (c.state === 'draft'
        ? `<p>${rows.filter(eligible).length} eligible. Exclusions are checked again at send time.</p>`
        : kpis([
            ['Sent', rows.filter((r) => r.sent).length],
            ['Replies', stat('reply')],
            ['Bounces', stat('bounced')],
            ['Unsubscribed', stat('unsubscribed')],
          ]) +
          (track
            ? kpis([
                ['Estimated opens', stat('open')],
                ['Website views', total('web')],
                ['App views', total('app')],
                [
                  'Repeat views',
                  rows.reduce(
                    (n, r) => n + Math.max(0, counts(r, 'web') - 1) + Math.max(0, counts(r, 'app') - 1),
                    0,
                  ),
                ],
              ]) +
              '<p class="osub">Open signals can come from mail software. Demo views count visible loads via this email. Forwarded links also count. Activity is kept for 30 days.</p>'
            : '<p class="osub">Open and demo tracking was off for this campaign.</p>')) +
      `<div class="obar"><input id="o-search" type="search" placeholder="Find a recipient" aria-label="Find a recipient"><select id="o-filter" aria-label="Filter activity">${opt('', 'All activity') + ['sent', 'pending', 'reply', 'bounced', 'unsubscribed', 'excluded', 'uncertain', ...(track ? ['open', 'web', 'app'] : [])].map((k) => opt(k, keys[k])).join('')}</select>${button('refresh', 'Refresh')}</div>
      <div class="obox"><div class="orow operson ocaptions"><span>Recipient</span><span>Status</span><span>Open estimate</span><span>Demo views</span></div><div id="o-rows"></div></div>`;
    function filter() {
      const key = $('o-filter').value,
        q = $('o-search').value.toLowerCase();
      $('o-rows').innerHTML =
        rows
          .filter(
            (r) =>
              (!key || status(r) === key || counts(r, key)) &&
              (r.business + ' ' + r.email).toLowerCase().includes(q),
          )
          .map(person)
          .join('') || '<p>No matches</p>';
    }
    $('o-search').oninput = filter;
    $('o-filter').onchange = filter;
    filter();
  }
  function preview(r, cfg) {
    const sub = (s) =>
      esc(
        s.replace(/\{\{(business|name)\}\}/g, (_, k) =>
          k === 'business' ? r.business : r.person || 'there',
        ),
      );
    return `<div class="opreview"><small>To ${esc(r.email)}</small><h3>${sub(cfg.subject)}</h3><p>${sub(cfg.body)}</p>
      ${cfg.demos.map((s, i) => (s ? '<p class="olink">' + (i ? 'App demo' : 'Website demo') + ' · /' + esc(s) + '/</p>' : '')).join('')}
      <small>${cfg.track ? 'This email measures estimated opens and visits to these demos. ' : ''}Unsubscribe from Ivory Digital emails</small></div>`;
  }
  function timeline(id) {
    const r = cur.rows.find((r) => r.id === id);
    modal(
      r.business,
      '<p>' +
        esc(r.email) +
        '</p>' +
        badge(status(r)) +
        (r.copy === 'unconfirmed'
          ? '<p class="ocaution">SMTP accepted the email. The Sent copy is unconfirmed.</p>'
          : '') +
        (r.events.length
          ? '<ol class="otime">' +
            r.events
              .map((e) => '<li><b>' + esc(keys[e.kind]) + '</b><small>' + time(e.at) + ' UK</small></li>')
              .join('') +
            '</ol>'
          : '<p>No events yet.</p>') +
        (cur.config.body ? preview(r, cur.config) : '') +
        (!r.blocked ? button('stop', 'Exclude address', r.id) : ''),
    );
  }
  function ukInstant(s) {
    if (!s) return 0;
    const n = Date.parse(s + 'Z');
    const possible = [n, n - 3600000].filter(
      (t) =>
        Number.isFinite(t) &&
        new Intl.DateTimeFormat('sv-SE', {
          timeZone: 'Europe/London',
          dateStyle: 'short',
          timeStyle: 'short',
        })
          .format(t)
          .replace(' ', 'T') === s,
    );
    if (possible.length !== 1 || possible[0] <= Date.now())
      throw Error('Choose a future UK time outside the clock change.');
    return possible[0];
  }
  function review() {
    const people = cur.rows.filter(eligible),
      cfg = cur.config;
    if (!people.length) throw Error('No eligible recipients remain.');
    if (!cfg.from) throw Error('Save a sender in Email settings, then edit this draft and choose it.');
    modal(
      'Review campaign',
      `<p>From <b>${esc(cfg.from)}</b> to <b>${people.length}</b> recipients, ${cfg.variable ? '1 to 2' : cfg.interval} min apart. ${cur.rows.length - people.length} excluded.</p>
      <label>Preview recipient<select id="o-pick">${people.map((r, i) => opt(i, r.business)).join('')}</select></label>
      <div id="o-sample">${preview(people[0], cfg)}</div>
      <form id="o-approve"><label>Start time in the UK<input type="datetime-local" id="o-due"></label><small>Leave empty to start once approved.</small>
      <label class="otick"><input type="checkbox" required id="o-permission">All included recipients agreed to marketing emails from Ivory Digital.</label>
      ${cfg.track ? '<label class="otick"><input type="checkbox" required id="o-permission-track">All included recipients gave separate permission for open and demo tracking.</label>' : ''}
      <button class="ob primary" id="o-submit">Approve and send to ${people.length}</button></form>`,
    );
    $('o-pick').onchange = (e) => ($('o-sample').innerHTML = preview(people[e.target.value], cfg));
    $('o-due').oninput = (e) =>
      ($('o-submit').textContent =
        'Approve and ' + (e.target.value ? 'schedule for ' : 'send to ') + people.length);
    $('o-approve').onsubmit = guard(async (e) => {
      e.preventDefault();
      const due = ukInstant($('o-due').value);
      const b = {
        action: 'schedule',
        id: cur.id,
        due,
        approve: true,
        revision: JSON.stringify(cfg),
        recipients: cur.rows.map((r) => r.id).join(','),
        consent: $('o-permission').checked,
        trackingConsent: !!$('o-permission-track')?.checked,
      };
      $('o-submit').disabled = true;
      try {
        const result = await api(b);
        dialog.close();
        cur = result.current;
        data = result;
        detail();
        message('Approved. You can pause this campaign at any time.');
      } finally {
        if ($('o-submit')) $('o-submit').disabled = false;
      }
    });
  }
  function parse(text) {
    const rows = [];
    let quoted = false,
      rec = [],
      v = '';
    const sep = text.split(/\r?\n/)[0].includes('\t') ? '\t' : ',';
    for (let i = 0; i <= text.length; i++) {
      const c = text[i] ?? '\n';
      if (c === '"') {
        if (quoted && text[i + 1] === '"') {
          v += '"';
          i++;
        } else quoted = !quoted;
      } else if (!quoted && (c === sep || c === '\n')) {
        rec.push(v.trim());
        v = '';
        if (c === '\n') {
          if (rec.some(Boolean)) rows.push(rec);
          rec = [];
        }
      } else v += c;
    }
    if (quoted) throw Error('Check the CSV for an unclosed quotation mark.');
    const headers = (rows[0] || []).map((s) => s.toLowerCase().replace(/[\s_-]/g, ''));
    let email = headers.findIndex((x) => ['email', 'publicemail', 'emailaddress'].includes(x)),
      business = 0,
      person = 2;
    if (email >= 0) {
      rows.shift();
      business = headers.findIndex((x) =>
        ['business', 'businessname', 'company', 'companyname', 'park', 'organisation', 'nursery'].includes(x),
      );
      person = headers.findIndex((x) => ['contact', 'contactname', 'firstname', 'name'].includes(x));
    } else email = rows[0]?.length === 1 ? 0 : 1;
    let invalid = 0,
      dupes = 0;
    const people = new Map();
    for (const cols of rows) {
      const addr = (cols[email] || '').trim().toLowerCase();
      if (!/^[^\s@,;<>"]+@[a-z0-9.-]+\.[a-z]+$/.test(addr)) {
        invalid++;
        continue;
      }
      if (people.has(addr)) {
        dupes++;
        continue;
      }
      people.set(addr, {
        email: addr,
        business: business < 0 || business === email ? addr : (cols[business] || addr).replace(/\s+/g, ' '),
        person: person < 0 || person === business ? '' : (cols[person] || '').replace(/\s+/g, ' '),
      });
    }
    return { rows: [...people.values()], invalid, dupes };
  }
  const csvValue = (s) => '"' + s.replaceAll('"', '""') + '"';
  const senders = () => opt('', 'Choose a sender') + data.senders.map((p) => opt(p.id, p.fromEmail)).join('');
  const templates = () => opt('', 'Use a template') + data.templates.map((t, i) => opt(i, t.name)).join('');
  async function editor(copy = false, edit = false) {
    const version = ++epoch;
    const [fresh, d] = await Promise.all([api(), request('/api/demos')]);
    if (version !== epoch) return;
    const prev = copy || edit ? cur.config : null;
    data = fresh;
    collection = d.demos.filter(d => d.publicEnabled !== false);
    editing = edit ? cur.id : '';
    const demos = opt('', 'None') + collection.map((d) => opt(d.slug, d.name)).join('');
    switchPage('editor');
    view.innerHTML =
      button('back', 'All emails', '', 'plain') +
      bars(edit ? 'Edit draft' : 'New email campaign', button('settings', 'Email settings')) +
      `
      <form id="o-form"><div class="oedit"><div>
      <section class="obox"><h3>Campaign details</h3>
      <label>Campaign name<input required id="o-name" maxlength="110" placeholder="Holiday parks 2027"></label>
      <label>Send from<select id="o-from">${senders()}</select></label>
      <div class="ogrid"><label>Minutes between emails<input id="o-gap" type="number" min="1" max="1440" required value="2"></label>
      <label>Follow up after (days)<input id="o-follow" type="number" min="0" max="365" required value="7"></label></div>
      <small>Reminders only. Enter 0 to switch them off.</small>
      <label class="otick"><input type="checkbox" id="o-variable" checked>Vary the gap between 1 and 2 minutes</label></section>
      <section class="obox"><h3>Recipients</h3><label>Import a CSV<input id="o-csv" type="file" accept=".csv,text/csv"></label>
      <small>Use Business, Email and optional Name columns. You can also paste a list below.</small>
      <label>One recipient per line<textarea id="o-people" rows="5" required placeholder="Brindle Bay, office@example.com, Alex"></textarea></label>
      <small id="o-count"></small></section>
      </div><div><section class="obox"><h3>Your email</h3>
      <div class="ocontrols"><select id="o-template" aria-label="Use a template">${templates()}</select>${button('template', 'Save template')}</div>
      <label>Subject<input id="o-subject" maxlength="200" required placeholder="Getting {{business}} ready for 2027"></label>
      <label>Message<textarea id="o-body" rows="9" maxlength="16000" required placeholder="Hi {{name}},"></textarea></label>
      <small>Use {{business}} and {{name}} to personalise the email. A missing name becomes “there”.</small>
      <div class="ogrid"><label>Website demo<select id="o-web">${demos}</select></label>
      <label>App demo<select id="o-app">${demos}</select></label></div>
      <small>Selected links and an unsubscribe option appear below the message.</small>
      <label class="otick"><input type="checkbox" id="o-track">Estimate opens and record demo visits for 30 days</label>
      <small>Requires separate permission from everyone included. Security checks may trigger opens.</small></section>
      </div></div><div class="obar"><small>No email goes out until you approve it.</small><button class="ob primary" id="o-save">Save and review draft</button></div></form>`;
    $('o-from').value = prev?.profile || data.senders[0]?.id || '';
    $('o-variable').checked = prev ? !!prev.variable : true;
    $('o-variable').onchange = () => {
      $('o-gap').disabled = $('o-variable').checked;
    };
    $('o-variable').onchange();
    if (prev) {
      $('o-name').value = edit ? cur.name : '';
      $('o-subject').value = prev.subject;
      $('o-body').value = prev.body;
      $('o-gap').value = prev.interval;
      $('o-follow').value = prev.follow;
      $('o-web').value = prev.demos[0];
      $('o-app').value = prev.demos[1];
      $('o-track').checked = edit && prev.track;
      if (edit)
        $('o-people').value = cur.rows
          .map((p) => [p.business, p.email, p.person].map(csvValue).join(','))
          .join('\n');
    }
    function count() {
      const { rows, invalid, dupes } = parse($('o-people').value);
      $('o-count').textContent =
        rows.length +
        ' unique · ' +
        dupes +
        ' duplicates · ' +
        invalid +
        ' missing or invalid. Exclusions checked on save.';
      return rows;
    }
    $('o-people').oninput = guard(count);
    count();
    $('o-csv').onchange = guard(async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 4000000) throw Error('Choose a CSV under 4 MB.');
      if ($('o-people').value && !confirm('Replace the current list with this file?')) return;
      $('o-people').value = await file.text();
      count();
    });
    $('o-template').onchange = (e) => {
      const t = data.templates[e.target.value];
      if (t) {
        $('o-subject').value = t.subject;
        $('o-body').value = t.body;
      }
    };
    $('o-form').onsubmit = guard(async (e) => {
      e.preventDefault();
      const rows = count();
      if (!rows.length) throw Error('Add at least one valid email address.');
      const b = {
        action: 'draft',
        id: editing,
        name: $('o-name').value,
        rows,
        profile: $('o-from').value,
        interval: $('o-variable').checked ? 2 : +$('o-gap').value,
        variable: $('o-variable').checked,
        follow: +$('o-follow').value,
        subject: $('o-subject').value,
        body: $('o-body').value,
        demos: [$('o-web').value, $('o-app').value],
        track: $('o-track').checked,
      };
      $('o-save').disabled = true;
      try {
        await show('detail', '', b);
        $('om').scrollIntoView();
      } finally {
        if ($('o-save')) $('o-save').disabled = false;
      }
    });
  }
  function discard() {
    return page !== 'editor' || confirm('Leave this editor? Unsaved changes will be lost.');
  }
  const actions = {
    new: () => discard() && editor(),
    back: () => discard() && show('lists'),
    view: (id) => show('detail', id),
    edit: () => editor(false, true),
    reuse: () => editor(true),
    settings: () => $('email-settings').click(),
    done: (person) => show('reminders', '', { action: 'done', person }),
    sync: () => show('lists', '', { action: 'sync' }),
    close: () => dialog.close(),
    person: timeline,
    review,
    refresh: () => show('detail', cur.id),
    stop: async (id) => {
      const email = cur.rows.find((r) => r.id === id).email;
      if (confirm('Exclude ' + email + ' from future Studio emails?')) {
        dialog.close();
        await show('detail', '', { action: 'exclude', email, id: cur.id });
      }
    },
    template: async () => {
      const name = prompt('Template name');
      if (!name) return;
      if (data.templates.some((t) => t.name === name.trim()) && !confirm('Replace the existing template?'))
        return;
      data = await api({ action: 'template', name, subject: $('o-subject').value, body: $('o-body').value });
      $('o-template').innerHTML = templates();
      message('Template saved.');
    },
  };
  $('om').addEventListener('click', (e) => {
    if (e.target.closest('button[data-do],button[data-page]')) dispatch(e);
  });
  const dispatch = guard(async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const { page: next, do: action, id } = b.dataset;
    if (next) {
      if (discard()) await show(next);
      return;
    }
    if (!action) return;
    if (['pause', 'resume', 'cancel'].includes(action)) {
      if (
        action !== 'pause' &&
        !confirm(
          action === 'resume'
            ? 'Continue sending approved emails?'
            : 'Cancel all unsent emails in this campaign?',
        )
      )
        return;
      return show('detail', '', { action, id: cur.id });
    }
    await actions[action](id);
  });
  $('o-new').onclick = guard(actions.new);
  window.addEventListener(
    'senders-updated',
    guard(async () => {
      if (page !== 'editor') {
        if (!panel.hidden && page === 'lists') await show('lists');
        return;
      }
      const old = $('o-from').value;
      data = await api();
      if (page !== 'editor') return;
      $('o-from').innerHTML = senders();
      $('o-from').value = old || data.senders[0]?.id || '';
    }),
  );
  function enter() {
    if (!panel.hidden && !loaded) {
      loaded = true;
      guard(() => show('lists'))();
    }
  }
  new MutationObserver(enter).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  enter();
  setInterval(() => {
    if (panel.hidden || document.hidden || dialog.open || $('om').contains(document.activeElement)) return;
    if (
      page === 'lists' ||
      (page === 'detail' && cur?.state === 'scheduled' && !$('o-search')?.value && !$('o-filter')?.value)
    )
      guard(() => show(page, page === 'detail' ? cur.id : ''))();
  }, 30000);
})();
