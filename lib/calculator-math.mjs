// Store money as whole pence; round the discount once on the combined build cost.
export function calculateQuote(settings, pages, websites, hosting = false, seo = false) {
  if (!Number.isInteger(pages) || pages < 1 || pages > 50 || !Number.isInteger(websites) || websites < 1 || websites > 10) throw new Error('Choose 1–50 pages and 1–10 websites.');
  const extraPages = Math.max(0, pages - settings.includedPages);
  const perWebsite = settings.basePrice + extraPages * settings.extraPagePrice;
  const subtotal = perWebsite * websites;
  const discountPercent = websites >= 3 ? settings.threePlusDiscount : websites === 2 ? settings.twoDiscount : 0;
  const saving = Math.round(subtotal * discountPercent / 100);
  const seoExtraPages = Math.max(0, pages - (settings.seoIncludedPages ?? 3));
  const seoPerWebsite = (settings.monthlySeo ?? 5500) + seoExtraPages * (settings.seoExtraPagePrice ?? 675);
  const seoMonthly = seo ? seoPerWebsite * websites : 0;
  const hostingMonthly = hosting && settings.monthlyHosting !== null ? settings.monthlyHosting * websites : 0;
  return { pages, websites, extraPages, perWebsite, subtotal, discountPercent, saving, total: subtotal - saving,
    seoExtraPages, seoPerWebsite, seoMonthly, hostingMonthly, monthly: hostingMonthly + seoMonthly };
}
