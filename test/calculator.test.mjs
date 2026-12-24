import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateQuote } from '../lib/calculator-math.mjs';

const settings = { basePrice: 50000, includedPages: 1, extraPagePrice: 7500, monthlyHosting: 2500, twoDiscount: 10, threePlusDiscount: 15 };
test('calculator shows standard, 10% and 15% build prices with hosting kept separate', () => {
  assert.equal(calculateQuote(settings, 5, 1).total, 80000);
  const two = calculateQuote(settings, 5, 2, true);
  assert.equal(two.subtotal, 160000); assert.equal(two.saving, 16000); assert.equal(two.total, 144000); assert.equal(two.monthly, 5000);
  assert.equal(calculateQuote(settings, 5, 3).total, 204000);
  assert.equal(calculateQuote(settings, 5, 4).discountPercent, 15);
  assert.equal(calculateQuote({ ...settings, includedPages: 5 }, 2, 1).extraPages, 0);
  assert.equal(calculateQuote({ ...settings, basePrice: 10001 }, 1, 3).total, 25503);
  for (const [pages, sites] of [[0,1],[51,1],[1,0],[1,11],[1.5,2]]) assert.throws(() => calculateQuote(settings, pages, sites));
});

test('monthly SEO includes four pages, scales with extra pages and websites, and stays outside build discounts', () => {
  const rates = { ...settings, monthlySeo: 3500, seoIncludedPages: 4, seoExtraPagePrice: 875 };
  assert.equal(calculateQuote(rates, 4, 1, false, true).monthly, 3500);
  assert.equal(calculateQuote(rates, 2, 1, false, true).monthly, 3500);
  const ten = calculateQuote(rates, 10, 1, false, true);
  assert.equal(ten.seoMonthly, 8750);
  assert.equal(ten.total, calculateQuote(rates, 10, 1).total);
  const two = calculateQuote(rates, 10, 2, true, true);
  assert.equal(two.seoMonthly, 17500); assert.equal(two.hostingMonthly, 5000); assert.equal(two.monthly, 22500);
  assert.equal(calculateQuote({ ...rates, seoExtraPagePrice: 500 }, 10, 1, false, true).monthly, 6500);
  assert.equal(calculateQuote(rates, 10, 1, false, false).monthly, 0);
});

test('Ivory web pricing includes three pages and optional SEO starts at £55', () => {
  const rates = { basePrice: 19900, includedPages: 3, extraPagePrice: 7500, monthlyHosting: 1000, twoDiscount: 10, threePlusDiscount: 15 };
  for (let p = 1; p <= 50; p++) for (let w = 1; w <= 10; w++) {
    for (const hosting of [false, true]) for (const seo of [false, true]) {
      const q = calculateQuote(rates, p, w, hosting, seo);
      const extras = Math.max(0, p - 3);
      const subtotal = w * (19900 + 7500 * extras);
      assert.equal(q.total, subtotal - Math.round(subtotal * (w === 1 ? 0 : w === 2 ? 10 : 15) / 100));
      assert.equal(q.monthly, w * ((hosting ? 1000 : 0) + (seo ? 5500 + extras * 675 : 0)));
    }
  }
});
