const { calculateQuote } = await import('/calculator/math.mjs' + new URL(import.meta.url).search);
const $ = id => document.getElementById(id);
const { settings, preview, token } = JSON.parse($('calculator-data').textContent);
const money = pence => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: pence % 100 ? 2 : 0 }).format(pence / 100);
const sent = new Set();
async function track(event) {
  if (preview || sent.has(event)) return;
  sent.add(event);
  try {
    const response = await fetch('/calculator/event', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, event }), keepalive: true });
    if (!response.ok) sent.delete(event);
  } catch { sent.delete(event); }
}
if (!settings) $('unavailable').hidden = false;
else {
  $('calculator-form').hidden = false;
  $('mobile-price-bar').hidden = false;
  $('preview-note').hidden = !preview;
  $('pages').value = settings.includedPages;
  $('hosting-option').hidden = settings.monthlyHosting === null;
  $('hosting-rate').textContent = settings.monthlyHosting === null ? '' : `(${money(settings.monthlyHosting)} / website)`;
  $('discount-guide').textContent = `2 websites: ${settings.twoDiscount}% off · 3 or more: ${settings.threePlusDiscount}% off the build price.`;
  $('price-note').textContent = settings.priceNote;
  $('enquire').hidden = !settings.contactEmail;
  function render() {
    const quote = calculateQuote(settings, Number($('pages').value), Number($('websites').value), $('hosting').checked, $('seo').checked);
    $('seo-rate').textContent = `${money(settings.monthlySeo)}/month includes ${settings.seoIncludedPages} pages · +${money(settings.seoExtraPagePrice)} per extra page/month, per website.`;
    $('selling-note').hidden = !$('selling').checked;
    $('app-note').hidden = !$('custom-app').checked;
    $('selling').setAttribute('aria-expanded', String($('selling').checked));
    $('custom-app').setAttribute('aria-expanded', String($('custom-app').checked));
    $('selling-row').hidden = !$('selling').checked;
    $('app-row').hidden = !$('custom-app').checked;
    const buildLabel = $('selling').checked || $('custom-app').checked ? 'Build total before quoted extras' : 'Build total';
    $('build-total-label').textContent = buildLabel;
    $('pages-value').value = quote.pages;
    $('websites-value').value = quote.websites;
    $('base-label').textContent = `${quote.websites} × base build (${settings.includedPages} ${settings.includedPages === 1 ? 'page' : 'pages'} each)`;
    $('base-amount').textContent = money(settings.basePrice * quote.websites);
    $('pages-label').textContent = `${quote.extraPages * quote.websites} extra pages × ${money(settings.extraPagePrice)}`;
    $('pages-amount').textContent = money(quote.extraPages * quote.websites * settings.extraPagePrice);
    $('saving-label').textContent = `Multi-website discount (${quote.discountPercent}%)`;
    $('saving-amount').textContent = quote.saving ? '−' + money(quote.saving) : money(0);
    $('total').textContent = money(quote.total);
    const hasHosting = $('hosting').checked && settings.monthlyHosting !== null;
    $('monthly-empty').hidden = hasHosting || $('seo').checked;
    $('monthly-row').hidden = !hasHosting && !$('seo').checked;
    $('hosting-row').hidden = !hasHosting;
    $('hosting-monthly').textContent = money(quote.hostingMonthly);
    $('seo-row').hidden = !$('seo').checked;
    $('seo-monthly').textContent = money(quote.seoMonthly);
    $('seo-breakdown').textContent = `${quote.websites} × (${money(settings.monthlySeo)} + ${quote.seoExtraPages} extra pages × ${money(settings.seoExtraPagePrice)})`;
    $('monthly').textContent = money(quote.monthly) + ' / month';
    $('glance-build').textContent = money(quote.total);
    $('glance-build-label').textContent = $('selling').checked || $('custom-app').checked ? 'Build before quoted extras' : 'One-off build';
    $('glance-monthly').textContent = hasHosting || $('seo').checked ? money(quote.monthly) + '/mo' : 'Not selected';
    $('glance-note').hidden = !$('selling').checked && !$('custom-app').checked;
    const extras = [hasHosting ? `Monthly hosting: ${money(quote.hostingMonthly)}` : '', $('seo').checked ? `Monthly SEO & AI-ready search: ${money(quote.seoMonthly)}` : '', hasHosting || $('seo').checked ? `Monthly total: ${money(quote.monthly)}` : '', $('selling').checked ? 'Online selling setup: additional charge to be confirmed before work starts.' : '', $('custom-app').checked ? 'Custom / booking app: price to be confirmed following consultation.' : ''].filter(Boolean).join('\n');
    const summary = `Hello Ivory Digital,\n\nI'd like to discuss ${quote.websites} website(s), with ${quote.pages} pages per website.\nBuild subtotal: ${money(quote.subtotal)}\nDiscount: ${quote.discountPercent}% (${money(quote.saving)})\n${buildLabel}: ${money(quote.total)}\n${extras}\n\n${settings.priceNote}`;
    $('enquire').href = 'mailto:' + settings.contactEmail + '?subject=' + encodeURIComponent('My website estimate') + '&body=' + encodeURIComponent(summary);
  }
  for (const id of ['pages', 'websites', 'hosting', 'seo', 'selling', 'custom-app']) $(id).addEventListener('input', () => { render(); track('use'); });
  $('enquire').addEventListener('click', () => track('enquire'));
  $('calculator-form').addEventListener('submit', event => event.preventDefault());
  render();
  track('open');
}
