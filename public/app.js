const $ = id => document.getElementById(id);
let demos = [], selected = [], publicURL = 'https://websites.ivorydigital.uk', editedSlug = false;
let composerVersion = 0;
async function request(url, body) {
  const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (response.status === 401) { location.replace('/admin'); throw new Error('Please sign in again.'); }
  const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Unable to complete your request.'); return result;
}
const slugify = name => name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '');
function showNotice(message) { $('notice').textContent = message; $('notice').hidden = false; }
let editTarget = null;
const uploadDialog = $('upload-dialog');
function appChanged() {
  return editTarget && ($('pwa').checked !== Boolean(editTarget.pwa) || $('app-name').value.trim() !== (editTarget.appName || ''));
}
const previewPath = demo => '/admin/preview/' + encodeURIComponent(demo.slug) + '/';
$('public-enabled').onchange = $('pwa').onchange = $('app-name').oninput = refreshUploadAction;
function refreshUploadAction() {
  $('pwa-options').hidden = !$('pwa').checked;
  const nameOnly = editTarget && !selected.length;
  const live = $('public-enabled').checked;
  $('access-state').textContent = live ? 'On' : 'Paused';
  $('access-settings').classList.toggle('paused', !live);
  $('access-help').textContent = live
    ? 'Anyone with the link can view this demo. Switch off and save to pause access without deleting anything.'
    : 'Visitors will see “This demo is currently unavailable”. You can still preview and edit it here, then restore the same link.';
  $('publish').textContent = !editTarget ? (live ? 'Publish demo' : 'Save as paused')
    : live !== editTarget.publicEnabled ? (live ? 'Save and restore link' : 'Save and pause link')
    : nameOnly ? 'Save changes' : 'Update demo';
  $('clear-upload').hidden = !editTarget || !selected.length;
  $('upload-limit').hidden = Boolean(nameOnly);
  if (nameOnly) $('file-summary').textContent = 'Keeping current files';
}
function openUpload(demo = null) {
  editTarget = demo;
  selected = [];
  editedSlug = Boolean(demo);
  $('upload-form').reset();
  $('upload-form').hidden = false;
  $('edit-result').hidden = true;
  uploadDialog.setAttribute('aria-labelledby', 'upload-title');
  $('upload-title').textContent = demo ? 'Edit demo' : 'Add a website demo';
  $('company-label').textContent = demo ? 'Demo name' : 'Company name';
  $('company').value = demo?.name || '';
  $('public-enabled').checked = demo?.publicEnabled !== false;
  $('pwa').checked = Boolean(demo?.pwa);
  $('app-name').value = demo?.appName || '';
  $('slug').value = demo?.slug || '';
  $('slug').readOnly = Boolean(demo);
  $('slug-label').hidden = Boolean(demo);
  $('edit-destination').hidden = !demo;
  if (demo) {
    $('edit-link').href = demo.url;
    $('edit-link').textContent = demo.url;
  }
  updateURL();
  $('homepage').replaceChildren();
  $('homepage-label').hidden = true;
  $('file-summary').textContent = 'No files selected';
  $('upload-error').hidden = true;
  $('upload-prompt').textContent = demo ? 'Replace files (optional)' : 'Choose your demo';
  $('upload-help').textContent = demo
    ? 'Leave this blank to keep your current files. To replace the website, choose the new HTML file or the full folder with all its images and pages.'
    : 'Choose an HTML file or the complete website folder.';
  refreshUploadAction();
  uploadDialog.showModal();
  if (demo) $('company').focus({ preventScroll: true });
  uploadDialog.scrollTop = 0;
}
$('new-demo').onclick = () => openUpload();
$('footer-add').onclick = event => { event.preventDefault(); openUpload(); };
$('close-dialog').onclick = $('edit-done').onclick = () => uploadDialog.close();
uploadDialog.oncancel = event => { if ($('publish').disabled) event.preventDefault(); };
uploadDialog.onclose = () => {
  selected = [];
  editTarget = null;
  $('upload-form').reset();
};
$('choose-files').onclick = () => $('files').click();
$('choose-folder').onclick = () => $('folder').click();
$('company').oninput = () => { if (!editedSlug) $('slug').value = slugify($('company').value); updateURL(); };
$('slug').oninput = () => { editedSlug = true; updateURL(); };
function updateURL() { $('url-preview').textContent = `${publicURL}/${$('slug').value || 'your-company'}/`; }
function selectFiles(input, folder) {
  selected = [...input.files].map(file => ({ file, path: folder ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name }));
  // macOS and other tools often include hidden metadata that is not part of the website.
  selected = selected.filter(item => !item.path.split('/').some(part => part.startsWith('.')));
  const pages = selected.map(item => item.path).filter(name => !name.includes('/') && /\.html?$/i.test(name));
  const index = pages.find(name => name.toLowerCase() === 'index.html');
  $('homepage').replaceChildren(...pages.map(name => new Option(name, name)));
  if (index) $('homepage').value = index;
  $('homepage-label').hidden = pages.length < 2 || Boolean(index);
  $('upload-error').hidden = true;
  const size = selected.reduce((n, x) => n + x.file.size, 0);
  const label = selected.length === 1 ? selected[0].path : selected.length.toLocaleString('en-GB') + ' files';
  $('file-summary').textContent = label + ' · ' + (size < 1048576 ? Math.ceil(size / 1024) + ' KB' : (size / 1048576).toFixed(1) + ' MB');
  // Allow selecting the same filename again after editing it on disk.
  input.value = '';
  refreshUploadAction();
}
$('clear-upload').onclick = () => {
  selected = [];
  $('homepage').replaceChildren();
  $('homepage-label').hidden = true;
  $('upload-error').hidden = true;
  refreshUploadAction();
  $('company').focus({ preventScroll: true });
};
$('files').onchange = () => selectFiles($('files'), false);
$('folder').onchange = () => selectFiles($('folder'), true);
$('search').oninput = render;
function element(tag, className, text) { const node = document.createElement(tag); node.className = className; if (text) node.textContent = text; return node; }
const historyDialog = $('view-history');
const historyDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric' });
const historyTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const historyDayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year:'numeric', month:'2-digit', day:'2-digit' });
let historyRequest = 0;
$('history-close').onclick = () => historyDialog.close();
historyDialog.onclose = () => {
  historyRequest++;
  $('history-body').replaceChildren();
};
async function showDemoHistory(demo) {
  const version = ++historyRequest;
  const status = $('history-status'), body = $('history-body');
  $('history-title').textContent = demo.name;
  status.textContent = 'Loading history…';
  body.replaceChildren();
  if (!historyDialog.open) historyDialog.showModal();
  historyDialog.scrollTop = 0;
  try {
    const { rows, days, distinct, total } = await request('/api/demos/' + encodeURIComponent(demo.slug) + '/history');
    if (version !== historyRequest || !historyDialog.open) return;
    const count = (n, singular, plural) => n.toLocaleString('en-GB') + ' ' + (n === 1 ? singular : plural);
    status.textContent = total ? count(total, 'page view', 'page views') + ' in total' +
      (distinct ? ' · ' + count(distinct, 'distinct IP address', 'distinct IP addresses') + ' in the last 30 days' : '') : 'No views recorded yet.';
    const last = demo.stats?.lastViewed;
    const lastMs = last ? Date.parse(last) : NaN;
    const records = rows.map(r => ({ ...r, ms: Date.parse(r.at) }));
    const seen = new Map();
    for (const row of records) {
      const key = historyDayKey.format(row.ms);
      seen.set(key, (seen.get(key) || 0) + 1);
    }
    // Show only the data actually saved for earlier views. Never infer missing times or addresses.
    for (const day of days) {
      let missing = day.views - (seen.get(day.day) || 0);
      if (missing < 1) continue;
      if (Number.isFinite(lastMs) && historyDayKey.format(lastMs) === day.day &&
          !records.some(row => Math.abs(row.ms - lastMs) < 1000) && !rows.length) {
        records.push({ ms: lastMs, prior: true });
        missing--;
      }
      if (missing) records.push({ ms: Date.parse(day.day + 'T00:00:00Z'), missing });
    }
    records.sort((a,b) => b.ms - a.ms);
    const scroll = element('div', 'history-scroll');
    scroll.tabIndex = 0;
    const table = element('table', 'history-table');
    table.setAttribute('aria-label', 'Page views, newest first');
    const header = table.createTHead().insertRow();
    for (const label of ['Date', 'UK time', 'IP address']) {
      const th = element('th', '', label);
      th.scope = 'col';
      header.append(th);
    }
    const list = table.createTBody();
    const more = element('button', 'view-history-link', 'Show more views');
    more.type = 'button';
    let offset = 0;
    function nextPage() {
      for (const item of records.slice(offset, offset + 50)) {
        const row = list.insertRow();
        const dateCell = row.insertCell();
        dateCell.textContent = historyDate.format(item.ms);
        if (item.log) dateCell.append(element('small', 'history-source', 'Server log'));
        if (item.missing) dateCell.append(element('small', 'history-source', count(item.missing, 'view', 'views')));
        row.insertCell().textContent = item.missing ? 'Unavailable' : historyTime.format(item.ms);
        row.insertCell().textContent = item.ip || 'Unavailable';
      }
      offset += 50;
      more.hidden = offset >= records.length;
    }
    more.onclick = nextPage;
    nextPage();
    if (!records.length) {
      const cell = list.insertRow().insertCell();
      cell.colSpan = 3;
      cell.className = 'history-empty';
      cell.textContent = 'New visits will appear here. Signed-in previews are excluded.';
    }
    scroll.append(table);
    body.append(scroll, more);
    if (rows.some(r => r.log)) body.append(element('p','history-note','Server log entries match earlier page requests to a view recorded from the same browser and IP. These matches are approximate.'));
    if (records.some(r => r.missing || r.prior)) body.append(element('p','history-note','Some earlier views only have a date or a last visit time. Unavailable details were never recorded or have expired.'));
    if (rows.length) body.append(element('p', 'history-note', 'IP addresses are kept for 30 days. People may share an address or use several.'));
    if (days.length) {
      const daily = element('details', 'history-days');
      daily.open = false;
      daily.append(element('summary', '', 'Daily totals for the last 90 days'));
      for (const { day, views } of days) {
        const line = element('div', '');
        line.append(element('span', '', historyDate.format(new Date(day + 'T12:00:00Z'))), element('strong', '', count(views, 'view', 'views')));
        daily.append(line);
      }
      body.append(daily);
    }
  } catch (error) {
    if (version !== historyRequest || !historyDialog.open) return;
    status.textContent = 'Could not load this history. ' + error.message;
    const retry = element('button', 'button light', 'Try again');
    retry.onclick = () => showDemoHistory(demo);
    body.replaceChildren(retry);
  }
}
function render() {
  const grid = $('demos'); grid.replaceChildren(); $('count').textContent = demos.length;
  const query = $('search').value.toLowerCase();
  const filtered = demos.filter(d => `${d.name} ${d.slug}`.toLowerCase().includes(query));
  if (!filtered.length) {
    const empty = element('div', 'empty');
    empty.append(element('span', 'empty-icon', '◇'), element('h3', '', demos.length ? 'No matching demos' : 'Your next client starts here'), element('p', '', demos.length ? 'Try another company name or URL.' : 'Upload your first website demo, then share a link that feels made just for them.'));
    if (!demos.length) { const button = element('button', 'button dark', '+ Add your first demo'); button.onclick = () => openUpload(); empty.append(button); }
    grid.append(empty); return;
  }
  for (const demo of filtered) {
    const paused = demo.publicEnabled === false;
    const card = element('article', paused ? 'demo-card paused' : 'demo-card');
    const art = element('div', 'card-art');
    art.append(element('span', 'monogram', demo.name.split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase()), element('span', 'site-label', paused ? 'PAUSED' : demo.pwa ? 'PWA ENABLED' : 'WEBSITE DEMO'));
    const body = element('div', 'card-body');
    const url = element('span', 'site-url', demo.url.replace('https://', '')); url.title = demo.url;
    body.append(element('h3', '', demo.name), url, element('p', 'card-meta', `Added ${new Date(demo.created).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`));
    if (demo.updated) {
      const when = new Date(demo.updated).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      body.querySelector('.card-meta').textContent = 'Updated ' + when + ' UK time';
    }
    const stats = demo.stats || {};
    const metrics = element('div', 'demo-card-metrics');
    const metric = (label, value) => { const item = element('div', ''); item.append(element('strong', '', Number(value || 0).toLocaleString('en-GB')), element('span', '', label)); return item; };
    metrics.append(metric('Page views', stats.views), metric('Today', stats.today), metric('Last 7 days', stats.last7Days));
    const lastViewed = stats.lastViewed ? new Date(stats.lastViewed).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' UK time' : 'No recorded views yet';
    const historyButton = element('button', 'view-history-link', 'View history');
    historyButton.type = 'button';
    historyButton.setAttribute('aria-haspopup', 'dialog');
    historyButton.setAttribute('aria-label', 'View history for ' + demo.name);
    historyButton.onclick = () => showDemoHistory(demo);
    body.append(metrics, historyButton, element('p', 'demo-last-viewed', stats.lastViewed ? 'Last viewed ' + lastViewed : lastViewed));
    const actions = element('div', 'card-actions');
    const preview = element('a', 'button light', paused ? 'Private preview' : 'View demo'); preview.href = paused ? previewPath(demo) : demo.url; preview.target = '_blank'; preview.rel = 'noopener noreferrer';
    const copy = element('button', 'button dark', 'Copy link'); copy.onclick = async () => {
      try { await navigator.clipboard.writeText(demo.url); copy.textContent = 'Copied!'; setTimeout(() => copy.textContent = 'Copy link', 2000); }
      catch { showNotice(`Copy this link: ${demo.url}`); }
    };
    const email = element('button', 'button light email-demo', 'Send by email'); email.onclick = () => openEmailComposer({ demo });
    const edit = element('button', 'button light edit-demo', 'Edit');
    edit.type = 'button';
    edit.setAttribute('aria-haspopup', 'dialog');
    edit.setAttribute('aria-label', 'Edit ' + demo.name);
    edit.onclick = () => openUpload(demo);
    const remove = element('button', 'delete-demo', 'Delete demo');
    remove.onclick = async () => {
      if (!window.confirm('Permanently delete “' + demo.name + '” and its entire folder /' + demo.slug + '/ from TrueNAS? Shared links will stop working.')) return;
      remove.disabled = true;
      try {
        const response = await fetch('/api/demos/' + encodeURIComponent(demo.slug), { method: 'DELETE' });
        if (response.status === 401) { location.replace('/admin'); return; }
        if (!response.ok) throw new Error((await response.json()).error || 'Deletion failed.');
        showNotice(demo.name + ' was deleted from storage.');
        await load();
      } catch (error) { showNotice(error.message); remove.disabled = false; }
    };
    if (paused) actions.append(preview, edit);
    else actions.append(preview, copy, edit, email);
    body.append(actions, remove); card.append(art, body); grid.append(card);
  }
}
const demoSelectors = [$('demo-first'), $('demo-second')];
function selectedDemoSlugs() {
  return demoSelectors.map(select => select.value).filter(Boolean);
}
function updateEmailLinks() {
  const selected = selectedDemoSlugs();
  for (const select of demoSelectors) {
    for (const option of select.options) {
      option.disabled = Boolean(option.value && selected.includes(option.value) && option.value !== select.value);
    }
  }
  const preview = $('email-links');
  preview.replaceChildren();
  if (selected.length) preview.append('Included below your message');
  for (const slug of selected) preview.append(element('p', 'email-preview', demos.find(demo => demo.slug === slug).url));
}
for (const select of demoSelectors) select.onchange = updateEmailLinks;
let emailLeadId,emailCrmId;
async function openEmailComposer({ lead, demo, followup=false }) {
  const version = ++composerVersion;
  emailLeadId=lead?.id; emailCrmId=lead?.crmId;
  const company = lead?.name || demo.name;
  $('email-form').reset();
  $('email-error').hidden = true;
  $('email-title').textContent = lead ? `Email ${company}` : 'Share this demo by email';
  $('email-to').value = lead?.email || '';
  $('email-subject').value = `A website idea for ${company}`.slice(0, 200);
  $('email-message').value = lead
    ? `Hi ${company} team,\n\nI came across your business on Google Maps and wanted to introduce myself. I’m Mark from Ivory Digital. I design websites that make it easy for local customers to see what you offer and get in touch.\n\nWould you be interested in seeing how a site could look for ${company}? I’d be happy to put a few ideas together.\n\nBest wishes,\nMark\nIvory Digital`
    : `Hi,\n\nI’ve put together a website concept for ${company} and thought you might like to take a look.\n\nI’d love to hear what you think.\n\nIvory Digital`;
  if(lead?.area && !followup)$('email-message').value=$('email-message').value.replace('on Google Maps','on Google Maps while looking at '+lead.sector.toLowerCase()+' in '+lead.area);
  if(followup){
    $('email-subject').value='Following up on my website idea for '+company;
    $('email-message').value=`Hi ${company} team,\n\nI wanted to follow up on the website idea I sent over. Would it be helpful if I talked you through it or tailored an example to your business?\n\nBest wishes,\nMark\nIvory Digital`;
  }
  $('email-links').replaceChildren();
  for (const select of demoSelectors) { select.replaceChildren(new Option('Loading collection…', '')); select.disabled = true; }
  $('email-sender').textContent = 'Loading your saved sender…';
  $('send-email').disabled = true;
  $('email-dialog').showModal();
  try {
    const [settings, collection, saved] = await Promise.all([request('/api/settings/smtp'), request('/api/demos'), lead ? request('/api/leads/saved') : null]);
    if(lead&&!lead.crmId)lead={...lead,...saved.leads.find(item=>item.id===lead.id)};
    if (version !== composerVersion) return;
    demos = collection.demos;
    const shareable = demos.filter(d => d.publicEnabled !== false);
    for (const select of demoSelectors) {
      select.replaceChildren(new Option('No website link', ''));
      for (const item of shareable) select.add(new Option(item.name, item.slug));
      select.disabled = !shareable.length;
    }
    if (demo) $('demo-first').value = demo.slug;
    if(lead){
      const picks=[...new Set([...(lead.demoSlugs||[]),...(lead.campaignDemos||[]),...(followup?lead.mail?.[0]?.slugs||[]:[])])].filter(slug=>shareable.some(d=>d.slug===slug));
      demoSelectors.forEach((select,i)=>select.value=picks[i]||'');
    }
    updateEmailLinks();
    $('compose-profile').replaceChildren(...settings.profiles.map(s=>new Option(s.fromEmail,s.id)));
    $('email-sender').textContent = settings.profiles.length ? '' : 'Save a sender in Email settings first.';
    $('send-email').disabled = !settings.profiles.length;
  } catch (error) {
    if (version === composerVersion) { $('email-error').textContent = error.message; $('email-error').hidden = false; }
  }
}
async function load() {
  try {
    const data = await request('/api/demos'); demos = data.demos; publicURL = data.publicURL; updateURL(); render();
    const totals = data.analytics?.totals || {};
    for (const number of $('demo-view-totals').querySelectorAll('[data-stat]')) {
      number.textContent = Number(totals[number.dataset.stat] || 0).toLocaleString('en-GB');
    }
    $('demo-view-note').textContent = data.analytics?.startedAt ? 'Counting since ' + new Date(data.analytics.startedAt).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' }) + '. Updated ' + new Date().toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }) + ' UK time. Totals cover demos currently in your collection.' : 'Counters start when this update is deployed.';
    return true;
  } catch (e) { showNotice(e.message); return false; }
}
const todayDialog = $('today-dialog');
function viewedToday(collection) {
  // Use the server's UK day and the whole collection, including demos hidden by search.
  const latest = demo => Date.parse(demo.stats.lastViewed) || 0;
  return collection.filter(demo => demo.stats?.today > 0)
    .sort((a, b) => latest(b) - latest(a) || a.name.localeCompare(b.name, 'en-GB'));
}
async function refreshToday() {
  const status = $('today-status'), list = $('today-list'), refresh = $('today-refresh');
  if (refresh.disabled) return;
  refresh.disabled = true;
  list.replaceChildren();
  status.textContent = 'Checking today’s views…';
  const loaded = await load();
  refresh.disabled = false;
  if (!loaded) {
    status.textContent = 'Could not load today’s views. Select Refresh views to retry.';
    return;
  }
  const rows = viewedToday(demos);
  if (!rows.length) {
    status.textContent = 'No demo views recorded today. The count starts again at midnight UK time.';
    return;
  }
  const total = rows.reduce((sum, demo) => sum + demo.stats.today, 0);
  status.textContent = total.toLocaleString('en-GB') + (total === 1 ? ' page view' : ' page views') +
    ' · ' + rows.length + (rows.length === 1 ? ' demo' : ' demos') + ' · UK time';
  for (const demo of rows) {
    const row = element('li', 'today-row');
    const info = element('div', 'today-info');
    info.append(element('strong', '', demo.name), element('span', '', '/' + demo.slug + '/'));
    const last = Date.parse(demo.stats.lastViewed);
    const n = demo.stats.today;
    info.append(element('small', '', n.toLocaleString('en-GB') + (n === 1 ? ' view' : ' views') +
      (Number.isFinite(last) ? ' · Last at ' + historyTime.format(last) : '') +
      (demo.publicEnabled === false ? ' · Link paused' : '')));
    const history = element('button', 'view-history-link', 'View history');
    history.type = 'button';
    history.setAttribute('aria-haspopup', 'dialog');
    history.setAttribute('aria-label', 'View history for ' + demo.name + ' /' + demo.slug + '/');
    history.onclick = () => showDemoHistory(demo);
    row.append(info, history);
    list.append(row);
  }
  list.scrollTop = 0;
}
$('today-viewings').onclick = () => {
  todayDialog.showModal();
  refreshToday();
};
$('today-refresh').onclick = refreshToday;
$('today-close').onclick = () => todayDialog.close();
$('refresh-demo-views').onclick = async () => { const button = $('refresh-demo-views'); button.disabled = true; try { await load(); } finally { button.disabled = false; } };
const encodeFile = file => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error('Unable to read a selected file.')); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(file); });
$('upload-form').onsubmit = async event => {
  event.preventDefault(); $('upload-error').hidden = true;
  const button = $('publish');
  if (button.disabled) return;
  const demo = editTarget;
  const nameOnly = Boolean(demo && !selected.length);
  const pwa = $('pwa').checked, appName = $('app-name').value.trim(), changed = appChanged();
  const publicEnabled = $('public-enabled').checked;
  const controls = [button, $('public-enabled'), $('pwa'), $('app-name'), $('choose-files'), $('choose-folder'), $('clear-upload'), $('company'), $('slug'), $('homepage'), $('close-dialog')];
  try {
    const name = $('company').value.trim();
    if (!name) throw new Error('Enter a demo name.');
    if (!nameOnly && !$('homepage').value) throw new Error('Choose a top-level .html or .htm file for the homepage.');
    if (selected.length > 1000 || selected.reduce((n, f) => n + f.file.size, 0) > 50 * 1024 * 1024) throw new Error('Choose up to 1,000 files, totalling no more than 50 MB.');
    controls.forEach(control => { control.disabled = true; });
    button.textContent = nameOnly ? 'Saving…' : demo ? 'Updating demo…' : 'Uploading demo…';
    const files = [];
    for (const item of selected) files.push({ path: item.path, content: await encodeFile(item.file) });
    const endpoint = demo ? '/api/demos/' + encodeURIComponent(demo.slug) : '/api/demos';
    const response = await fetch(endpoint, {
      method: nameOnly ? 'PATCH' : demo ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(nameOnly ? { name, pwa, appName, publicEnabled, revision: demo.revision }
        : { name, pwa, appName, publicEnabled, slug: demo?.slug || $('slug').value, revision: demo?.revision, homepage: $('homepage').value, files })
    });
    if (response.status === 401) { location.replace('/admin'); return; }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.url) throw new Error(result.error || 'Could not confirm the change. Refresh the collection and check the demo.');
    if (demo) {
      const query = $('search').value.toLowerCase();
      if (query && !(name + ' ' + demo.slug).toLowerCase().includes(query)) $('search').value = '';
      await load();
      $('upload-form').hidden = true;
      $('edit-result').hidden = false;
      const accessChanged = publicEnabled !== demo.publicEnabled;
      $('edit-result-title').textContent = accessChanged ? (publicEnabled ? 'Link restored' : 'Link paused')
        : nameOnly && !changed ? 'Name saved' : 'Demo updated';
      $('edit-confirmation').textContent = !publicEnabled
        ? 'Changes saved. Visitors see an unavailable message. Your demo and view history are still here. Use Edit to restore the same link.'
        : accessChanged ? 'Your demo is available again at the same address. Your view history is unchanged.'
        : changed
        ? (pwa ? 'Installation enabled.' : 'Installation switched off. Existing installs will return to the website the next time they open online.') + ' Your link and view history are unchanged.'
        : nameOnly
        ? 'The card now reads “' + name + '”. The website, link and view history are unchanged.'
        : name + ' is live at the same link. Your view history is unchanged.';
      $('view-update').textContent = !publicEnabled ? 'Private preview' : nameOnly ? 'View demo' : 'View updated demo';
      $('view-update').href = publicEnabled ? result.url : previewPath(demo);
      uploadDialog.setAttribute('aria-labelledby', 'edit-result-title');
      $('edit-result-title').focus();
      uploadDialog.scrollTop = 0;
    } else {
      uploadDialog.close();
      showNotice(!publicEnabled ? name + ' saved with the public link paused.' : (pwa ? 'Installable demo published. ' : 'Demo published. Ready to share: ') + result.url);
      await load();
    }
  } catch (error) {
    $('upload-error').textContent = error.message;
    $('upload-error').hidden = false;
    $('upload-error').scrollIntoView({ block: 'nearest' });
  } finally {
    controls.forEach(control => { control.disabled = false; });
    refreshUploadAction();
  }
};
$('logout').onclick = async () => { try { await request('/api/auth/logout', {}); location.replace('/admin'); } catch (error) { showNotice(error.message); } };
$('close-smtp').onclick = () => $('smtp-dialog').close();
$('email-dialog').oncancel = event => { if ($('close-email').disabled) event.preventDefault(); };
$('close-email').onclick = () => $('email-dialog').close();
$('smtp-profile').onchange=()=>loadMailbox();
$('email-settings').onclick = () => { $('smtp-profile').value='primary';loadMailbox() };
async function loadMailbox(){
  if(!$('smtp-dialog').open)$('smtp-dialog').showModal(); $('smtp-profile').disabled=true; $('smtp-error').hidden = true; $('smtp-status').textContent = 'Loading settings…';
  $('save-smtp').disabled = true; $('test-smtp').disabled = true;
  try {
    const info = await request('/api/settings/smtp');
    const selected=$('smtp-profile').value;
    for(const el of $('smtp-profile').options){
      const s=info.profiles.find(p=>p.id===el.value);
      el.textContent=(el.value==='primary'?'Main':'Second')+' · '+(s?.fromEmail||'Add sender');
    }
    const empty=selected==='second'?{fromEmail:'admin@ivorydigital.uk',username:'admin@ivorydigital.uk',host:'smtp.hostinger.com',port:465,security:'tls'}:{};
    const settings = {adminEmail:info.adminEmail,...(info.profiles.find(p=>p.id===selected)||empty)};
    $('smtp-name').value = settings.fromName || 'Ivory Digital'; $('smtp-email').value = settings.fromEmail || settings.adminEmail;
    $('smtp-host').value = settings.host || ''; $('smtp-port').value = settings.port || 587; $('smtp-security').value = settings.security || 'starttls';
    $('smtp-user').value = settings.username || ''; $('smtp-password').value = ''; $('smtp-password').required = !settings.passwordSaved;
    $('smtp-password-help').textContent = settings.passwordSaved ? 'Password saved securely. Leave blank to keep it, or enter a replacement.' : 'Your password is encrypted before it is saved.';
    $('test-recipient').textContent = `The test email will go to your admin address: ${settings.adminEmail}`;
    $('smtp-status').textContent = settings.passwordSaved ? `Saved sender: ${settings.fromEmail}. Select this sender when composing an email.` : 'Save your settings before sending a test email.';
    $('save-smtp').disabled = false; $('test-smtp').disabled = !settings.passwordSaved;
  } catch (error) { $('smtp-error').textContent = error.message; $('smtp-error').hidden = false; } finally { $('smtp-profile').disabled=false; }
};
$('smtp-dialog').addEventListener('close',()=>{$('smtp-password').value='';window.dispatchEvent(new Event('senders-updated'));});
for (const input of $('smtp-form').querySelectorAll('input,select')) input.addEventListener('input', () => { $('test-smtp').disabled = true; $('smtp-status').textContent = 'Save your changes before sending a test email.'; });
$('smtp-security').onchange = () => { $('smtp-port').value = $('smtp-security').value === 'tls' ? 465 : 587; };
$('smtp-form').onsubmit = async event => {
  event.preventDefault(); $('smtp-error').hidden = true; $('smtp-profile').disabled=true; $('save-smtp').disabled = true;
  try {
    const saved = await request('/api/settings/smtp', { profile:$('smtp-profile').value,host: $('smtp-host').value.trim(), port: Number($('smtp-port').value), security: $('smtp-security').value, fromName: $('smtp-name').value, fromEmail: $('smtp-email').value.trim(), username: $('smtp-user').value.trim(), password: $('smtp-password').value });
    $('smtp-profile').selectedOptions[0].textContent=($('smtp-profile').value==='primary'?'Main':'Second')+' · '+saved.fromEmail;
    $('smtp-password').value = ''; $('smtp-password').required = false;
    $('smtp-password-help').textContent = 'Password saved securely. Leave blank to keep it, or enter a replacement.';
    $('smtp-status').textContent = `Email settings saved. Sending from: ${saved.fromEmail}`; $('test-smtp').disabled = false;
  } catch (error) { $('smtp-error').textContent = error.message; $('smtp-error').hidden = false; }
  finally { $('smtp-profile').disabled=false; $('save-smtp').disabled = false; }
};
$('test-smtp').onclick = async () => {
  $('smtp-error').hidden = true; $('test-smtp').disabled = true; $('save-smtp').disabled = true; $('smtp-status').textContent = 'Sending your test email…';
  try { const result = await request('/api/email/test', {profile:$('smtp-profile').value}); $('smtp-status').textContent = result.message; }
  catch (error) { $('smtp-status').textContent = ''; $('smtp-error').textContent = error.message; $('smtp-error').hidden = false; }
  finally { $('test-smtp').disabled = false; $('save-smtp').disabled = false; }
};
$('email-form').onsubmit = async event => {
  event.preventDefault(); if ($('send-email').disabled) return; $('close-email').disabled = true; $('send-email').disabled = true; $('send-email').textContent = 'Sending…'; $('email-error').hidden = true;
  try {
    const result = await request('/api/email/send', { profile:$('compose-profile').value,leadId:emailLeadId, crmId:emailCrmId, slugs: selectedDemoSlugs(), to: $('email-to').value.trim(), subject: $('email-subject').value, message: $('email-message').value });
    $('email-dialog').close(); $('email-form').reset(); showNotice(result.message); window.dispatchEvent(new Event("lead-updated"));
  } catch (error) { $('email-error').textContent = error.message; $('email-error').hidden = false; }
  finally { $('close-email').disabled = false; $('send-email').disabled = false; $('send-email').textContent = 'Send email'; }
};
load();

let designLead, designId, designBusy = false;
async function refreshDesignJobs() {
  const { jobs } = await request('/api/designs');
  $('design-jobs').replaceChildren(...jobs.map(job => {
    const item = element('li', '', job.company + ' — ' + job.status);
    if (job.slug) {
      const link = element('a', '', 'View demo');
      link.href = '/' + encodeURIComponent(job.slug) + '/';
      link.target = '_blank'; link.rel = 'noopener';
      item.append(' · ', link);
    }
    return item;
  }));
  if (!jobs.length) $('design-jobs').append(element('li', '', 'No requests yet.'));
}
function updateDesignBriefCount() {
  $('design-brief-count').textContent = $('design-brief').value.length.toLocaleString('en-GB') + ' / 50,000 characters';
}
$('design-brief').addEventListener('input', updateDesignBriefCount);
async function openDesignBrief(lead = {}) {
  designLead = lead;
  const version = designId = crypto.randomUUID();
  $('design-form').reset();
  updateDesignBriefCount();
  $('design-history').open = false;
  $('design-company').value = lead.name || '';
  $('design-source').replaceChildren(new Option('Design a new concept', ''));
  $('design-feedback').textContent = '';
  $('design-submit').disabled = true;
  $('design-dialog').showModal();
  try {
    const collection = await request('/api/demos');
    if (version !== designId) return;
    for (const demo of collection.demos) $('design-source').add(new Option('Customise a copy of ' + demo.name, demo.slug));
    if(lead.campaignDemos?.length && collection.demos.some(d=>d.slug===lead.campaignDemos[0]))$('design-source').value=lead.campaignDemos[0];
    $('design-submit').disabled = false;
  } catch (e) { $('design-feedback').textContent = e.message; }
}
$('design-new').onclick = () => openDesignBrief();
$('design-close').onclick = () => { if (!designBusy) $('design-dialog').close(); };
$('design-dialog').oncancel = e => { if (designBusy) e.preventDefault(); };
$('design-refresh').onclick = () => refreshDesignJobs().catch(e => { $('design-feedback').textContent = e.message; });
$('design-history').ontoggle = () => { if ($('design-history').open) $('design-refresh').click(); };
$('design-form').onsubmit = async event => {
  event.preventDefault();
  if ($('design-submit').disabled) return;
  designBusy = true;
  $('design-submit').disabled = true;
  try {
    await request('/api/designs', { id: designId, leadId:designLead.id, company: $('design-company').value.trim(),
      source: $('design-source').value, brief: $('design-brief').value.trim(),
      area: designLead.area || '', sector: designLead.sector || '', website: designLead.website || '' });
    $('design-feedback').textContent = 'Request saved. Check Recent design requests for progress and the finished website link.';
    $('design-history').open = true;
    $('design-refresh').click();
  } catch (e) { $('design-feedback').textContent = e.message; $('design-submit').disabled = false; }
  finally { designBusy = false; }
};

