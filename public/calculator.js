import { calculateQuote } from '/calculator/math.mjs';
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
  $('preview-note').hidden = !preview;
  $('pages').value = Math.max(5, settings.includedPages);
  $('hosting-option').hidden = settings.monthlyHosting === null;
  $('hosting-rate').textContent = settings.monthlyHosting === null ? '' : `(${money(settings.monthlyHosting)} / website)`;
  $('discount-guide').textContent = `2 websites: ${settings.twoDiscount}% off · 3 or more: ${settings.threePlusDiscount}% off the build price.`;
  $('price-note').textContent = settings.priceNote;
  $('enquire').hidden = !settings.contactEmail;
  function render() {
    const quote = calculateQuote(settings, Number($('pages').value), Number($('websites').value), $('hosting').checked);
    $('pages-value').value = quote.pages;
    $('websites-value').value = quote.websites;
    $('base-label').textContent = `${quote.websites} × base build (${settings.includedPages} ${settings.includedPages === 1 ? 'page' : 'pages'} each)`;
    $('base-amount').textContent = money(settings.basePrice * quote.websites);
    $('pages-label').textContent = `${quote.extraPages * quote.websites} extra pages × ${money(settings.extraPagePrice)}`;
    $('pages-amount').textContent = money(quote.extraPages * quote.websites * settings.extraPagePrice);
    $('saving-label').textContent = `Multi-website discount (${quote.discountPercent}%)`;
    $('saving-amount').textContent = quote.saving ? '−' + money(quote.saving) : money(0);
    $('total').textContent = money(quote.total);
    $('monthly-row').hidden = !$('hosting').checked || settings.monthlyHosting === null;
    $('monthly').textContent = money(quote.monthly) + ' / month';
    const summary = `Hello Ivory Digital,\n\nI'd like to discuss ${quote.websites} website(s), with ${quote.pages} pages per website.\nBuild subtotal: ${money(quote.subtotal)}\nDiscount: ${quote.discountPercent}% (${money(quote.saving)})\nBuild total: ${money(quote.total)}\n${$('hosting').checked ? 'Monthly hosting: ' + money(quote.monthly) + '\n' : ''}\n${settings.priceNote}`;
    $('enquire').href = 'mailto:' + settings.contactEmail + '?subject=' + encodeURIComponent('My website estimate') + '&body=' + encodeURIComponent(summary);
  }
  for (const id of ['pages', 'websites', 'hosting']) $(id).addEventListener('input', () => { render(); track('use'); });
  $('enquire').addEventListener('click', () => track('enquire'));
  $('calculator-form').addEventListener('submit', event => event.preventDefault());
  render();
  track('open');
}
