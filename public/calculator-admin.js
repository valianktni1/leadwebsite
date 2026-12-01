(() => {
  const $ = id => document.getElementById(id);
  const moneyFields = ['basePrice', 'extraPagePrice', 'monthlyHosting', 'monthlySeo', 'seoExtraPagePrice'];
  const numberFields = ['includedPages', 'twoDiscount', 'threePlusDiscount', 'seoIncludedPages'];
  let loaded = false, dirty = false, loading;
  function message(text, failure = false) { $('calculator-message').textContent = text; $('calculator-message').className = failure ? 'error' : 'help'; }
  async function api(url, body) {
    const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (response.status === 401) { location.replace('/admin'); throw new Error('Please sign in again.'); }
    const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Unable to load calculator.'); return data;
  }
  function preview() { $('calculator-preview-frame').src = '/website-calculator/'; }
  function load() {
    if (!loading) loading = loadSettings().finally(() => { loading = null; });
    return loading;
  }
  async function loadSettings() {
    const [settings, collection] = await Promise.all([api('/api/calculator/settings'), api('/api/demos')]);
    for (const name of moneyFields) $(name).value = settings[name] === null ? '' : (settings[name] / 100).toFixed(2);
    for (const name of numberFields) $(name).value = settings[name];
    $('calculator-enabled').checked = settings.enabled;
    $('calculator-email').value = settings.contactEmail;
    $('calculator-price-note').value = settings.priceNote;
    const list = $('calculator-demo-list'); list.replaceChildren();
    for (const demo of collection.demos) {
      const label = document.createElement('label'); label.className = 'calculator-check';
      const input = document.createElement('input'); input.type = 'checkbox'; input.value = demo.slug; input.checked = settings.embedDemos.includes(demo.slug);
      label.append(input, document.createTextNode(demo.name)); list.append(label);
    }
    if (!collection.demos.length) list.textContent = 'Your demos will appear here when added.';
    $('calculator-public-link').href = '/website-calculator/';
    $('calculator-embed-code').value = `<script src="${location.origin}/calculator/embed.js" data-source="direct"></script>`;
    $('calculator-settings-form').querySelector('fieldset').disabled = false;
    $('calculator-save').disabled = false;
    loaded = true; dirty = false; preview(); await stats();
  }
  async function stats() {
    const query = new URLSearchParams({ from: $('calculator-from').value, to: $('calculator-to').value });
    const data = await api('/api/calculator/stats?' + query);
    for (const name of ['open', 'use', 'enquire']) $('calculator-stat-' + name).textContent = data.totals[name].toLocaleString('en-GB');
    const rows = $('calculator-source-rows'); rows.replaceChildren();
    for (const row of data.sources) {
      const tr = document.createElement('tr');
      for (const value of [row.source === 'direct' ? 'Direct / shared link' : row.source, row.open, row.use, row.enquire]) { const td = document.createElement('td'); td.textContent = value; tr.append(td); }
      rows.append(tr);
    }
    if (!data.sources.length) { const tr = document.createElement('tr'), td = document.createElement('td'); td.colSpan = 4; td.textContent = 'No visitor activity for this date range yet.'; tr.append(td); rows.append(tr); }
  }
  function dates(days) { $('calculator-to').value = new Date().toISOString().slice(0, 10); $('calculator-from').value = new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10); }
  dates(30);
  $('tab-calculator').addEventListener('click', () => { if (!loaded) load().catch(error => message(error.message, true)); else stats().catch(error => message(error.message, true)); });
  // Keyboard tab navigation also selects panels through the existing studio tab controller.
  new MutationObserver(() => { if (!$('calculator-panel').hidden && !loaded) load().catch(error => message(error.message, true)); }).observe($('calculator-panel'), { attributes: true, attributeFilter: ['hidden'] });
  $('calculator-settings-form').addEventListener('input', () => { dirty = true; message('Unsaved changes. Save to update the preview and any enabled embeds.'); });
  $('calculator-settings-form').onsubmit = async event => {
    event.preventDefault(); $('calculator-save').disabled = true;
    try {
      const body = { enabled: $('calculator-enabled').checked, contactEmail: $('calculator-email').value.trim(), priceNote: $('calculator-price-note').value.trim(),
        embedDemos: [...$('calculator-demo-list').querySelectorAll('input:checked')].map(input => input.value) };
      for (const name of moneyFields) body[name] = $(name).value === '' && name === 'monthlyHosting' ? null : Math.round(Number($(name).value) * 100);
      for (const name of numberFields) body[name] = Number($(name).value);
      await api('/api/calculator/settings', body); dirty = false; preview();
      message(body.enabled ? 'Prices saved. The public calculator and selected demos now use these prices.' : 'Draft saved. Public pricing is off; only your private preview is available.');
    } catch (error) { message(error.message, true); }
    finally { $('calculator-save').disabled = false; }
  };
  for (const [id, days] of [['calculator-week', 7], ['calculator-month', 30]]) $(id).onclick = () => { dates(days); stats().catch(error => message(error.message, true)); };
  $('calculator-filter').onsubmit = event => { event.preventDefault(); stats().catch(error => message(error.message, true)); };
  $('calculator-select-all').onclick = () => { for (const input of $('calculator-demo-list').querySelectorAll('input')) input.checked = true; dirty = true; message('All demos selected. Save to apply.'); };
  $('calculator-select-none').onclick = () => { for (const input of $('calculator-demo-list').querySelectorAll('input')) input.checked = false; dirty = true; message('Demo embeds cleared. Save to apply.'); };
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
})();
