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
