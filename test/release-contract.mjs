import fs from 'node:fs';

let total = 0, fail = 0;
const ok = (label, cond) => { total++; console.log(`${cond ? '✓' : '✗'} ${label}`); if (!cond) fail++; };
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const cfg = fs.readFileSync(new URL('../src/config.js', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const changelog = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const phase3 = fs.readFileSync(new URL('../src/views/phase3.js', import.meta.url), 'utf8');

const v = pkg.version;
ok('package version is x.y.z', /^\d+\.\d+\.\d+$/.test(v));
// v1.17.0 (audit ARC-01): one source – config.js / sw.js are written from package.json by tools/sync-version.mjs
ok('APP_VERSION matches package version (short, no history text)', cfg.includes(`export const APP_VERSION = 'web ${v}';`));
ok('PWA cache version matches package version', sw.includes(`const VERSION = 'v${v}'`));
ok('CHANGELOG.md has the release entry on top', changelog.split('\n').find((l) => l.startsWith('> **v')) .startsWith(`> **v${v} `));
ok('README points to CHANGELOG.md and holds no version history', readme.includes('CHANGELOG.md') && !/^> \*\*v\d/m.test(readme));
ok('STEP 5R module is precached', sw.includes("'./src/engine/return.js'"));
ok('STEP 5P (Dự phòng FG) is a visible process navigation item', app.includes("{ id: 'provision', no: '5P'") && app.includes("import * as PV from './views/provision.js'"));
ok('STEP 5P has a dedicated route/view', app.includes('VIEWS.provision = (el) => PV.view(el)'));
ok('STEP 5P module is precached', sw.includes("'./src/views/provision.js'"));
ok('STEP 5P is documented in scope', readme.includes('| STEP 5P |'));
ok('STEP 5R is documented in scope', readme.includes('| STEP 5R |'));
ok('STEP 5R is a visible process navigation item', app.includes("{ id: 'salesreturn', no: '5R'"));
ok('STEP 5R has a dedicated route/view', app.includes('VIEWS.salesreturn') && phase3.includes('export function viewReturns'));
ok('sign-in uses dedicated auth screen', app.includes("document.body.classList.add('auth-screen')") && html.includes('.auth-login'));
ok('phone auth layout is responsive', html.includes('@media (max-width: 699px)') && html.includes('.auth-signin'));
ok('CSP is present', html.includes('Content-Security-Policy'));
ok('CSP blocks object content', html.includes("object-src 'none'"));
ok('referrer policy is present', html.includes('strict-origin-when-cross-origin'));
ok('no personal email committed in firestore.rules', rules.includes('YOUR_EMAIL@gmail.com') && !/[a-z0-9._-]+@gmail\.com/i.test(rules.replace(/YOUR_EMAIL@gmail\.com/g, '')));
ok('npm test includes retention contracts', String(pkg.scripts && pkg.scripts.test).includes('rules-contract.mjs'));
ok('Dashboard doanh thu · GP is a visible navigation item with its own route', app.includes("{ id: 'dashboard'") && app.includes('VIEWS.dashboard = (el) => DBV.view(el)'));
ok('dashboard, customer P&L and journal modules are precached', ['./src/views/dashboard.js', './src/engine/custpl.js', './src/engine/journal.js'].every((f) => sw.includes(`'${f}'`)));
ok('JE07 is split by customer in the journal and export', app.includes('journalWithCustomers(ctx)') && app.includes('async function exportHachToan') && app.includes('SVL_Bang_Tong_Hop_Hach_Toan_'));
ok('dashboard chart styles use theme tokens (dark mode follows)', html.includes('.dash-svg') && html.includes('.dash-gp { fill: var(--accent)'));
ok('dashboard is documented in README', readme.includes('Dashboard doanh thu & GP'));
ok('dashboard plan is saved with the period (dashPlan blob)', app.includes('...DBV.DASH_BLOBS') && fs.readFileSync(new URL('../src/views/dashboard.js', import.meta.url), 'utf8').includes("DASH_BLOBS = ['dashPlan', 'custMap']"));
ok('journal summary export has the product sheet', app.includes("'3_TongHop_SanPham'"));
ok('5P provision movement gates CLOSE (AUD-08)', phase3.includes('export function provisionGate') && phase3.includes('const pg = provisionGate(S, res); if (pg) closeReason = pg;'));
const ci = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
ok('dashboard render test runs in npm test', String(pkg.scripts.test).includes('dashboard-render.mjs'));
// v1.14.81 (audit AUD-12): CI runs the full npm test list, plus the release contracts
ok('CI runs the full npm test suite and the release contracts', /run: (npx --yes c8@10 [^\n]*)?npm test\b/.test(ci) && ci.includes('node test/release-contract.mjs'));
ok('CI lists no test that npm test leaves out (single test manifest)', ['nrv-decision', 'provision-logic', 'i18n-vi', 'export-form', 'xlsxstyle'].every((t) => String(pkg.scripts.test).includes(t)));

// v1.14.86 (audit wave 2)
const storeSrc = fs.readFileSync(new URL('../src/store.js', import.meta.url), 'utf8');
ok('AUD-02: previous period is read verified against the cloud revision', app.includes('async function readPeriodVerified(') && app.includes("readPeriodVerified(p, ['step3', 'wipadj', 'register', 'rwArchive', 'closed', 'step5', 'nrvDecision'])") && storeSrc.includes('export async function cloudLoad(period, onProgress, names = null)'));
ok('AUD-02: unverified previous period blocks CLOSE', phase3.includes('S.prevVerifyErr && !(d.closed && d.closed.period === S.period)) closeReason = S.prevVerifyErr;'));
ok('AUD-02: FG / provision opening compared with last closing', phase3.includes('export function fgOpenDrift(') && app.includes('P3.fgOpenDrift(S, prevD, p)'));
ok('AUD-03: REOPEN reads the next period status from the cloud', phase3.includes('nm = await A.cloudMeta(np)'));
ok('NEW-05: dashboard comparison uses the verified reader', app.includes('readPeriod: (p, names) => readPeriodVerified(p, names)') && fs.readFileSync(new URL('../src/views/dashboard.js', import.meta.url), 'utf8').includes('A.readPeriod(p, [\'step5\'])'));
ok('audit report kept with the code', fs.existsSync(new URL('../docs/audit/SVL_Costing_Audit_v1.14.89.docx', import.meta.url)));
// v1.14.87 (audit NEW-01): a whole synthetic period runs in the browser in CI, and deploy / Rules publish wait for it
// v1.17.0 (audit REL-01): browser suites run in a parallel matrix; the required "e2e" check aggregates them with the emulator
const ciSuites = [...ci.matchAll(/suites: ([^\n]+)/g)].flatMap((m) => m[1].trim().split(/\s+/));
const ciRuns = (t) => ciSuites.includes(t.replace(/\.mjs$/, ''));
ok('CI runs the synthetic browser period and gates deploy + rules on it', /\n  e2e:\n/.test(ci) && ciRuns('e2e-synthetic') && (ci.match(/needs: \[checks, e2e\]/g) || []).length === 2);
ok('REL-01: the e2e check needs every browser group and the emulator, and fails when one of them failed', /\n  e2e:\n    needs: \[browser, emulator\]\n    if: always\(\)/.test(ci) && ci.includes('test "${{ needs.browser.result }}" = success && test "${{ needs.emulator.result }}" = success') && /fail-fast: false/.test(ci));
ok('TST-01 (v1.17.0): unit-cost cards, threshold, consumption and maker–checker suites run in CI on synthetic data', ['e2e-step1-c', 'e2e-matcost', 'e2e-consumption', 'e2e-approvals'].every(ciRuns) && fs.readFileSync(new URL('./e2e-approvals.mjs', import.meta.url), 'utf8').includes('prepareClosablePeriod'));
ok('TST-02 (v1.18.0): CI runs npm test under an engine coverage floor', /c8@10 --check-coverage --statements \d+ --branches [\d.]+ --include 'src\/engine\/\*\*'[^\n]* npm test/.test(ci));
ok('PRF-03 (v1.18.0): the English dictionary is not imported statically', !fs.readFileSync(new URL('../src/i18n.js', import.meta.url), 'utf8').includes("from './i18n-en.js'") && fs.readFileSync(new URL('../src/i18n.js', import.meta.url), 'utf8').includes("import('./i18n-en.js')"));
ok('REL-01: push runs on main only (no duplicate CI for pull-request branches)', /push:\n    branches: \[main\]/.test(ci));
ok('synthetic data is shared by the engine and browser tests', fs.readFileSync(new URL('./synth.mjs', import.meta.url), 'utf8').includes("from './support/synth-data.mjs'") && fs.existsSync(new URL('./support/synth-files.mjs', import.meta.url)));
// v1.14.88 (audit AUD-06)
const step2Src = fs.readFileSync(new URL('../src/engine/step2.js', import.meta.url), 'utf8');
ok('AUD-06: marked consumption lines carry a snapshot and are reconciled before STEP 2', step2Src.includes('export function consumeReconcile(') && app.includes('snap: consSnapOf(set)') && app.includes("case 'cons-reconcile':") && /const rec = consRec\(\);\s*\n\s*if \(!rec\.ok\) \{ toast\(`STEP 2 bị chặn/.test(app));
ok('AUD-06: without # the Stock Out line key is built from content, not row position', step2Src.includes("['@', txt(r[c.date]), num(r[c.qty]).toFixed(4), num(r[c.amt]).toFixed(0)]"));
// v1.14.89 (audit AUD-01 / 09 / 10)
const syncSrc = fs.readFileSync(new URL('../src/engine/syncpolicy.js', import.meta.url), 'utf8');
ok('AUD-01/09: CLOSE and REOPEN decide their outcome from the cloud pointer (transition id)', syncSrc.includes('export function transitionOutcome(') && (phase3.match(/SP\.transitionOutcome\(/g) || []).length === 2 && !phase3.includes('const committed = r.ok ||'));
ok('AUD-10: the transition is committed in the pointer and the revision document', storeSrc.includes('if (opts.transition) meta.transition =') && storeSrc.includes('...(meta.transition ? { transition: meta.transition } : {})'));
// v1.14.91 (audit wave A: ACC-01, ACC-02 / 05, SEC-03)
const dqSrc = fs.readFileSync(new URL('../src/engine/dataquality.js', import.meta.url), 'utf8');
const jSrc = fs.readFileSync(new URL('../src/engine/journal.js', import.meta.url), 'utf8');
ok('ACC-02: unreadable text numbers block STEP 2 and cannot be confirmed', dqSrc.includes('export function textReadable(') && dqSrc.includes("return 'BLOCK - FIX DATA'") && app.includes("if (dqSt === 'BLOCK - FIX DATA')"));
ok('ACC-01: journal lines in whole VND, JE07 by customer adds up to JE07 rounded', jSrc.includes('export function roundToTotal(') && jSrc.includes('export function journalRoundCheck(') && app.includes('journalRoundCheck(ctx)'));
ok('SEC-03: no inline script and no \'unsafe-inline\' in script-src', !/<script>(?!<\/script>)/.test(html) && !/script-src[^;]*'unsafe-inline'/.test(html) && html.includes('<script src="src/theme.js"></script>') && sw.includes("'./src/theme.js'"));
// v1.14.92 (audit wave B: ACC-03, SEC-05, SEC-02)
const p2Src = fs.readFileSync(new URL('../src/views/phase2.js', import.meta.url), 'utf8');
ok('ACC-03: STEP 4 and STEP 5 results carry the calculation revision and go OUTDATED when it changes', fs.existsSync(new URL('../src/engine/calcrev.js', import.meta.url)) && p2Src.includes('calcRev: CALC_REV.step4') && p2Src.includes("calcRevReason('step4'") && phase3.includes('calcRev: CALC_REV.step5') && phase3.includes("calcRevReason('step5'") && sw.includes("'./src/engine/calcrev.js'"));
ok('SEC-05: Firestore Rules and backup restore run on the Emulator in a job the required e2e check needs', /\n  emulator:\n[\s\S]*emulators:exec --only firestore[^\n]*node test\/rules-emulator\.mjs && node test\/backup-roundtrip\.mjs[\s\S]*\n  e2e:\n    needs: \[browser, emulator\]/.test(ci));
const bk = fs.existsSync(new URL('../.github/workflows/backup.yml', import.meta.url)) ? fs.readFileSync(new URL('../.github/workflows/backup.yml', import.meta.url), 'utf8') : '';
ok('SEC-02: weekly backup is encrypted and skipped without a passphrase', bk.includes('schedule:') && bk.includes('openssl enc -aes-256-cbc -pbkdf2') && bk.includes('BACKUP_PASSPHRASE') && !/upload-artifact[\s\S]*\.ndjson\.gz\n/.test(bk));
ok('TST-01: cloud, language and export browser tests run in CI on synthetic data', ['e2e-cloud.mjs', 'e2e-i18n.mjs', 'e2e-exports.mjs'].every(ciRuns) && ci.includes('node test/$t.mjs http://127.0.0.1:8765/') && !fs.readFileSync(new URL('./e2e-cloud.mjs', import.meta.url), 'utf8').includes('costing.xlsm'));
ok('own in-flight save is not taken for a remote change (false conflict)', app.includes('S.inflight[period] > 0') && app.includes('} finally { S.inflight[p]--; }'));
// v1.14.93 Xưởng giá thành
ok('Xưởng giá thành has its navigation item, route, modules precached and a browser check', app.includes("{ id: 'workshop'") && app.includes('VIEWS.workshop = (el) =>') && ["'./src/views/workshop.js'", "'./src/engine/workshop.js'"].every((f) => sw.includes(f)) && fs.readFileSync(new URL('./e2e-synthetic.mjs', import.meta.url), 'utf8').includes('.ws-svg'));
ok('Xưởng giá thành staff are the cats', fs.readFileSync(new URL('../src/views/workshop.js', import.meta.url), 'utf8').includes('function catBody(') && html.includes('body[data-view="workshop"] #rail'));
// v1.14.99 duplicate PC + product lines: confirm at STEP 1 (part F), STEP 4 merges
const dqSrc2 = fs.readFileSync(new URL('../src/engine/dataquality.js', import.meta.url), 'utf8');
ok('PC-P lines with the same PC + product are part F (confirm) and STEP 4 merges only confirmed keys', dqSrc2.includes('export function pcDuplicates(') && dqSrc2.includes("F: 'Trùng phiếu PC + mã sản phẩm (PC-P)'") && fs.readFileSync(new URL('../src/engine/step4.js', import.meta.url), 'utf8').includes('dupKeys && dupKeys.has(key)') && app.includes('id="dq-pcdup"'));
// v1.15.0 STEP 3B: per-material FOC confirmation (PC-M Total Cost = 0) splits that material by qty
const s3bSrc = fs.readFileSync(new URL('../src/engine/step3b.js', import.meta.url), 'utf8');
ok('STEP 3B FOC confirmation: engine lifts only confirmed keys, fingerprint includes them, screen offers the button', s3bSrc.includes('focQty = null') && s3bSrc.includes('#FOC:') && fs.readFileSync(new URL('../src/views/phase2.js', import.meta.url), 'utf8').includes('data-act="3b-foc"') && app.includes("case '3b-foc':"));
// v1.15.1 STEP 3B: a BLOCK material on HOLD books nothing, so BLOCK is a warning (NO ADJ and the gate pass)
ok('STEP 3B BLOCK + HOLD: NO ADJ allowed, gate lets HOLD rows through, checkpoints REVIEW - HOLD', s3bSrc.includes("utxt(r.status) !== 'PASS' && utxt(r.decision) !== 'HOLD'") && s3bSrc.includes('nBlockHeld') && fs.readFileSync(new URL('../src/engine/controls.js', import.meta.url), 'utf8').includes("'REVIEW - HOLD'"));
// v1.15.2 STEP 3B checkpoint 10 counts decided rows over all CONTROL rows
ok('STEP 3B checkpoint 10: decided / all CONTROL rows; NO ADJ is not a difference', fs.readFileSync(new URL('../src/engine/controls.js', import.meta.url), 'utf8').includes("'Vật tư đã có quyết định (APPROVE / HOLD / REVIEW)', rowsC.length, decided"));
// v1.15.3 STEP 3B checkpoint 18: STEP 4 not run yet is INFO
ok('STEP 3B checkpoint 18: STEP 4 not run → INFO, not RERUN REQUIRED', fs.readFileSync(new URL('../src/engine/controls.js', import.meta.url), 'utf8').includes("'INFO', 'STEP 4 chưa chạy – STEP 4 sẽ nhận số 3B khi chạy'"));
// v1.16.0 audit wave A: FOC in the ERP MAP, held negative WIP register, allocation pre-check, checkpoints by number, e2e 3B in CI
const ctlSrc = fs.readFileSync(new URL('../src/engine/controls.js', import.meta.url), 'utf8');
const ciSrc = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
ok('audit wave A: effectiveFoc + negHoldCarry + allocWarnings, 3B checkpoints read by number with hints, e2e-3b in CI',
  s3bSrc.includes('export function effectiveFoc') && s3bSrc.includes('export function negHoldCarry') && s3bSrc.includes('export function allocWarnings')
  && ctlSrc.includes("const s = (no) =>") && !ctlSrc.includes('s(17)') && ctlSrc.includes('const HINT_3B') && ciRuns('e2e-3b'));
console.log(`\n${total - fail}/${total} v${v} release contracts passed${fail ? `, ${fail} FAILED` : ''}`);
process.exit(fail ? 1 : 0);
