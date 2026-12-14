import assert from 'node:assert/strict';
import * as F from '../src/engine/step5.js';
import { num, isNumeric } from '../src/engine/util.js';

const period = '2026-12';
function load(patch = {}, source = '2026-11', extra = [], headers = F.TPL_HEADERS) {
  const base = { 'PC No.': 'PC1', 'Layer Date': '2026-11-10', 'Product Code': 'A', Qty: 150,
    'RM Amount': 1500000, 'Total Amount': 1500000, ...patch };
  const grid = [[F.TPL_MARKER], [,,period,,source], [], headers, headers.map(h => base[h]), ...extra];
  const o = F.importOpeningFG({ FG: grid }, 'test.xlsx', period);
  F.validateOpeningFG(o, period);
  return o;
}
const run = opening => F.runFIFO({ period, opening, caRows: [], salesRows: [
  { invDate: 46365, product: 'A', qty: 100, invNo: 'X', tranType: 'NORMAL SALE', amtUSD: 100, amtVND: 2500000 }
], pmRows: [], fx: 25000, overrides: {}, dupDecisions: {}, step4: { current: 'CURRENT', overall: 'PASS', finalCost: 0, qty: 0 } });
for (const [raw, value] of [['1,5',1.5],['40,62',40.62],['0,125',0.125],['1.500,00',1500],['1,500.00',1500],['(1.500,25)',-1500.25],['1e3',1000]]) {
  assert.equal(num(raw), value);
  assert.equal(isNumeric(raw), true);
}
for (const Qty of [150, '150,00', '150.00']) {
  const result = run(load({ Qty }));
  assert.equal(result.totals.cogsA, 1000000);
  assert.equal(result.closing[0].qty, 50);
  assert.equal(result.closing[0].tot, 500000);
}
for (const Qty of ['1,234', '1.234', '1,2,3', '1.22,33', 'abc', true, '1e999']) {
  assert.throws(() => load({ Qty }), /FG · dòng 5 · Qty/);
}
for (const v of [150000, -1800000, 0, -1500000, -150000]) {
  const o = load({ 'Provision VND (memo)': v });
  if (v > 0 || v < -1500000) {
    assert.equal(o.status, 'BLOCKED');
    o.status = 'VALIDATED';
    assert.throws(() => run(o), /Provision VND/);
  } else assert.equal(o.status, 'VALIDATED');
}
for (const headers of [F.TPL_HEADERS, F.TPL_HEADERS_V1]) {
  const orphan = headers.map(h => h === 'Total Amount' ? 500000 : '');
  const o = load({}, undefined, [[], orphan], headers);
  assert.equal(o.rows.length, 2);
  assert.equal(o.stats.amt, 2000000);
  assert.equal(o.status, 'BLOCKED');
}
for (const src of ['2027-01', '2026-12', '2026-13', 'bad']) {
  const o = load({}, src);
  assert.equal(o.status, 'BLOCKED');
  o.status = 'VALIDATED';
  assert.throws(() => run(o), /Source Period/);
}
assert.equal(load({}, '2025-12').status, 'VALIDATED');
assert.equal(load({}, '').rows[0].srcPeriod, '2026-11');
const legacy = [['PC No.', 'Date', 'Product Code', 'Qty', 'Total Cost', '622', '627', 'Cost Month'], [,,,,500000]];
const o = F.importOpeningFG({'Month Detail':legacy}, 'legacy.xlsx', period);
F.validateOpeningFG(o, period);
assert.equal(o.status, 'BLOCKED');
console.log('Opening FG regression F01–F05 passed');
