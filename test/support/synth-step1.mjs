// v1.17.0 (audit TST-01): STEP 1 on SYNTHETIC ERP reports with a few abnormal unit costs, so the STEP 1 browser tests
// (card C MI-M unit cost, card D PC lot unit cost, the unit-cost threshold) run in CI without company files.
// MI-M-T: one line at 2× its price (flagged at the default 30 %, not at 250 %) and one at 5× (flagged at both);
// PC-P-T: one lot at 3× its cost (card D).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeSynthErp } from './synth-files.mjs';

export function writeAbnormalErp(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svl-synth-step1-'))) {
  return writeSynthErp(path.join(dir, 'erp'), { rework: false, negative: false, patch: (r) => {
    const col = (name) => r.header.indexOf(name);
    if (r.name === 'MI-M-T') {
      // lines of the dearest material (≥ 1,000,000 VND, the analysis threshold): the first at 2×, the second at 5× its price
      const a = col('Total Cost'), m = col('Material Code'); let seen = 0;
      return { ...r, rows: r.rows.map((x) => { if (x[m] !== '50000004') return x; seen++; return seen === 1 ? Object.assign([...x], { [a]: Math.round(x[a] * 2 * 100) / 100 }) : seen === 2 ? Object.assign([...x], { [a]: Math.round(x[a] * 5 * 100) / 100 }) : x; }) };
    }
    if (r.name === 'PC-P-T' && col('Total Cost') >= 0) {
      const c = col('Total Cost');
      return { ...r, rows: r.rows.map((x, i) => (i === 0 ? Object.assign([...x], { [c]: Math.round(x[c] * 3 * 100) / 100 }) : x)) };
    }
    return r;
  } });
}

/** Open (or create) the period and import the reports on STEP 1; returns when the unit-cost analysis is on screen. */
export async function synthStep1(page, { root, files, period = '2026-08' }) {
  const sleep = (ms) => page.waitForTimeout(ms);
  await page.goto(root + '#');
  if (await page.waitForSelector('#f-new', { timeout: 6000 }).then(() => true, () => false)) {
    await page.fill('#f-new input[name=p]', period); await page.click('#f-new button');
    await page.waitForSelector('.kpis', { timeout: 30000 }).catch(() => {});
  }
  await page.goto(root + '#step1');
  await page.waitForSelector('#f-files', { state: 'attached', timeout: 30000 });
  await page.setInputFiles('#f-files', files);
  await page.waitForSelector('#mc-dev', { timeout: 240000 });
  await sleep(1000);
}
