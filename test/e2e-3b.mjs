// v1.16.0 (audit TST-04): STEP 3B in the browser on SYNTHETIC data (runs in CI):
// a material with PC-M Total Cost = 0 stops BUILD → "Xác nhận hàng FOC" (stored in the ERP MAP) → BUILD passes;
// the same material moved to system S (no PC lot) is warned before BUILD (ACC-09), BLOCKS after BUILD, is put on HOLD
// and STEP 3B closes with no adjustment; checkpoints 10 / 18 / 23 and the held negative WIP tab (ACC-07) are checked.
// Usage: node test/e2e-3b.mjs [base url, default http://127.0.0.1:8765/] [chromium path]
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeSynthErp, writeSynthInputs } from './support/synth-files.mjs';

const [, , base0 = 'http://127.0.0.1:8765/', exe = process.env.CHROMIUM_PATH || ''] = process.argv;
const root = base0 + (base0.includes('?') ? '&' : '?') + 'sandbox=1';
const FOC = '50000004';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svl-e2e-3b-'));
const erp = writeSynthErp(path.join(dir, 'erp'), { rework: false, negative: true, patch: (r) => {
  if (r.name !== 'PC-M-T') return r;
  const cm = r.header.indexOf('Material Code'), ct = r.header.indexOf('Total Cost');
  return { ...r, rows: r.rows.map((x) => (x[cm] === FOC ? Object.assign([...x], { [ct]: 0 }) : x)) };
} });
const inp = await writeSynthInputs(path.join(dir, 'inputs'));

const browser = await chromium.launch(exe ? { executablePath: exe } : (fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {}));
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Kiểm thử e2e STEP 3B – hàng FOC' : undefined));
let n = 0, fail = 0;
const ok = (label, cond, extra = '') => { n++; if (!cond) fail++; console.log(`${cond ? '✓' : '✗'} ${label}${extra && !cond ? ' — ' + extra : ''}`); };
const sleep = (ms) => page.waitForTimeout(ms);
const go = async (h) => { await page.goto(root + h); await sleep(600); };
const clearToasts = () => page.evaluate(() => document.querySelectorAll('#toasts .toast').forEach((e) => e.remove()));
const toasts = async () => ((await page.textContent('#toasts').catch(() => '')) || '').replace(/\s+/g, ' ');
const cp = (no) => page.evaluate((no) => { const tr = [...document.querySelectorAll('table.cp tr')].find((t) => t.querySelector('.cp-no')?.textContent.trim() === no); return tr ? tr.querySelector('.pill')?.textContent.trim() : null; }, no);
const result3b = async () => ((await page.textContent('.result').catch(() => '')) || '').replace(/\s+/g, ' ');

// STEP 1 → STEP 3 on synthetic data with negative WIP
await page.goto(root); await page.waitForSelector('#f-new');
await page.fill('#f-new input[name=p]', '2026-08'); await page.click('#f-new button'); await page.waitForSelector('.kpis');
await go('#step1'); await page.setInputFiles('#f-files', erp); await page.waitForSelector('#plan .alert', { timeout: 120000 }); await sleep(800);
for (let i = 0; i < 8 && (await page.$('[data-act=dq-confirm]')); i++) { await page.click('[data-act=dq-confirm]'); await sleep(700); }
await go('#opening'); await page.setInputFiles('#f-open', inp.wipFile); await sleep(1500); await page.click('[data-act=validate-wip]'); await sleep(800);
await go('#step2'); await page.click('[data-act=run-step2]'); await sleep(2500);
if (await page.$('[data-act=approve-step2-fallback]')) { await page.click('[data-act=approve-step2-fallback]'); await sleep(800); }
await go('#step3'); await page.click('[data-act=run-step3]'); await sleep(2500);

// FOC: BUILD stops, confirm, BUILD passes
await go('#p3b'); await page.waitForSelector('[data-act="3b-build"]');
await clearToasts(); await page.click('[data-act="3b-build"]'); await sleep(2500);
ok('BUILD stops on a material with PC-M Total Cost = 0 and offers the FOC confirmation', /Total Cost/.test(await toasts()) && !!(await page.$(`[data-act="3b-foc"][data-code="${FOC}"]`)), await toasts());
await page.click(`[data-act="3b-foc"][data-code="${FOC}"]`); await sleep(700);
await clearToasts(); await page.click('[data-act="3b-build"]'); await sleep(2500);
ok('after the FOC confirmation BUILD passes and names the FOC material', /BUILD xong/.test(await toasts()) && (await toasts()).includes(FOC), await toasts());
ok('the FOC flag is stored in the ERP MAP (carried to the next period)', (await page.textContent('.b3-foc').catch(() => '')).includes('ERP MAP – các kỳ sau'));

// ACC-09: the FOC material moved to system S (no PC lot) is warned before BUILD
await page.click('[data-tab3b="map"]'); await sleep(800);
const set = await page.evaluate((code) => { const tr = [...document.querySelectorAll('#tmap tr')].find((t) => t.textContent.includes(code)); const sel = tr && tr.querySelector('select[data-k="override"]'); if (!sel) return false; sel.value = 'S'; sel.dispatchEvent(new Event('change', { bubbles: true })); return true; }, FOC);
ok('ERP MAP override to S', set); await sleep(600);
await clearToasts(); await page.click('[data-act="3b-sync"]'); await sleep(900);
ok('before BUILD: warning for an ERP_AMOUNT material without a PC lot in its ERP (system S)', (await page.textContent('.b3-allocwarn').catch(() => '')).includes(FOC));

// BUILD → BLOCK → HOLD all → APPLY closes 3B with no adjustment
await clearToasts(); await page.click('[data-act="3b-build"]'); await sleep(2500);
ok('BUILD: the S material is BLOCK and listed in the BLOCK / HOLD box', (await page.textContent('.b3-blockhold').catch(() => '')).includes(FOC));
await page.click('[data-tab3b="control"]'); await sleep(500);
await page.click('[data-act="3b-all"][data-dec="HOLD"]'); await sleep(600);
await clearToasts(); await page.click('[data-act="3b-apply"]'); await sleep(1500);
ok('APPLY with every row on HOLD closes STEP 3B with no adjustment and warns about the held BLOCK', /không điều chỉnh WIP/.test(await toasts()) && /BLOCK được HOLD/.test(await toasts()), await toasts());
ok('checkpoint 10 PASS (every material has a decision)', (await cp('10')) === 'PASS', await cp('10'));
ok('checkpoint 18 INFO while STEP 4 has not run', (await cp('18')) === 'INFO', await cp('18'));
ok('checkpoint 23 present (held negative WIP register)', !!(await cp('23')), await cp('23'));
ok('STEP 3B result is not BLOCK / RERUN REQUIRED', !/BLOCK|RERUN/.test(await result3b()), await result3b());
ok('every checkpoint has a hint (tooltip)', await page.evaluate(() => [...document.querySelectorAll('table.cp tr')].filter((t) => t.querySelector('.cp-no')).every((t) => t.querySelector('td[title]'))));
await page.click('[data-tab3b="neg"]'); await sleep(800);
ok('held negative WIP tab lists the materials still negative', ((await page.textContent('#tneg').catch(() => '')) || '').includes(FOC));
ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
console.log(`\n${n - fail}/${n} STEP 3B browser checks passed${fail ? `, ${fail} FAILED` : ''}`);
process.exit(fail ? 1 : 0);
