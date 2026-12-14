// STEP 5 — FG inventory by production lot, FIFO COGS, FG Rework FIFO (5B), FG History and month close.
// Port of modSTEP5_FIFO (STEP5_Run_FIFO_COGS …), modSTEP2B_5B_FGRework (RW_RunMonthlyReworkFIFO …),
// modSTEP5_MonthClose (STEP5_Build_FG_History_B333 / STEP5_Close_Month_B333) and the 05_RECONCILIATION formulas.
import { txt, ttxt, utxt, num, openingNumber, nowISO, prevPeriod, serialToYMD, cellDateSerial, recognitionDate, fp } from './util.js';
import * as RET from './return.js';
import { bookOf } from './revenue.js';
import { rwAllocate } from './step2.js';
import { nrvNeed } from './provision.js';

export const TOLQ = 0.0001;          // S5_TOLQ
const TOL_QTY = 0.000001;            // modSTEP5_MonthClose / RW
const TOL_AMT = 1;

export const LAYER_FIELDS = ['period', 'srcPeriod', 'lid', 'source', 'pc', 'date', 'mo', 'prod', 'name', 'loc', 'unit', 'qty', 'rm', 'a622', 'a627', 'tot', 'unitCost', 'price', 'prov', 'cons', 'status', 'msg'];
export const LAYER_HEADERS = ['Period', 'Source Period', 'Layer ID', 'Source', 'PC No.', 'Layer Date', 'MO No.', 'Product Code', 'Product Name', 'Location', 'Unit', 'Qty', 'RM Amount', '622 Amount', '627 Amount', 'Total Amount', 'Total / Unit', 'Sales Price (USD)', 'Provision VND (memo)', 'Consignment 157 (memo)', 'Status', 'Message'];
// v1.14.76 template (22 columns): RM split (RM cost = PC RM, RM cost (Stock out)), Unit Cost, Provision USD, Net Inventory.
// Names follow the 05_FG_OPENING / 05_FG_CLOSING export. The v1 layout (17 columns) is still read.
export const TPL_HEADERS = ['PC No.', 'Layer Date', 'MO No.', 'Product Code', 'Product Name', 'Location', 'Unit', 'Qty', 'RM cost', 'RM cost (Stock out)', 'RM Amount', '622 Amount', '627 Amount', 'Total Amount', 'Unit Cost', 'Sales Price (USD)', 'Provision USD (memo)', 'Provision VND (memo)', 'Net Inventory', 'Consignment 157 (memo)', 'Source Reference', 'Note'];
export const TPL_HEADERS_V1 = ['PC No.', 'Layer Date', 'MO No.', 'Product Code', 'Product Name', 'Location', 'Unit', 'Qty', 'RM Amount', '622 Amount', '627 Amount', 'Total Amount', 'Sales Price (USD)', 'Provision VND (memo)', 'Consignment 157 (memo)', 'Source Reference', 'Note'];
export const TPL_MARKER = 'SVL_FG_OPENING_TEMPLATE';
export const LEDGER_FIELDS = ['seq', 'lid', 'source', 'srcPeriod', 'pc', 'date', 'mo', 'prod', 'name', 'unit', 'qtyIn', 'rm', 'a622', 'a627', 'tot', 'unitCost', 'qtyOut', 'rmOut', 'o622', 'o627', 'totOut', 'remQ', 'remTot', 'flag'];
export const LEDGER_HEADERS = ['Seq', 'Layer ID', 'Source', 'Source Period', 'PC No.', 'Layer Date', 'MO No.', 'Product Code', 'Product Name', 'Unit', 'Qty In', 'RM', '622', '627', 'Total', 'Total / Unit', 'Qty Out', 'RM Out', '622 Out', '627 Out', 'Total Out', 'Qty Remaining', 'Total Remaining', 'Flag'];
export const SALES_FIELDS = ['seq', 'date', 'inv', 'cust', 'prod', 'name', 'qty', 'usd', 'vnd', 'type', 'remark', 'def', 'ovr', 'fin', 'fq', 'rm', 'c622', 'c627', 'tot', 'unit', 'status', 'msg', 'key', 'dbRow', 'origInv'];
export const SALES_HEADERS = ['Seq', 'Invoice Date', 'SI Invoice No.', 'Customer', 'Product Code', 'Product Name', 'Quantity', 'Amount (USD)', 'Amount (VND)', 'Transaction Type', 'Remark', 'Default Treatment', 'Override Treatment', 'Final Treatment', 'FIFO Qty', 'RM COGS', '622 COGS', '627 COGS', 'Total COGS', 'Unit COGS', 'Status', 'Message', 'Line Key', 'Sales DB Row', 'Original Invoice (return)'];
// v1.14.57: Sales_COGS on screen and in the export also shows ED Number and Provision Reversal (after Remark).
// SALES_FIELDS / SALES_HEADERS stay in the workbook order (golden comparison in test/verify5.mjs).
// v1.14.58: Customer - Item Code (mã hàng của khách) right after Product Name.
const RK = SALES_FIELDS.indexOf('remark') + 1, NK = SALES_FIELDS.indexOf('name') + 1;
export const SALES_VIEW_FIELDS = [...SALES_FIELDS.slice(0, NK), 'custItem', ...SALES_FIELDS.slice(NK, RK), 'edNo', 'provRev', ...SALES_FIELDS.slice(RK)];
export const SALES_VIEW_HEADERS = [...SALES_HEADERS.slice(0, NK), 'Customer - Item Code', ...SALES_HEADERS.slice(NK, RK), 'ED Number', 'Provision Reversal', ...SALES_HEADERS.slice(RK)];
export const RETURN_FIELDS = RET.RETURN_FIELDS;
export const RETURN_HEADERS = RET.RETURN_HEADERS;
export const DETAIL_FIELDS = ['seq', 'prod', 'line', 'lid', 'source', 'pc', 'date', 'layerQty', 'qty', 'rm', 'a622', 'a627', 'tot', 'unit', 'take', 'left'];
export const DETAIL_HEADERS = ['Seq', 'Product Code', 'Sales Line Seq', 'Layer ID', 'Source', 'PC No.', 'Layer Date', 'Layer Qty', 'Qty Taken', 'RM', '622', '627', 'Total', 'Unit Cost', 'Take Type', 'Qty Left In Layer'];
export const SUM_FIELDS = ['prod', 'name', 'openQ', 'openA', 'prodQ', 'prodA', 'cogsQ', 'cogsRM', 'cogs622', 'cogs627', 'cogsA', 'closeQ', 'closeA', 'eligQ', 'layers', 'status', 'msg', 'rwQ', 'rwRM', 'rw622', 'rw627', 'rwTot', 'rollStatus'];
export const SUM_HEADERS = ['Product Code', 'Product Name', 'Opening Qty', 'Opening Amount', 'Production Qty', 'Production Amount', 'COGS Qty', 'COGS RM', 'COGS 622', 'COGS 627', 'COGS Total', 'Closing Qty', 'Closing Amount', 'Eligible Sales Qty', 'Layers Left', 'Status', 'Message', 'Rework Qty', 'Rework RM Carry', 'Rework 622 Carry', 'Rework 627 Carry', 'Rework Total Carry', 'FG Rollforward incl Rework'];
export const RWF_FIELDS = ['seq', 'period', 'rid', 'issueDate', 'fg', 'pcNo', 'outFG', 'lid', 'layerSrc', 'layerDate', 'layerQty', 'qty', 'rm', 'a622', 'a627', 'tot', 'unit', 'rwStatus', 'fifoStatus', 'mode'];
export const RWF_HEADERS = ['Seq', 'Period', 'Rework ID', 'Issue Date', 'Input FG', 'Rework PC', 'Output FG', 'Layer ID', 'Layer Source', 'Layer Date', 'Layer Qty', 'Qty Taken', 'RM Carry', '622 Carry', '627 Carry', 'Total Carry', 'Unit Cost', 'Rework Status', 'FIFO Status', 'Mode'];
export const HIST_FIELDS = ['pc', 'date', 'mo', 'prod', 'name', 'loc', 'unit', 'qty', 'rmSrc', 'rmST', 'tot', 'rm', 'a622', 'a627', 'price', 'costMonth', 'provUSD', 'pl7', 'srcPeriod', 'provVND', 'net', 'cons', 'hStatus', 'archive', 'lid', 'source'];
export const HIST_HEADERS = ['PC No.', 'Date', 'MO No.', 'Product code', 'Product Name', 'Location', 'Unit', 'Complete Qty', 'RM cost (source)', 'RM cost (ST)', 'Total cost(VND)', 'RM cost', 'Direct labors', 'Production cost', 'Sales Price(USD)', 'Cost month', 'provision in 2512-usd', '7% PL', 'Layer Source Period', 'provision in 2512-vdn', 'net inventory', '157-good on consignment', 'History Status', 'Archive Period', 'Layer ID', 'Source'];
export const XNT_FIELDS = ['code', 'name', 'unit', 'openQ', 'openA', 'inQ', 'inA', 'outQ', 'outA', 'balQ', 'balA', 'chkQ', 'chkA'];
export const XNT_HEADERS = ['Item code', 'Item Name(English)', 'Base Unit', 'Qty-Opening', 'AMT-Opening', 'QTY IN', 'AMT IN', 'QTY OUT', 'AMT OUT', 'QTY BAL', 'AMT BAL', 'Qty check vs lots', 'AMT check vs lots'];

// ---------------------------------------------------------------- helpers
const s5t = (v) => ttxt(v);
/** Strict STEP 5 date parser; impossible calendar dates are rejected instead of normalized. */
export function dateVal(v) {
  const d = cellDateSerial(v);
  return d !== null && d > 20000 && d < 80000 ? d : null;
}
/** VBA Format$ for "0.####" / "#,##0.####" / "#,##0" / "0" (incl. the trailing "." quirk of optional decimals). */
export function vbFmt(x, maxDec = 0, group = false) {
  x = num(x);
  const s = Math.abs(x).toFixed(maxDec);
  let [i, f = ''] = s.split('.');
  f = f.replace(/0+$/, '');
  if (group) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  let out = maxDec > 0 ? `${i}.${f}` : i;
  if (x < 0 && Number(s) !== 0) out = '-' + out;
  return out;
}
const pad = (n, w) => String(Math.round(n)).padStart(w, '0');
function periodBounds(p) {
  const y = +p.slice(0, 4), m = +p.slice(5, 7);
  const start = (Date.UTC(y, m - 1, 1) - Date.UTC(1899, 11, 30)) / 86400000;
  const end = (Date.UTC(y, m, 0) - Date.UTC(1899, 11, 30)) / 86400000;
  return { start, end };
}
const ymOf = (serial) => { const { y, m } = serialToYMD(serial); return `${y}${String(m).padStart(2, '0')}`; };
const norm = (v) => utxt(v).replace(/[^A-Z0-9]/g, '');

// ---------------------------------------------------------------- 5.1 opening FG
/** Opening FG from a template / legacy "month detail" workbook (grids by sheet name). */
function checkNumbers(sheet, row, cells, headers, cols) {
  for (const col of cols) {
    const value = cells[col];
    if (col < 0 || value == null || (typeof value === 'string' && !value.trim())) continue;
    openingNumber(value, sheet + ' · dòng ' + (row + 1) + ' · ' + headers[col]);
  }
}

function openingIssue(r, period) {
  const src = periodText(r.srcPeriod);
  if (src && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(src) || src >= period)) return 'Source Period phải trước ' + period;
  const prov = num(r.prov);
  if (prov > 0 || prov < -num(r.tot)) return 'Provision VND phải từ -Total Amount đến 0';
  return '';
}

export function importOpeningFG(grids, fileName, period) {
  const prevP = prevPeriod(period);
  const rows = []; let srcKind = '', srcLabel = '';
  let tpl = null;
  for (const [n, g] of Object.entries(grids)) if (utxt(g[0] && g[0][0]) === TPL_MARKER) { tpl = [n, g]; break; }
  if (tpl) {
    const [n, g] = tpl; srcKind = 'TEMPLATE';
    const per = periodText(g[1] && g[1][2]);
    if (per !== period) throw new Error(`Opening Period trên template (C2) là '${per}' nhưng kỳ đang mở là ${period}.`);
    if (g.length < 5) throw new Error('Template không có dòng dữ liệu (dữ liệu bắt đầu từ dòng 5).');
    const diff = (H) => H.map((h, c) => (norm(g[3] && g[3][c]) !== norm(h) ? `cột ${c + 1} phải là '${h}' (đang là '${s5t(g[3] && g[3][c])}')` : '')).filter(Boolean);
    const isV1 = !diff(TPL_HEADERS_V1).length, bad = isV1 ? [] : diff(TPL_HEADERS);
    if (bad.length) throw new Error('Dòng tiêu đề 4 của template bị thay đổi: ' + bad.join('; '));
    const H = isV1 ? TPL_HEADERS_V1 : TPL_HEADERS;
    const C = (h) => H.indexOf(h); // column of a header in this layout; -1 when the v1 layout has no such column
    const cell = (x, h) => (C(h) < 0 ? undefined : x[C(h)]);
    const blank = (v) => v === undefined || v === null || ttxt(v) === '';
    const srcP = periodText(g[1] && g[1][4]) || prevP;
    const numeric = ['Qty', 'RM cost', 'RM cost (Stock out)', 'RM Amount', '622 Amount', '627 Amount', 'Total Amount', 'Unit Cost', 'Sales Price (USD)', 'Provision USD (memo)', 'Provision VND (memo)', 'Net Inventory'].map(C);
    for (let r = 4; r < g.length; r++) {
      const x = g[r] || []; const prod = utxt(cell(x, 'Product Code'));
      if (H.every((_, i) => blank(x[i]))) continue;
      checkNumbers(n, r, x, H, numeric);
      const qty = num(cell(x, 'Qty')), tot = num(cell(x, 'Total Amount')), rm = num(cell(x, 'RM Amount'));
      // RM split: filled in either column → the layer carries PC RM / Stock Out / WIP-rework adj (= RM − PC RM − Stock Out)
      const vPC = cell(x, 'RM cost'), vSO = cell(x, 'RM cost (Stock out)');
      const split = !blank(vPC) || !blank(vSO);
      const rmPC = split ? num(vPC) : rm, rmSO = split ? num(vSO) : 0;
      const vUnit = cell(x, 'Unit Cost'), vNet = cell(x, 'Net Inventory'), vUSD = cell(x, 'Provision USD (memo)');
      rows.push({ period, srcPeriod: srcP, lid: `OP-${s5t(cell(x, 'PC No.'))}-T${r + 1}`, source: 'OPENING', pc: s5t(cell(x, 'PC No.')), date: dateVal(cell(x, 'Layer Date')), mo: s5t(cell(x, 'MO No.')), prod,
        name: s5t(cell(x, 'Product Name')), loc: s5t(cell(x, 'Location')), unit: s5t(cell(x, 'Unit')), qty, rm, a622: num(cell(x, '622 Amount')), a627: num(cell(x, '627 Amount')), tot,
        unitCost: qty !== 0 ? tot / qty : null, price: num(cell(x, 'Sales Price (USD)')), prov: num(cell(x, 'Provision VND (memo)')), cons: s5t(cell(x, 'Consignment 157 (memo)')),
        rmPC, rmSO, rmAdj: rm - rmPC - rmSO, splitOK: split,
        provUSD: blank(vUSD) ? null : num(vUSD), unitCostIn: blank(vUnit) ? null : num(vUnit), netIn: blank(vNet) ? null : num(vNet),
        status: 'NOT VALIDATED', msg: '' });
    }
    srcLabel = `${fileName} | TEMPLATE ${n} | prepared by ${s5t(g[1] && g[1][6])}`;
  } else {
    srcKind = 'LEGACY MONTH DETAIL';
    let pick = null; const yr = period.slice(0, 4);
    for (const n of Object.keys(grids)) if (/month detail/i.test(n)) { if (!pick) pick = n; if (n.includes(yr)) pick = n; }
    if (!pick) throw new Error(`Không thấy template (A1 = ${TPL_MARKER}) hay sheet 'month detail' trong ${fileName}.`);
    const g = grids[pick];
    const find = (row, aliases) => { const al = aliases.split('|'); for (let c = 0; c < row.length; c++) { const k = norm(row[c]); if (k && al.includes(k)) return c; } return -1; };
    let hr = -1;
    for (let r = 0; r < Math.min(30, g.length); r++) {
      const row = g[r] || []; let hits = 0;
      for (const grp of 'PCNO;PRODUCTCODE|ITEMCODE|PRODUCTNUMBER;COMPLETEQTY|QTY|QUANTITY;COSTMONTH'.split(';')) if (find(row, grp) >= 0) hits++;
      if (hits >= 3) { hr = r; break; }
    }
    if (hr < 0) throw new Error(`Không thấy dòng tiêu đề (PC No. / Product code / Complete Qty / Cost month) trong 30 dòng đầu của ${pick}.`);
    const H = g[hr];
    const nth = (aliases, occ = 1) => { const al = aliases.split('|'); let hit = 0; for (let c = 0; c < H.length; c++) { const k = norm(H[c]); if (k && al.includes(k)) { hit++; if (hit === occ) return c; } } return -1; };
    const c = { pc: nth('PCNO|PCNUMBER'), dt: nth('DATE|PCDATE|COMPLETEDATE'), mo: nth('MONO'), prod: nth('PRODUCTCODE|ITEMCODE|PRODUCTNUMBER'), name: nth('PRODUCTNAME|ITEMNAME'), loc: nth('LOCATION'), unit: nth('UNIT|BASEUNIT'), qty: nth('COMPLETEQTY|QTY|QUANTITY'), rm: nth('RMCOST', 2), tot: nth('TOTALCOSTVND|TOTALCOST'), a622: nth('DIRECTLABORS|DIRECTLABOR|DIRECTLABOURS|622'), a627: nth('PRODUCTIONCOST|627|OVERHEAD'), price: nth('SALESPRICEUSD|UNITSALESPRICEUSD|SELLINGPRICEUSD'), cm: nth('COSTMONTH'), prov: -1, cons: -1 };
    H.forEach((h, i) => { const k = norm(h); if (k.startsWith('PROVISION') && (k.includes('VDN') || k.includes('VND'))) c.prov = i; if (k.includes('CONSIGNMENT')) c.cons = i; });
    const miss = [['pc', 'PC No.'], ['dt', 'Date'], ['prod', 'Product code'], ['qty', 'Complete Qty'], ['tot', 'Total cost(VND)'], ['a622', 'Direct labors'], ['a627', 'Production cost'], ['cm', 'Cost month']].filter(([k]) => c[k] < 0).map(([, l]) => l);
    if (miss.length) throw new Error(`Thiếu cột trong ${pick} (dòng tiêu đề ${hr + 1}): ${miss.join(', ')}`);
    for (let r = hr + 1; r < g.length; r++) {
      const x = g[r] || []; const prod = utxt(x[c.prod]);
      if (s5t(x[c.cm])) continue; // already costed, outside opening inventory
      const numeric = [c.qty, c.rm, c.tot, c.a622, c.a627, c.price, c.prov];
      if (!prod && !s5t(x[c.pc]) && numeric.every(i => !ttxt(x[i]))) continue;
      checkNumbers(pick, r, x, H, numeric);
      const qty = num(x[c.qty]);
      const tot = num(x[c.tot]), a622 = num(x[c.a622]), a627 = num(x[c.a627]);
      rows.push({ period, srcPeriod: prevP, lid: `OP-${s5t(x[c.pc])}-R${r + 1}`, source: 'OPENING', pc: s5t(x[c.pc]), date: dateVal(x[c.dt]), mo: c.mo >= 0 ? s5t(x[c.mo]) : '', prod, name: c.name >= 0 ? s5t(x[c.name]) : '', loc: c.loc >= 0 ? s5t(x[c.loc]) : '', unit: c.unit >= 0 ? s5t(x[c.unit]) : '', qty, rm: c.rm >= 0 ? num(x[c.rm]) : tot - a622 - a627, a622, a627, tot, unitCost: qty !== 0 ? tot / qty : null, price: c.price >= 0 ? num(x[c.price]) : null, prov: c.prov >= 0 ? num(x[c.prov]) : null, cons: c.cons >= 0 ? s5t(x[c.cons]) : '', status: 'NOT VALIDATED', msg: '' });
    }
    srcLabel = `${fileName} | ${pick}`;
  }
  return { period, status: 'LOADED - NOT VALIDATED', loadedAt: nowISO(), source: srcLabel, srcKind, validatedAt: '', rows, stats: openStats(rows) };
}
function periodText(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) { const { y, m } = serialToYMD(v); return `${y}-${String(m).padStart(2, '0')}`; }
  let t = ttxt(v); if (/^\d{6}$/.test(t)) t = t.slice(0, 4) + '-' + t.slice(4);
  return t;
}
const openStats = (rows) => ({ layers: rows.length, qty: rows.reduce((a, r) => a + num(r.qty), 0), amt: rows.reduce((a, r) => a + num(r.tot), 0) });

/** STEP5_Roll_Forward_Opening — previous closing layers become this period's opening. */
/** provAdd: {lid: VND} provision recorded on the previous period's NRV decision (negative = provision), carried into the layer. */
export function openingFromClosing(prevStep5, period, overrideReason, provAdd = null) {
  const prevP = prevPeriod(period);
  if (!prevStep5 || prevStep5.period !== prevP) throw new Error(`Chưa có Closing FG của kỳ ${prevP} trên web.`);
  if (!String(prevStep5.runResult || '').toUpperCase().startsWith('PASS')) throw new Error(`Closing FG ${prevP} chưa đối chiếu xong (Run Result = ${prevStep5.runResult}). Sửa STEP 5 của ${prevP} trước.`);
  const rows = prevStep5.closing.map((r) => ({ ...r, prov: num(r.prov) + num(provAdd && provAdd[r.lid]), period, source: 'OPENING', status: 'NOT VALIDATED', msg: '' }));
  return { period, status: 'LOADED - NOT VALIDATED', loadedAt: nowISO(), source: `ROLL FORWARD from 05_FG_CLOSING ${prevP}${overrideReason ? ` (override: ${overrideReason})` : ''}`, srcKind: 'ROLL FORWARD', validatedAt: '', rows, stats: openStats(rows) };
}

/** STEP5_Validate_Opening_FG */
export function validateOpeningFG(open, period) {
  if (!open || utxt(open.status) === 'NOT LOADED') throw new Error('Chưa nạp Opening FG.');
  const { start } = periodBounds(period);
  const keys = new Map(); let nBlock = 0, nReview = 0;
  open.rows.forEach((r, i) => {
    let sev = 0, msg = '';
    const prod = utxt(r.prod), qty = num(r.qty), rm = num(r.rm), v622 = num(r.a622), v627 = num(r.a627), tot = num(r.tot);
    const issue = openingIssue(r, period);
    if (issue) { sev = 2; msg += issue + '; '; }
    if (s5t(r.period) !== period) { sev = 2; msg += `Period <> ${period}; `; }
    if (!prod) { sev = 2; msg += 'Product Code blank; '; }
    if (!s5t(r.pc)) { sev = 2; msg += 'PC No. blank; '; }
    const d = dateVal(r.date);
    if (d === null) { sev = 2; msg += 'Layer Date missing; '; } else if (d >= start) { sev = 2; msg += `Layer Date is not before ${period}-01; `; }
    if (qty <= 0) { sev = 2; msg += 'Qty <= 0; '; }
    if (tot <= 0) { sev = 2; msg += 'Total Amount <= 0; '; }
    if (rm < 0 || v622 < 0 || v627 < 0) { sev = 2; msg += 'Negative cost component; '; }
    if (Math.abs(rm + v622 + v627 - tot) > 1) { sev = 2; msg += `RM + 622 + 627 <> Total (${(rm + v622 + v627 - tot).toFixed(2)}); `; }
    // v1.14.76 template columns: RM split must stay inside RM; Unit Cost and Net Inventory, when given, must match the layer
    if (r.splitOK && (num(r.rmPC) < 0 || num(r.rmSO) < 0)) { sev = 2; msg += 'Negative RM cost / RM cost (Stock out); '; }
    if (r.splitOK && num(r.rmPC) + num(r.rmSO) - rm > 1) { sev = 2; msg += `RM cost + RM cost (Stock out) > RM Amount (${(num(r.rmPC) + num(r.rmSO) - rm).toFixed(2)}); `; }
    if (r.unitCostIn !== null && r.unitCostIn !== undefined && qty > 0 && Math.abs(num(r.unitCostIn) - tot / qty) > Math.max(1, Math.abs(tot / qty) * 1e-6)) { if (sev < 1) sev = 1; msg += `Unit Cost ${vbFmt(num(r.unitCostIn), 2, true)} <> Total / Qty ${vbFmt(tot / qty, 2, true)}; `; }
    if (r.netIn !== null && r.netIn !== undefined && Math.abs(num(r.netIn) - (tot + num(r.prov))) > 1) { if (sev < 1) sev = 1; msg += `Net Inventory ${vbFmt(num(r.netIn), 0, true)} <> Total + Provision ${vbFmt(tot + num(r.prov), 0, true)}; `; }
    const u = utxt(r.unit);
    if (u && u !== 'PC' && u !== 'PCS') { if (sev < 1) sev = 1; msg += `Unit '${u}' is not PC/PCS; `; }
    const key = `${prod}|${utxt(r.pc)}|${utxt(r.mo)}|${vbFmt(qty, 4)}|${vbFmt(tot, 0)}`.toUpperCase();
    if (keys.has(key)) { if (sev < 1) sev = 1; msg += `Possible duplicate of row ${keys.get(key) + 6}; `; } else keys.set(key, i);
    if (num(r.prov) !== 0) msg += `Has provision memo ${vbFmt(num(r.prov), 0, true)}; `;
    r.status = sev === 2 ? 'BLOCK' : sev === 1 ? 'REVIEW' : 'OK'; r.msg = msg;
    if (sev === 2) nBlock++; else if (sev === 1) nReview++;
  });
  open.status = nBlock ? 'BLOCKED' : nReview ? 'VALIDATED WITH REVIEW' : 'VALIDATED';
  open.validatedAt = nowISO(); open.stats = { ...openStats(open.rows), block: nBlock, review: nReview };
  return open;
}

// ---------------------------------------------------------------- 5.4 RUN FIFO COGS
/** Layer fields that move with a take: RM (total and the 3-part split), 622, 627, total cost and provision (negative). */
function initLayer(l) {
  Object.assign(l, { oq: 0, orm: 0, o622: 0, o627: 0, otot: 0, oprov: 0, oPC: 0, oSO: 0, oAdj: 0 });
  if (l.rmPC === undefined) Object.assign(l, { rmPC: num(l.rm), rmSO: 0, rmAdj: 0, splitOK: false }); // no split known: all RM in RM cost
  return l;
}
function takeLayer(L, take, D, prod, lineNo) {
  let vrm, v622, v627, vtot, vprov, vpc, vso, vadj;
  if (Math.abs((L.qty - L.oq) - take) <= TOLQ) {
    vrm = L.rm - L.orm; v622 = L.a622 - L.o622; v627 = L.a627 - L.o627; vtot = L.tot - L.otot;
    vprov = num(L.prov) - num(L.oprov); vpc = L.rmPC - L.oPC; vso = L.rmSO - L.oSO; vadj = L.rmAdj - L.oAdj;
    take = L.qty - L.oq;
  } else {
    const f = take / L.qty;
    vrm = L.rm * f; v622 = L.a622 * f; v627 = L.a627 * f; vtot = L.tot * f;
    vprov = num(L.prov) * f; vpc = L.rmPC * f; vso = L.rmSO * f; vadj = L.rmAdj * f;
  }
  L.oq += take; L.orm += vrm; L.o622 += v622; L.o627 += v627; L.otot += vtot;
  L.oprov = num(L.oprov) + vprov; L.oPC += vpc; L.oSO += vso; L.oAdj += vadj;
  const d = { prod, line: lineNo, L, qty: take, rm: vrm, a622: v622, a627: v627, tot: vtot, prov: vprov };
  D.push(d);
  return d;
}

/**
 * Sales FIFO. ctx = { period, opening, caRows (Step 4 final rows), salesRows (Sales DB rows), pmRows, fx,
 *   overrides: {lineKey: treatment}, mode, tol, step4: { current, overall, finalCost, qty } }
 */
// Preserve the original PC row's RM, stock out and completion date. Shared amounts
// follow completed quantities, with any floating residue assigned to the last row.
export function productionLayers(rows) {
  return rows.flatMap(r => {
    if (!r.completions?.length) return [r];
    const left = [num(r.totalRM) - num(r.pcRM) - num(r.so), num(r.t622), num(r.t627)];
    const pool = left.slice();
    if (!(r.qty > 0) || Math.abs(r.completions.reduce((a,c)=>a+c.qty,0)-r.qty)>TOL_QTY) throw new Error('Sai SL PC ' + r.pc);
    return r.completions.map((c,i) => {
      if (!(c.qty > 0)) throw new Error('Sai SL hoàn thành ' + r.pc);
      const [adj,t622,t627] = pool.map((v,j) => {
        const a = i === r.completions.length-1 ? left[j] : v*c.qty/r.qty;
        left[j] -= a;
        return a;
      });
      const totalRM = c.pcRM+c.so+adj;
      return { ...r, ...c, t622,t627,totalRM,totalCost:totalRM+t622+t627 };
    });
  });
}
function layerOrder(a,b) {
  return a.dt-b.dt || Number(b.src==='OPENING')-Number(a.src==='OPENING') || a.i-b.i || a.lid.localeCompare(b.lid);
}

export function runFIFO(ctx) {
  const t0 = Date.now();
  const { period, opening } = ctx;
  const { start: pStart, end: pEnd } = periodBounds(period);
  // gates
  const openStatus = utxt(opening && opening.status);
  if (!openStatus.startsWith('VALIDATED')) throw new Error(`Opening FG đang ở trạng thái '${openStatus || 'NOT LOADED'}'. Chạy VALIDATE OPENING FG (không còn BLOCK) trước.`);
  if (opening.rows.length && s5t(opening.rows[0].period) !== period) throw new Error(`Kỳ của Opening FG khác kỳ ${period}.`);
  // Recheck previously validated snapshots without changing their validation timestamp.
  for (const row of opening.rows) {
    const issue = openingIssue(row, period);
    if (issue) throw new Error('Opening FG ' + row.pc + ': ' + issue);
  }
  if (utxt(ctx.step4.current) !== 'CURRENT') throw new Error('Kết quả STEP 4 không CURRENT. Chạy lại STEP 4 trước.');
  if (!utxt(ctx.step4.overall).startsWith('PASS')) throw new Error(`STEP 4 tổng thể chưa PASS (${ctx.step4.overall}).`);
  const mode = utxt(ctx.mode) === 'STRICT_DATE' ? 'STRICT_DATE' : 'MONTHLY';
  const tol = num(ctx.tol) > 0 ? num(ctx.tol) : 1;
  if (mode === 'MONTHLY' && activeReworkCount(ctx.register) > 0) throw new Error('Có FG Rework Active trong kỳ. STEP 5 bắt buộc STRICT_DATE để không lấy layer hoàn thành sau ngày xuất rework.');

  // ledger: opening layers
  const L = [];
  for (const r of opening.rows) {
    if (!s5t(r.prod) || !(num(r.qty) > 0)) continue;
    L.push({ lid: s5t(r.lid), src: 'OPENING', sp: s5t(r.srcPeriod), pc: s5t(r.pc), dt: dateVal(r.date) || 0, mo: s5t(r.mo), prod: utxt(r.prod), name: s5t(r.name), loc: s5t(r.loc), unit: s5t(r.unit), qty: num(r.qty), rm: num(r.rm), a622: num(r.a622), a627: num(r.a627), tot: num(r.tot), price: num(r.price), prov: num(r.prov), cons: s5t(r.cons), flag: utxt(r.status) === 'REVIEW' ? 'OPENING REVIEW: ' + s5t(r.msg) : '', ...(r.splitOK ? { rmPC: num(r.rmPC), rmSO: num(r.rmSO), rmAdj: num(r.rm) - num(r.rmPC) - num(r.rmSO), splitOK: true } : { rmPC: num(r.rm), rmSO: 0, rmAdj: 0, splitOK: false }) });
  }
  const nO = L.length;
  const caRows = productionLayers(ctx.caRows || []);
  if (!caRows.length && (Math.abs(num(ctx.step4.finalCost)) > tol || Math.abs(num(ctx.step4.qty)) > TOLQ)) throw new Error('STEP 4 có giá thành / sản lượng nhưng 04_COST_ALLOCATION không có lô sản xuất.');
  let step4Qty = 0, step4Cost = 0;
  for (const r of caRows) {
    if (num(r.totalRM) < 0 || num(r.totalCost) < 0) throw new Error('BLOCK - Giá thành âm tại ' + r.pc + ' / ' + r.prod);
    const prod = utxt(r.prod), qty = num(r.qty);
    if (!s5t(r.pc) || !prod || !(qty > 0)) continue;
    const n = L.length + 1 - nO;
    const pDate = dateVal(r.date);
    // STRICT_DATE without a completion date: the layer is never consumed (v1.14.19) and checkpoint 09c blocks.
    const rmPC = num(r.pcRM), rmSO = num(r.so), rm = num(r.totalRM);
    // RM split (v1.14.70): PC RM cost + Stock Out allocated + WIP / rework adjustment (direct WIP adj + FG rework carry-in)
    const l = { lid: `PR-${period.replace('-', '')}-${s5t(r.pc)}-${pad(n, 3)}`, src: 'PRODUCTION', sp: period, pc: s5t(r.pc), dt: pDate || 0, mo: s5t(r.sub) || s5t(r.mo), prod, name: s5t(r.name), loc: s5t(r.loc), unit: s5t(r.unit), qty, rm, a622: num(r.t622), a627: num(r.t627), tot: num(r.totalCost), price: num(r.price), prov: 0, cons: '', flag: '', rmPC, rmSO, rmAdj: rm - rmPC - rmSO, splitOK: true };
    if (/NON-POSITIVE/i.test(txt(r.statusText))) l.flag = 'STEP 4 REVIEW: no 622/627 allocated (non-positive contribution)';
    L.push(l); step4Qty += qty; step4Cost += l.tot;
  }
  L.forEach((l, i) => { Object.assign(l, { i: i + 1 }); initLayer(l); });
  // sort: product, layer date, opening first, source order
  const compare = (a,b) => a.prod === b.prod ? layerOrder(a,b) : a.prod < b.prod ? -1 : 1;
  const sorted = L.slice().sort(compare);
  const first = new Map(), last = new Map();
  sorted.forEach((l, pos) => { if (!first.has(l.prod)) first.set(l.prod, pos); last.set(l.prod, pos); });

  // sales lines
  const ovr = new Map(Object.entries(ctx.overrides || {}).map(([k, v]) => [k.toUpperCase(), utxt(v)]));
  const excluded = new Set(Object.entries(ctx.dupDecisions || {}).filter(([, v]) => v === 'EXCLUDE').map(([k]) => k.toUpperCase()));
  const S = []; const keyCount = new Map(); const need = new Map(); const lines = new Map();
  let overridesUsed = 0, reviewLines = 0, sumEligQ = 0, advisory = 0;
  const returnsOn = ctx.returns !== 'LEGACY';
  const sellRate = num(ctx.sellCostRate); // NRV: estimated selling cost as a share of the selling price
  const undated = []; // audit F-05: sales rows whose date cannot be read never silently drop out of COGS
  // v1.11: sales book (Sales Database, TK 511) and returns book (Returns Database, TK 5212 / 5213) are separate inputs.
  // STEP 5.2 runs the sales book only; STEP 5R runs both. Line keys are numbered sales first, so a sales line keeps its key.
  const srcRows = [...(ctx.salesRows || []).map((r, idx) => [r, idx, 'SALES']), ...(ctx.returnRows || []).map((r, idx) => [r, idx, 'RETURNS'])];
  srcRows.forEach(([r, idx, book]) => {
    const d = saleDate(r); // Bill (B/L) date when present, else invoice date (owner decision 02/10/2026)
    if (d === null) { if (utxt(r.product) || num(r.qty) !== 0) undated.push({ book, dbRow: idx + 6, inv: s5t(r.invNo), cust: s5t(r.customer), prod: utxt(r.product), qty: num(r.qty), vnd: num(r.amtVND), rawDate: r.invDate === null || r.invDate === undefined ? '' : String(r.invDate) }); return; }
    if (d < pStart || d > pEnd) return;
    const s = { seq: S.length + 1, book, acc: bookOf(r), date: d, origInv: s5t(r.origInv), prod: utxt(r.product), qty: num(r.qty), dbRow: idx + 6, inv: s5t(r.invNo), cust: s5t(r.customer), name: s5t(r.prodName), usd: num(r.amtUSD), vnd: num(r.amtVND), type: utxt(r.tranType), remark: s5t(r.remark), custItem: s5t(r.custItem), edNo: s5t(r.edNo), provRev: r.provRev === null || r.provRev === undefined || r.provRev === '' ? null : num(r.provRev), def: '', ovr: '', fin: '', fq: 0, rm: 0, c622: 0, c627: 0, tot: 0, provRel: 0, status: '', msg: '' };
    s.key = lineKey(r, d, keyCount);
    if (excluded.has(s.key.toUpperCase())) { s.def = 'NO COGS'; s.msg = 'Confirmed duplicate – excluded from FIFO; '; }
    else if (!s.prod && s.qty !== 0 && !['CREDIT NOTE', 'ADJUSTMENT', 'NON-PRODUCT REVENUE'].includes(s.type)) { s.def = 'REVIEW'; s.msg = 'Quantity without Product Number; '; }
    else if (s.type === 'SALES RETURN') {
      if (s.qty < 0 && returnsOn) s.def = 'RETURN'; // physical return: reverse original COGS and restore FG
      else if (s.qty === 0) { s.def = 'NO COGS'; s.msg = 'Amount-only credit (no quantity) – revenue reduction, no goods returned; '; }
      else { s.def = 'REVIEW'; s.msg = 'SALES RETURN with positive quantity – check the source; '; }
    }
    else if (s.type === 'CREDIT NOTE' || s.type === 'NON-PRODUCT REVENUE') { s.def = 'NO COGS'; s.msg = s.type + ' – financial/revenue transaction, no physical FG movement; '; }
    else if (s.type === 'OTHER' || s.type === 'ADJUSTMENT') { s.def = 'REVIEW'; s.msg = s.type + ' requires explicit accounting treatment; '; }
    else if (s.qty < 0) { s.def = 'REVIEW'; s.msg = 'Negative quantity is not a SALES RETURN; '; }
    else if (!s.prod || s.qty === 0) s.def = 'NO COGS';
    else if (!['NORMAL SALE', 'FOC', 'SAMPLE'].includes(s.type)) { s.def = 'REVIEW'; s.msg = 'Unsupported inventory Transaction Type; '; }
    else if (!first.has(s.prod)) { s.def = 'REVIEW'; s.msg = 'No FG layer for this Product Code; '; }
    else s.def = 'FIFO COGS';
    s.fin = s.def;
    const o = ovr.get(s.key.toUpperCase());
    if (o !== undefined) {
      s.ovr = o;
      if (['FIFO COGS', 'NO COGS', 'REVIEW'].includes(o) || (o === 'RETURN' && returnsOn && s.qty < 0)) {
        s.fin = o; overridesUsed++;
        if (s.fin === 'FIFO COGS' && (s.qty <= 0 || !first.has(s.prod))) { s.fin = 'REVIEW'; s.msg += 'Override FIFO COGS rejected (qty <= 0 or no FG layer); '; }
      }
    }
    if (s.fin === 'NO COGS') s.status = 'NO COGS';
    if (s.fin === 'REVIEW') { s.status = 'REVIEW'; reviewLines++; }
    if (utxt(r.validResult) === 'REVIEW') { s.vmsg = s5t(r.validMsg); if (s.fin === 'FIFO COGS') advisory++; } // audit F-23
    if (s.fin === 'FIFO COGS') {
      need.set(s.prod, (need.get(s.prod) || 0) + s.qty);
      if (!lines.has(s.prod)) lines.set(s.prod, []); lines.get(s.prod).push(s);
      sumEligQ += s.qty;
    }
    S.push(s);
  });

  // STEP 5R — Sales Return is a separate accounting sub-engine.
  const returns = S.filter((s) => s.fin === 'RETURN');
  const returnByProd = RET.groupReturnsByProduct(returns);
  let retQ = 0, retA = 0, retN = 0;
  const originNow = new Map(), returnedNow = new Map();

  // FIFO allocation
  const D = []; let shortProducts = 0; const undatedUsed = new Set();
  // v1.14.50: each shortage behind checkpoint 08 (sale line, consumption, or product) – shown in the STEP 5 checkpoint detail
  const shortList = [];
  const rwByProd = new Map(), rwPlan = [];
  // v1.14.29: FG consumption in STRICT_DATE is an issue event like sales / rework (date order); in MONTHLY it is a pre-pass (below)
  const consByProd = new Map();
  if (mode !== 'MONTHLY' && ctx.register) ctx.register.rows.forEach((r, i) => {
    if (utxt(r.active) !== 'Y' || utxt(r.inputCheck).includes('BLOCK') || !(num(r.issueQty) > TOLQ)) return;
    const isCons = utxt(r.rwStatus) === 'CONSUMPTION', p = utxt(r.fg);
    const bucket = isCons ? consByProd : rwByProd;
    if (!bucket.has(p)) bucket.set(p, []);
    bucket.get(p).push({ i, d: dateVal(r.issueDate) || 0, qty: num(r.issueQty) });
  });
  // MONTHLY split (owner decision 06/10/2026): 'INVOICE' (default) – each invoice line, in date order, takes the oldest
  // remaining layers of the month, so every FIFO take is tied to a month, an invoice and a lot; the month total is the same
  // as the workbook. 'PRORATA' – the workbook's original method (month FIFO total spread over lines by quantity).
  const monthlySplit = ctx.monthlySplit === 'PRORATA' ? 'PRORATA' : 'INVOICE';
  // v1.14.28 — FG consumption (tiêu dùng nội bộ, Nợ 632 / Có 155), MONTHLY: costed FIFO from the layers BEFORE the month's sales COGS
  // (owner priority: stock-out consumption first, then sales COGS). STRICT_DATE: see the event loop in strictProduct.
  const consPlan = [];
  if (mode === 'MONTHLY' && ctx.register) {
    const consRows = ctx.register.rows.map((r, i) => ({ r, i }))
      .filter(({ r }) => utxt(r.active) === 'Y' && utxt(r.rwStatus) === 'CONSUMPTION' && !utxt(r.inputCheck).includes('BLOCK') && num(r.issueQty) > TOLQ)
      .sort((a, b) => (dateVal(a.r.issueDate) || 0) - (dateVal(b.r.issueDate) || 0) || a.i - b.i);
    for (const { r, i } of consRows) {
      const prod = utxt(r.fg), dt = dateVal(r.issueDate) || 0;
      let nd = num(r.issueQty);
      const c = { i, prod, qty: 0, rm: 0, a622: 0, a627: 0, tot: 0, provRel: 0, takes: [], short: 0 };
      if (first.has(prod)) for (let pos = first.get(prod); pos <= last.get(prod) && nd > TOLQ; pos++) {
        const l = sorted[pos]; const avail = l.qty - l.oq;
        if (avail <= TOLQ) continue;
        if (mode === 'STRICT_DATE' && l.dt === 0 && l.src !== 'OPENING') continue; // undated production layer: not used (as for sales)
        if (mode === 'STRICT_DATE' && dt > 0 && l.dt > dt) continue;
        const take = avail <= nd + TOLQ ? avail : nd;
        const d = takeLayer(l, take, D, prod, 0); d.kind = 'CONS';
        c.qty += d.qty; c.rm += d.rm; c.a622 += d.a622; c.a627 += d.a627; c.tot += d.tot; c.provRel -= d.prov; c.takes.push({ lid: l.lid, qty: d.qty });
        nd -= take;
      }
      if (nd > TOLQ) { c.short = nd; shortProducts++; shortList.push({ kind: 'CONS', prod, ref: String(r.rid || r.doc || ''), date: dt, need: num(r.issueQty), fifo: num(r.issueQty) - nd, short: nd, note: 'Tiêu dùng nội bộ FG: không đủ lớp FG' }); }
      consPlan.push(c);
    }
  }
  for (const [prod, list] of lines) {
    if (mode === 'MONTHLY' && monthlySplit === 'INVOICE') {
      const ord = [...list].sort((a, b) => a.date - b.date || a.dbRow - b.dbRow);
      let pos = first.get(prod), short = 0;
      for (const s of ord) {
        let nd = s.qty;
        while (nd > TOLQ && pos <= last.get(prod)) {
          const l = sorted[pos]; const avail = l.qty - l.oq;
          if (avail <= TOLQ) { pos++; continue; }
          const take = avail <= nd + TOLQ ? avail : nd;
          const d = takeLayer(l, take, D, prod, s.seq);
          s.fq += d.qty; s.rm += d.rm; s.c622 += d.a622; s.c627 += d.a627; s.tot += d.tot; s.provRel -= d.prov;
          nd -= take;
        }
        if (nd > TOLQ) shortList.push({ kind: 'SALE', prod, inv: s.inv, cust: s.cust, date: s.date, need: s.qty, fifo: s.fq, short: nd, note: 'Hết lớp FG của tháng (đã dùng cho hoá đơn trước)' });
        if (nd > TOLQ) { short += nd; s.status = 'INSUFFICIENT FG'; s.msg += `Short by ${vbFmt(nd, 4, true)} units (FG of the month used up by earlier invoices); `; } else s.status = 'OK';
      }
      if (short > TOLQ) shortProducts++;
    } else if (mode === 'MONTHLY') {
      let nd = need.get(prod), tq = 0, trm = 0, t622 = 0, t627 = 0, ttot = 0, tpv = 0;
      for (let pos = first.get(prod); pos <= last.get(prod); pos++) {
        if (nd <= TOLQ) break;
        const l = sorted[pos]; const avail = l.qty - l.oq;
        if (avail > TOLQ) {
          const take = avail <= nd + TOLQ ? avail : nd;
          const d = takeLayer(l, take, D, prod, 0);
          tq += d.qty; trm += d.rm; t622 += d.a622; t627 += d.a627; ttot += d.tot; tpv += d.prov;
          nd -= take;
        }
      }
      if (nd > TOLQ) { shortProducts++; shortList.push({ kind: 'PRODUCT', prod, need: need.get(prod), fifo: need.get(prod) - nd, short: nd, note: 'Thiếu FG cho cả kỳ (chế độ PRORATA)' }); }
      let cq = 0, crm = 0, c622 = 0, c627 = 0, ct = 0, cpv = 0;
      list.forEach((s, li) => {
        if (li < list.length - 1) {
          const fr = s.qty / need.get(prod);
          s.fq = tq * fr; s.rm = trm * fr; s.c622 = t622 * fr; s.c627 = t627 * fr; s.tot = ttot * fr; s.provRel = -tpv * fr;
        } else { s.fq = tq - cq; s.rm = trm - crm; s.c622 = t622 - c622; s.c627 = t627 - c627; s.tot = ttot - ct; s.provRel = -tpv - cpv; }
        cq += s.fq; crm += s.rm; c622 += s.c622; c627 += s.c627; ct += s.tot; cpv += s.provRel;
        if (nd > TOLQ) { s.status = 'INSUFFICIENT FG'; s.msg += `Product short by ${vbFmt(nd, 4, true)} units for the period; `; } else s.status = 'OK';
      });
    }
  }
  // STRICT_DATE (owner decision 02/10/2026): sales and FG rework issues of a product run through FIFO in one date order;
  // each event can only use layers dated on/before it. Rework takes are reserved here and booked by runReworkFIFO.
  const RANK = { R: 0, C: 0, S: 1, T: 2 };
  const matches = Object.fromEntries(Object.entries(ctx.returnMatches || {}).map(([k, v]) => [k.toUpperCase(), v]));
  /** Book one return (both modes); failures stay REVIEW so STEP 5R can resolve them. */
  function bookReturn(s, candidates) {
    const result = RET.processReturnEvent({ sale: s, candidates, returnedNow, period, sequence: retN + 1, tol: TOL_QTY, match: matches[s.key.toUpperCase()] || null });
    if (!result.ok) { s.fin = 'RETURN'; s.status = 'REVIEW'; reviewLines++; s.msg += result.message; return null; }
    Object.assign(s, result.salePatch, { returnLid: result.lid });
    s.msg += result.mode === 'MANUAL' ? `Return at ${result.note}; ` : `Return at original COGS of ${result.origin.inv} (${result.origin.period || period})${result.note ? ' – ' + result.note : ''}; `;
    if (result.mode !== 'ORIGIN') reviewLines++;
    retN++; retQ += result.qty; retA += result.amount;
    result.layer.i = sorted.length + 1;
    sorted.push(initLayer(result.layer));
    return result.layer;
  }
  function strictProduct(prod, list) {
    const prodLayers = sorted.filter((l) => l.prod === prod);
    const ret = returnByProd.get(prod) || [];
    const ev = [
      ...list.map((s) => ({ k: 'S', d: s.date, o: s.dbRow, s })),
      ...ret.map((s) => ({ k: 'T', d: s.date, o: s.dbRow, s })),
      ...(rwByProd.get(prod) || []).map((e) => ({ k: 'R', d: e.d, o: e.i, e })),
      ...(consByProd.get(prod) || []).map((e) => ({ k: 'C', d: e.d, o: e.i, e })),
    ].sort((a, b) => a.d - b.d || (a.k === b.k ? a.o - b.o : RANK[a.k] - RANK[b.k])); // same day: rework, then sales, then returns of those sales
    let short = false;
    const currentOrigins = () => [...originNow.values()].filter((o) => o.prod === prod && o.date <= (currentEventDate || Number.MAX_SAFE_INTEGER));
    let currentEventDate = null;
    for (const x of ev) {
      currentEventDate = x.d;
      if (x.k === 'T') {
        const s = x.s;
        const prior = (ctx.priorSales || []).filter((o) => utxt(o.prod) === prod && num(o.fq) > TOLQ && num(o.date) <= s.date);
        const layer = bookReturn(s, [...currentOrigins(), ...prior]);
        if (layer) { prodLayers.push(layer); prodLayers.sort(layerOrder); }
        continue;
      }

      if (x.k === 'C') {
        // FG consumption (tiêu dùng nội bộ): takes FIFO layers dated on/before the issue, booked to 632 / 155 by the totals
        const c = { i: x.e.i, prod, qty: 0, rm: 0, a622: 0, a627: 0, tot: 0, provRel: 0, takes: [], short: 0 };
        let ndc = x.e.qty;
        for (const l of prodLayers) {
          if (ndc <= TOLQ) break;
          const avail = l.qty - l.oq - (l.rq || 0);
          if (avail <= TOLQ) continue;
          if (l.dt === 0 && l.src !== 'OPENING') { undatedUsed.add(l.lid || `${l.pc}|${prod}`); continue; }
          if (!(l.dt <= x.d || l.dt === 0)) continue;
          const take = avail <= ndc + TOLQ ? avail : ndc;
          const d = takeLayer(l, take, D, prod, 0); d.kind = 'CONS';
          c.qty += d.qty; c.rm += d.rm; c.a622 += d.a622; c.a627 += d.a627; c.tot += d.tot; c.provRel -= d.prov; c.takes.push({ lid: l.lid, qty: d.qty });
          ndc -= take;
        }
        if (ndc > TOLQ) { c.short = ndc; short = true; shortList.push({ kind: 'CONS', prod, ref: String((ctx.register.rows[x.e.i] || {}).rid || (ctx.register.rows[x.e.i] || {}).doc || ''), date: x.d, need: x.e.qty, fifo: x.e.qty - ndc, short: ndc, note: 'Tiêu dùng nội bộ FG: không đủ lớp FG ngày ≤ ngày xuất' }); }
        consPlan.push(c);
        continue;
      }

      let nd = x.k === 'S' ? x.s.qty : x.e.qty; const takes = [];
      for (const l of prodLayers) {
        if (nd <= TOLQ) break;
        const avail = l.qty - l.oq - (l.rq || 0);
        if (avail <= TOLQ) continue;
        // v1.14.19 (audit P0-01): STRICT_DATE never consumes a production layer without a completion date –
        // its order against the sale / rework cannot be proven. The layer stays in closing FG and checkpoint 09c BLOCKS.
        if (l.dt === 0 && l.src !== 'OPENING') {
          undatedUsed.add(l.lid || `${l.pc}|${prod}`);
          if (x.k === 'S') x.s.msg += `Production layer ${l.pc || ''} has no completion date – not used (STRICT_DATE); `;
          continue;
        }
        if (!(l.dt <= x.d || l.dt === 0)) continue;
        const take = avail <= nd + TOLQ ? avail : nd;
        if (x.k === 'S') {
          const s = x.s; const d = takeLayer(l, take, D, prod, s.seq);
          s.fq += d.qty; s.rm += d.rm; s.c622 += d.a622; s.c627 += d.a627; s.tot += d.tot; s.provRel -= d.prov;
        } else { l.rq = (l.rq || 0) + take; takes.push({ lid: l.lid, qty: take }); }
        nd -= take;
      }
      if (x.k === 'S') {
        const s = x.s;
        if (nd > TOLQ) shortList.push({ kind: 'SALE', prod, inv: s.inv, cust: s.cust, date: s.date, need: s.qty, fifo: s.fq, short: nd, note: 'Không có lớp FG ngày ≤ ngày hoá đơn' });
        if (nd > TOLQ) { short = true; s.status = 'INSUFFICIENT FG'; s.msg += `Short by ${vbFmt(nd, 4, true)} units (no eligible layer dated on/before invoice); `; }
        else s.status = 'OK';
        if (s.fq > TOLQ && s.inv) RET.mergeOrigin(originNow, { inv: s.inv, cust: s.cust, prod, date: s.date, fq: s.fq, rm: s.rm, c622: s.c622, c627: s.c627, tot: s.tot, provRel: s.provRel, period, returned: 0 });
      } else rwPlan[x.e.i] = { takes, short: nd > TOLQ ? nd : 0 };
    }
    if (short) shortProducts++;
  }
  if (mode === 'MONTHLY') {
    // MONTHLY: returns are booked after the month's FIFO at the original invoice cost; the returned layer stays in closing FG.
    const cur = new Map();
    for (const x of S) if (x.fin === 'FIFO COGS' && x.fq > TOLQ && x.inv) RET.mergeOrigin(cur, { inv: x.inv, cust: x.cust, prod: x.prod, date: x.date, fq: x.fq, rm: x.rm, c622: x.c622, c627: x.c627, tot: x.tot, provRel: x.provRel, period, returned: 0 });
    for (const s of [...returns].sort((a, b) => a.date - b.date || a.dbRow - b.dbRow)) {
      const prior = (ctx.priorSales || []).filter((o) => utxt(o.prod) === s.prod && num(o.fq) > TOLQ && num(o.date) <= s.date);
      bookReturn(s, [...[...cur.values()].filter((o) => o.prod === s.prod && o.date <= s.date), ...prior]);
    }
  } else {
    const products = new Set([...lines.keys(), ...rwByProd.keys(), ...consByProd.keys(), ...returnByProd.keys()]);
    for (const prod of products) strictProduct(prod, lines.get(prod) || []);
    sorted.sort(compare);
  }

  // Sales returns were already processed as chronological inventory events above.

  // outputs
  const fx = num(ctx.fx);
  const price = new Map();
  for (const p of ctx.pmRows || []) if (s5t(p.product) && num(p.finalPrice) > 0) price.set(utxt(p.product), num(p.finalPrice));
  const ledger = [], closing = [], sum = [], prodIx = new Map();
  let nrv = 0, negLayers = 0;
  const T = { openQ: 0, openA: 0, prodQ: 0, prodA: 0, cogsQ: 0, cogsA: 0, closeQ: 0, closeA: 0 };
  const cOpen = [0, 0, 0, 0], cProd = [0, 0, 0, 0], cCogs = [0, 0, 0, 0], cClose = [0, 0, 0, 0];
  sorted.forEach((l, pos) => {
    let remQ = l.qty - l.oq; if (Math.abs(remQ) <= TOLQ) remQ = 0;
    if (remQ < 0) negLayers++;
    const remRm = l.rm - l.orm, rem622 = l.a622 - l.o622, rem627 = l.a627 - l.o627, remTot = l.tot - l.otot;
    l.pos = pos + 1; l.remQ = remQ; l.remTot = remTot;
    ledger.push({ seq: pos + 1, lid: l.lid, source: l.src, srcPeriod: l.sp, pc: l.pc, date: l.dt > 0 ? l.dt : null, mo: l.mo, prod: l.prod, name: l.name, unit: l.unit, qtyIn: l.qty, rm: l.rm, a622: l.a622, a627: l.a627, tot: l.tot, unitCost: l.qty !== 0 ? l.tot / l.qty : null, qtyOut: l.oq, rmOut: l.orm, o622: l.o622, o627: l.o627, totOut: l.otot, remQ, remTot, flag: l.flag, loc: l.loc, price: l.price, prov: l.prov, cons: l.cons, rmPC: l.rmPC, rmSO: l.rmSO, rmAdj: l.rmAdj, splitOK: !!l.splitOK, provOut: num(l.oprov), pcOut: num(l.oPC), soOut: num(l.oSO), adjOut: num(l.oAdj) });
    if (!prodIx.has(l.prod)) { prodIx.set(l.prod, sum.length); sum.push({ prod: l.prod, name: l.name, openQ: null, openA: null, prodQ: null, prodA: null, cogsQ: 0, cogsRM: 0, cogs622: 0, cogs627: 0, cogsA: 0, closeQ: null, closeA: null, eligQ: null, layers: null, status: '', msg: '' }); }
    const k = sum[prodIx.get(l.prod)];
    if (l.src === 'OPENING') {
      k.openQ = num(k.openQ) + l.qty; k.openA = num(k.openA) + l.tot; T.openQ += l.qty; T.openA += l.tot;
      cOpen[0] += l.rm; cOpen[1] += l.a622; cOpen[2] += l.a627; cOpen[3] += l.tot;
    } else if (l.src === 'RETURN') { // a return reduces COGS (net 632) and comes back as a layer
      k.cogsQ -= l.qty; k.cogsRM -= l.rm; k.cogs622 -= l.a622; k.cogs627 -= l.a627; k.cogsA -= l.tot; k.retQ = num(k.retQ) + l.qty; k.retA = num(k.retA) + l.tot;
      T.cogsQ -= l.qty; T.cogsA -= l.tot;
      cCogs[0] -= l.rm; cCogs[1] -= l.a622; cCogs[2] -= l.a627; cCogs[3] -= l.tot;
    } else {
      k.prodQ = num(k.prodQ) + l.qty; k.prodA = num(k.prodA) + l.tot; T.prodQ += l.qty; T.prodA += l.tot;
      cProd[0] += l.rm; cProd[1] += l.a622; cProd[2] += l.a627; cProd[3] += l.tot;
    }
    k.cogsQ += l.oq; k.cogsRM += l.orm; k.cogs622 += l.o622; k.cogs627 += l.o627; k.cogsA += l.otot;
    T.cogsQ += l.oq; T.cogsA += l.otot;
    cCogs[0] += l.orm; cCogs[1] += l.o622; cCogs[2] += l.o627; cCogs[3] += l.otot;
    if (remQ > 0) {
      const c = { period, srcPeriod: l.sp, lid: l.lid, source: l.src, pc: l.pc, date: l.dt > 0 ? l.dt : null, mo: l.mo, prod: l.prod, name: l.name, loc: l.loc, unit: l.unit, qty: remQ, rm: remRm, a622: rem622, a627: rem627, tot: remTot, unitCost: remTot / remQ, price: null, prov: null, cons: l.cons, status: '', msg: '',
        rmPC: num(l.rmPC) - num(l.oPC), rmSO: num(l.rmSO) - num(l.oSO), rmAdj: num(l.rmAdj) - num(l.oAdj), splitOK: !!l.splitOK };
      let px = l.price; if (price.has(l.prod)) px = price.get(l.prod);
      c.price = px;
      let provShare = 0;
      if (l.prov !== 0 || num(l.oprov) !== 0) { provShare = num(l.prov) - num(l.oprov); c.prov = provShare; } // remaining provision of the layer (before this period's NRV test)
      const netUnit = (remTot + provShare) / remQ;
      const nrvUnit = px > 0 && fx > 0 ? px * fx * (1 - sellRate) : 0; // NRV = selling price − estimated selling cost
      // signed (v1.14.70): > 0 add provision, < 0 release provision when NRV recovers
      if (nrvUnit > 0) { c.nrvUnit = nrvUnit; c.provNeed = nrvNeed(remTot, provShare, remQ, nrvUnit); }
      if (px > 0 && fx > 0 && netUnit > nrvUnit + 1) { c.status = 'REVIEW - COST > PRICE'; c.msg = sellRate ? `Unit cost after provision ${vbFmt(netUnit, 0, true)} > NRV ${vbFmt(nrvUnit, 0, true)} VND (price ${vbFmt(px * fx, 0, true)} − ${(sellRate * 100).toFixed(1)}% selling cost); provision needed ${vbFmt(c.provNeed, 0, true)}` : `Unit cost after provision ${vbFmt(netUnit, 0, true)} > price ${vbFmt(px * fx, 0, true)} VND (NRV review)`; nrv++; }
      else c.status = 'OK';
      if (l.flag) c.msg = `${c.msg} ${l.flag}`.trim();
      closing.push(c);
      k.closeQ = num(k.closeQ) + remQ; k.closeA = num(k.closeA) + remTot; k.layers = num(k.layers) + 1;
      T.closeQ += remQ; T.closeA += remTot;
      cClose[0] += remRm; cClose[1] += rem622; cClose[2] += rem627; cClose[3] += remTot;
    }
  });
  for (const [prod, n] of need) {
    if (!prodIx.has(prod)) { prodIx.set(prod, sum.length); sum.push({ prod, name: '', cogsQ: 0, cogsRM: 0, cogs622: 0, cogs627: 0, cogsA: 0 }); }
    sum[prodIx.get(prod)].eligQ = n;
  }
  // consumption is part of cogsQ/cogsA (outflow of the layers) but is not a sale: keep it apart for the sales checks
  for (const c of consPlan) { const k = prodIx.has(c.prod) ? sum[prodIx.get(c.prod)] : null; if (k) { k.consQ = num(k.consQ) + c.qty; k.consA = num(k.consA) + c.tot; } }
  for (const k of sum) {
    if (num(k.eligQ) - (num(k.cogsQ) - num(k.consQ)) > TOLQ) { k.status = 'INSUFFICIENT FG'; k.msg = 'Eligible sales exceed available FG'; }
    else if (num(k.cogsQ) === 0 && num(k.prodQ) === 0) k.status = 'NO MOVEMENT';
    else k.status = 'OK';
    // VBA writes 0 COGS cells only when touched; keep numbers
  }
  let sumLineA = 0;
  const sales = S.map((s) => {
    const o = { seq: s.seq, book: s.book, acc: s.acc, date: s.date, inv: s.inv, cust: s.cust, prod: s.prod, name: s.name, qty: s.qty, usd: s.usd, vnd: s.vnd, type: s.type, remark: s.remark, custItem: s.custItem, edNo: s.edNo, provRev: s.provRev, def: s.def, ovr: s.ovr, fin: s.fin, fq: null, rm: null, c622: null, c627: null, tot: null, unit: null, status: s.status, msg: s.msg, key: s.key, dbRow: s.dbRow, returnLid: s.returnLid || '' };
    if (s.provRel) o.provRel = s.provRel; // provision released by this sale (+) or put back by a return (−) – v1.14.70
    if (s.fin === 'FIFO COGS') { Object.assign(o, { fq: s.fq, rm: s.rm, c622: s.c622, c627: s.c627, tot: s.tot, unit: s.fq !== 0 ? s.tot / s.fq : null }); sumLineA += s.tot; }
    else if (s.fin === 'RETURN' && s.status === 'RETURNED') Object.assign(o, { fq: s.fq, rm: s.rm, c622: s.c622, c627: s.c627, tot: s.tot, unit: s.fq !== 0 ? s.tot / s.fq : null, origInv: s.origInv || s.matchedOrigInv, matchedOrigInv: s.matchedOrigInv, matchMode: s.matchMode, returnLid: s.returnLid });
    if (s.vmsg) o.vmsg = s.vmsg; // v1.14.50: validation warning of the sale line (checkpoint 09b detail)
    return o;
  });
  let sumDetA = 0;
  const consQ = consPlan.reduce((a, c) => a + c.qty, 0), consA = consPlan.reduce((a, c) => a + c.tot, 0);
  const consRM = consPlan.reduce((a, c) => a + c.rm, 0), cons622 = consPlan.reduce((a, c) => a + c.a622, 0), cons627 = consPlan.reduce((a, c) => a + c.a627, 0);
  const detail = D.map((d, k) => {
    sumDetA += d.tot;
    const sl = d.line > 0 ? S[d.line - 1] : null; // sales line of this take (invoice, customer, date) – display only, not a workbook column
    return { inv: sl ? sl.inv : '', cust: sl ? sl.cust : '', saleDate: sl ? sl.date : null, srcPeriod: d.L.sp, seq: k + 1, prod: d.prod, line: d.line > 0 ? d.line : null, kind: d.kind === 'CONS' ? 'CONS' : 'SALE', lid: d.L.lid, source: d.L.src, pc: d.L.pc, date: d.L.dt > 0 ? d.L.dt : null, layerQty: d.L.qty, qty: d.qty, rm: d.rm, a622: d.a622, a627: d.a627, tot: d.tot, prov: d.prov, unit: d.qty !== 0 ? d.tot / d.qty : null, take: Math.abs(d.qty - d.L.qty) <= TOLQ ? 'FULL' : 'PARTIAL', left: d.L.qty - d.L.oq };
  });
  // cogsQ / cogsA include FG consumption (consQ / consA = the part booked to 632 directly, not a sale)
  const totals = { ...T, cogsRM: cCogs[0], cogs622: cCogs[1], cogs627: cCogs[2], eligQ: sumEligQ, layers: closing.length, retQ, retA, nrvProv: closing.reduce((a, c) => a + num(c.provNeed), 0),
    consQ, consA, consRM, cons622, cons627, consLines: consPlan.length, consShort: consPlan.reduce((a, c) => a + c.short, 0),
    // provision released (+) / put back (−) through sales lines (incl. sales returns) and FG consumption (v1.14.70)
    provRelSales: S.reduce((a, s) => a + num(s.provRel), 0), provRelCons: consPlan.reduce((a, c) => a + num(c.provRel), 0) };

  // reconciliation rows 4..16
  let compDiff = 0;
  for (let k = 0; k < 3; k++) compDiff = Math.max(compDiff, Math.abs(cOpen[k] + cProd[k] - cCogs[k] - cClose[k]));
  const rec = {}; let anyBlock = false, anyReview = false;
  const put = (r, expected, result, diff, status, note) => { rec[r] = { expected, result, diff, status, note }; if (status === 'BLOCK' || status === 'CHECK') anyBlock = true; if (status === 'REVIEW') anyReview = true; };
  const putN = (r, e, x, t, note) => put(r, e, x, x - e, Math.abs(x - e) <= t ? 'PASS' : 'CHECK', note);
  const putC = (r, n, fail, note) => put(r, 0, n, n, n === 0 ? 'PASS' : fail, note);
  put(4, 'VALIDATED', openStatus, '', openStatus.startsWith('VALIDATED') ? 'PASS' : 'REVIEW', `Opening layers: ${nO}${openStatus === 'VALIDATED' ? '' : ' · ' + openStatus}`);
  put(5, 'CURRENT & PASS', `${ctx.step4.current} / ${ctx.step4.overall}`, '', 'PASS', 'Gate checked before run');
  putN(6, num(ctx.step4.finalCost), T.prodA, tol, `Production layers: ${L.length - nO}`);
  putN(7, num(ctx.step4.qty), T.prodQ, TOLQ, '');
  putN(8, 0, T.openQ + T.prodQ - T.cogsQ - T.closeQ, TOLQ, '');
  putN(9, 0, T.openA + T.prodA - T.cogsA - T.closeA, tol, '');
  putN(10, 0, compDiff, tol, '');
  putN(11, sumEligQ - retQ, T.cogsQ - consQ, TOLQ, `Mode: ${mode}${retQ ? ` · net of returns ${vbFmt(retQ, 4, true)}` : ''}${consQ ? ` · excl. FG consumption ${vbFmt(consQ, 4, true)}` : ''}`);
  putN(12, sumDetA, sumLineA + consA, tol, `FIFO detail rows: ${D.length}${consQ ? ` (sales + FG consumption ${vbFmt(consQ, 4, true)})` : ''}`);
  putC(13, shortProducts, 'BLOCK', 'See 05_COGS_SUMMARY status INSUFFICIENT FG');
  putC(14, negLayers, 'BLOCK', '');
  putC(15, reviewLines, 'REVIEW', '05_SALES_COGS Final Treatment = REVIEW');
  putC(16, nrv, 'REVIEW', '05_FG_CLOSING status REVIEW - COST > PRICE');
  const returnControl = RET.controls(sales);
  const runResult = anyBlock || returnControl.status === 'BLOCK' ? 'BLOCKED' : anyReview ? 'PASS WITH REVIEW' : 'PASS';
  return {
    period, runAt: nowISO(), mode, tol, runSeconds: Math.round((Date.now() - t0) / 100) / 10, overridesUsed, openLayers: nO, runResult,
    ledger, sales, returnRegister: returnControl.rows, returnControl, detail, closing, summary: sum, totals, rec, sumDetA, sumLineA, step4Qty, step4Cost,
    stats: { monthlySplit: mode === 'MONTHLY' ? monthlySplit : '', lines: S.length, products: need.size, reviewLines, shortProducts, nrv, negLayers, advisory, undatedLayers: undatedUsed.size, returns: retN, sellRate },
    undated,
    shortList: shortList.sort((a, b) => b.short - a.short).slice(0, 2000),
    // internal (dropped before saving): layers for the rework pass
    _sorted: sorted, _rwPlan: mode !== 'MONTHLY' ? rwPlan : null, _consPlan: consPlan,
  };
}
/** 05_SALES_COGS Line Key: Transaction Key (or fallback) + '#' + occurrence within the period. */
function lineKey(r, d, keyCount) {
  let base = s5t(r.txnKey);
  if (!base) base = `${ymd(d)}|${s5t(r.invNo)}|${utxt(r.product)}|${vbFmt(num(r.qty), 4)}|${num(r.amtUSD).toFixed(2)}`;
  const ku = base.toUpperCase(); keyCount.set(ku, (keyCount.get(ku) || 0) + 1);
  return `${base}#${keyCount.get(ku)}`;
}
/**
 * Sales lines of the period that share a Transaction Key (F-03). The sales file has no Invoice Line No., so several genuine
 * lines of one invoice can look identical; each repeat (#2, #3 …) must be confirmed KEEP or EXCLUDE before close.
 */
export function duplicateGroups(salesRows, period) {
  const { start, end } = periodBounds(period);
  const keyCount = new Map(); const groups = new Map();
  (salesRows || []).forEach((r, idx) => {
    const d = saleDate(r); if (d === null || d < start || d > end) return;
    const key = lineKey(r, d, keyCount); const base = key.slice(0, key.lastIndexOf('#')).toUpperCase();
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push({ key, occ: +key.slice(key.lastIndexOf('#') + 1), dbRow: idx + 6, date: d, inv: s5t(r.invNo), cust: s5t(r.customer), prod: utxt(r.product), name: s5t(r.prodName), qty: num(r.qty), usd: num(r.amtUSD), vnd: num(r.amtVND) });
  });
  return [...groups.values()].filter((g) => g.length > 1);
}
const ymd = (serial) => { const { y, m, d } = serialToYMD(serial); return `${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`; };

// ---------------------------------------------------------------- 5B FG REWORK FIFO
export const reworkCount = (register) => (register ? register.rows.filter((r) => r.active === 'Y' || r.active === 'B/F').length : 0);
export const activeReworkCount = (register) => (register ? register.rows.filter((r) => r.active === 'Y' && utxt(r.rwStatus) !== 'CONSUMPTION').length : 0);
/** FG rework source qty (= res.rework.srcQty): Σ issueQty of rework rows. Internal consumption (2B) is excluded – it is costed in STEP 5.2 and never goes through FIFO rework. */
export const reworkSourceQty = (rows) => (rows || []).filter((r) => utxt(r.rwStatus) !== 'CONSUMPTION').reduce((a, r) => a + num(r.issueQty), 0);

/** RW_CountChronologyConflicts — same-product sale of the period dated on/after the rework issue date. */
export function chronologyConflicts(register, salesRows, period) {
  if (!register) return 0;
  const pYM = period.replace('-', ''); let n = 0;
  const S = (salesRows || []).map((r) => ({ prod: ttxt(r.product), qty: num(r.qty), d: saleDate(r) || 0 }));
  for (const r of register.rows) {
    if (utxt(r.active) !== 'Y' || utxt(r.rwStatus) === 'CONSUMPTION') continue;
    const prod = ttxt(r.fg), iss = num(r.issueDate);
    if (!prod || !(iss > 0)) continue;
    for (const s of S) if (s.prod === prod && s.qty > TOL_QTY && s.d >= iss && s.d > 0 && ymOf(s.d) === pYM) n++;
  }
  return n;
}

/** Pre-run gate of STEP5_FGREWORK_Run_FIFO_v1_1. Returns '' or a blocking message. */
export function reworkGate(register, salesRows, period, mode) {
  if (!reworkCount(register)) return '';
  const m = utxt(mode) || 'MONTHLY';
  const active = activeReworkCount(register);
  if (active && m !== 'STRICT_DATE') return `BLOCK - STRICT DATE REQUIRED: có ${active} dòng FG Rework Active. Rework phải chạy STRICT_DATE để không lấy layer FG hoàn thành sau ngày xuất.`;
  return ''; // B/F-only rows may roll without current-period issue; active rework always uses the chronological engine.
}

/**
 * RW_RunMonthlyReworkFIFO + RW_ProcessOpeningRework + RW_RefreshClosingFromLedger + RW_PatchCOGSSummary + RW_PatchStep5Reconciliation.
 * Mutates res (ledger / closing / summary / rec) and register rows (FIFO results). step4Carry = carry-in in Step 4 at the time of the run.
 */
export function runReworkFIFO(res, register, ctx) {
  const { period, opening, salesRows, step4Carry } = ctx;
  const now = nowISO();
  const ledger = res.ledger;
  // events: active Y, input check not BLOCK, qty > tol, stable by issue date
  const ev = register.rows.map((r, i) => ({ r, i })).filter(({ r }) => utxt(r.active) === 'Y' && utxt(r.rwStatus) !== 'CONSUMPTION' && !utxt(r.inputCheck).includes('BLOCK') && num(r.issueQty) > TOL_QTY);
  const evs = ev.map((x) => ({ ...x, d: num(x.r.issueDate) })).sort((a, b) => a.d - b.d || a.i - b.i);
  const plan = res._rwPlan || null; // STRICT_DATE: layer takes reserved in date order by runFIFO
  const ledgerByLid = new Map(ledger.map((l) => [ttxt(l.lid).toUpperCase(), l]));
  const rwf = []; let lateLayers = 0;
  for (const { r, i } of evs) {
    const prod = plan ? utxt(r.fg) : txt(r.fg); let nd = num(r.issueQty);
    let tq = 0, trm = 0, t622 = 0, t627 = 0, tt = 0;
    const book = (l, take) => {
      const remQty = num(l.remQ); const qIn = num(l.qtyIn);
      if (qIn <= TOL_QTY) throw new Error('Invalid FG layer quantity: ' + l.lid);
      const uRM = num(l.rm) / qIn, u622 = num(l.a622) / qIn, u627 = num(l.a627) / qIn, uT = num(l.tot) / qIn;
      l.qtyOut = num(l.qtyOut) + take; l.rmOut = num(l.rmOut) + take * uRM; l.o622 = num(l.o622) + take * u622; l.o627 = num(l.o627) + take * u627; l.totOut = num(l.totOut) + take * uT;
      // provision and the RM split follow the units taken (v1.14.70); the provision taken is not released here (see provision.js)
      l.provOut = num(l.provOut) + take * (num(l.prov) / qIn); l.pcOut = num(l.pcOut) + take * (num(l.rmPC) / qIn); l.soOut = num(l.soOut) + take * (num(l.rmSO) / qIn); l.adjOut = num(l.adjOut) + take * (num(l.rmAdj) / qIn);
      l.remQ = remQty - take; l.remTot = num(l.tot) - num(l.totOut);
      const late = !plan && l.source === 'PRODUCTION' && num(l.date) > 0 && num(r.issueDate) > 0 && num(l.date) > num(r.issueDate);
      if (late) lateLayers++;
      rwf.push({ seq: rwf.length + 1, period: r.period, rid: r.rid, issueDate: r.issueDate, fg: prod, pcNo: r.pcNo, outFG: r.outFG, lid: l.lid, layerSrc: l.source, layerDate: l.date, layerQty: qIn, qty: take, rm: take * uRM, a622: take * u622, a627: take * u627, tot: take * uT, unit: uT, rwStatus: r.rwStatus, fifoStatus: late ? 'REVIEW - LAYER AFTER ISSUE DATE' : 'FIFO OK', mode: plan ? 'STRICT_DATE / CHRONOLOGICAL' : 'MONTHLY / POST-SALES SAFE' });
      tq += take; trm += take * uRM; t622 += take * u622; t627 += take * u627; tt += take * uT;
      nd -= take;
    };
    if (plan) {
      for (const t of (plan[i] && plan[i].takes) || []) { const l = ledgerByLid.get(ttxt(t.lid).toUpperCase()); if (l) book(l, t.qty); }
    } else {
      for (const l of ledger) {
        if (nd <= TOL_QTY) break;
        if (l.prod !== prod) continue;
        const remQty = num(l.remQ);
        if (!(remQty > TOL_QTY)) continue;
        book(l, Math.min(nd, remQty));
      }
    }
    const fs = nd > TOL_QTY ? (plan ? 'BLOCK - INSUFFICIENT FG AT ISSUE DATE' : 'BLOCK - INSUFFICIENT FG') : 'PASS';
    r.fifoStatus = fs; r.fifoQty = tq; r.fifoCost = tt;
    Object.assign(r, rwAllocate(r, tt, fs === 'PASS'));
    r._comp = { rm: trm, a622: t622, a627: t627 };
    r.lastFifoRun = now;
  }
  // v1.14.28: FG consumption rows – costed in STEP 5.2 (runFIFO pre-pass, booked Nợ 632 / Có 155); nothing goes to rework WIP
  const consByRow = new Map((res._consPlan || []).map((c) => [c.i, c]));
  const consRowsReg = register.rows.map((r, i) => ({ r, i })).filter(({ r }) => utxt(r.rwStatus) === 'CONSUMPTION' && utxt(r.active) === 'Y');
  for (const { r, i } of consRowsReg) {
    const c = consByRow.get(i);
    if (!c) { r.fifoStatus = 'NOT COSTED - RUN STEP 5.2'; r.fifoQty = 0; r.fifoCost = 0; }
    else { r.fifoStatus = c.short > TOL_QTY ? (res.mode === 'STRICT_DATE' ? 'BLOCK - INSUFFICIENT FG AT ISSUE DATE' : 'BLOCK - INSUFFICIENT FG') : 'PASS'; r.fifoQty = c.qty; r.fifoCost = c.tot; }
    Object.assign(r, rwAllocate(r, num(r.fifoCost), r.fifoStatus === 'PASS'));
    r.lastFifoRun = now;
  }
  // RW_ProcessOpeningRework
  for (const r of register.rows) {
    if (utxt(r.active) !== 'B/F') continue;
    const cost = num(r.bfCost);
    r.fifoStatus = 'OPENING B/F'; r.fifoQty = 0; r.fifoCost = 0;
    Object.assign(r, rwAllocate(r, cost, true));
    r.lastFifoRun = now;
  }
  // RW_RefreshClosingFromLedger
  const byLid = new Map(); for (const l of ledger) if (ttxt(l.lid)) byLid.set(ttxt(l.lid).toUpperCase(), l);
  const closing = []; let nrv = 0;
  for (const c of res.closing) {
    const lid = ttxt(c.lid); if (!lid) continue;
    const oldQty = num(c.qty);
    const l = byLid.get(lid.toUpperCase());
    if (l) {
      const remQty = num(l.remQ);
      if (remQty <= TOL_QTY) continue;
      if (Math.abs(remQty - oldQty) > TOL_QTY) {
        c.qty = remQty; c.rm = num(l.rm) - num(l.rmOut); c.a622 = num(l.a622) - num(l.o622); c.a627 = num(l.a627) - num(l.o627); c.tot = num(l.tot) - num(l.totOut);
        c.unitCost = num(c.tot) / remQty;
        c.rmPC = num(l.rmPC) - num(l.pcOut); c.rmSO = num(l.rmSO) - num(l.soOut); c.rmAdj = num(l.rmAdj) - num(l.adjOut);
        if (num(c.prov) !== 0 || num(l.provOut) !== 0) c.prov = num(l.prov) - num(l.provOut);
      }
    }
    if (utxt(c.status) === 'REVIEW - COST > PRICE') nrv++;
    closing.push(c);
  }
  // Rework returned unchanged to FG stock (owner request 06/10/2026): a new FG layer at the rework carrying cost (Dr 155 / Cr 154)
  const RF = { q: 0, rm: 0, a622: 0, a627: 0, tot: 0, rows: 0 };
  const rfByProd = new Map();
  for (const r of register.rows) {
    const amt = num(r.returnedFG); if (!(amt > TOL_AMT)) continue;
    const q = utxt(r.active) === 'B/F' ? num(r.bfQty) : num(r.fifoQty); if (!(q > TOL_QTY)) continue;
    const c = r._comp && Math.abs(r._comp.rm + r._comp.a622 + r._comp.a627 - amt) <= TOL_AMT ? r._comp : { rm: amt, a622: 0, a627: 0 };
    const prod = utxt(r.fg); const dt = dateVal(r.compDate) || dateVal(r.issueDate) || 0;
    const lid = `RWR-${period.replace('-', '')}-${ttxt(r.rid).replace(/[^A-Za-z0-9]/g, '').slice(-20)}`;
    const layer = { period, srcPeriod: period, lid, source: 'REWORK RETURN', pc: ttxt(r.doc), date: dt || null, mo: '', prod, name: ttxt(r.fgName), loc: ttxt(r.loc), unit: ttxt(r.uom), qty: q, rm: c.rm, a622: c.a622, a627: c.a627, tot: amt, unitCost: amt / q, price: null, prov: 0, cons: '', status: 'OK', msg: `Rework trả về kho: ${ttxt(r.rid)}` };
    closing.push(layer);
    ledger.push({ seq: ledger.length + 1, lid, source: 'REWORK RETURN', srcPeriod: period, pc: layer.pc, date: layer.date, mo: '', prod, name: layer.name, unit: layer.unit, qtyIn: q, rm: c.rm, a622: c.a622, a627: c.a627, tot: amt, unitCost: amt / q, qtyOut: 0, rmOut: 0, o622: 0, o627: 0, totOut: 0, remQ: q, remTot: amt, flag: layer.msg });
    RF.q += q; RF.rm += c.rm; RF.a622 += c.a622; RF.a627 += c.a627; RF.tot += amt; RF.rows++;
    const pr = rfByProd.get(prod) || { q: 0, a: 0, name: layer.name }; pr.q += q; pr.a += amt; rfByProd.set(prod, pr);
  }
  for (const r of register.rows) delete r._comp;
  // NRV after rework: layers that changed quantity need their provision proposal recomputed
  for (const c of closing) if (num(c.nrvUnit) > 0 && num(c.qty) > TOL_QTY) c.provNeed = nrvNeed(num(c.tot), num(c.prov), num(c.qty), num(c.nrvUnit));
  res.totals.nrvProv = closing.reduce((a, c) => a + num(c.provNeed), 0);
  res.closing = closing;
  res.totals.layers = closing.length; res.totals.closeQ = closing.reduce((a, c) => a + num(c.qty), 0); res.totals.closeA = closing.reduce((a, c) => a + num(c.tot), 0);
  res.rec[16] = { ...res.rec[16], result: nrv, diff: nrv - num(res.rec[16].expected), status: nrv === 0 ? 'PASS' : 'REVIEW' };
  // RW_PatchCOGSSummary
  const dict = () => new Map();
  const dq = dict(), drm = dict(), d622 = dict(), d627 = dict(), dt = dict(), cq = dict(), ca = dict(), cl = dict();
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
  for (const f of rwf) { const p = ttxt(f.fg).toUpperCase(); if (!p) continue; add(dq, p, f.qty); add(drm, p, f.rm); add(d622, p, f.a622); add(d627, p, f.a627); add(dt, p, f.tot); }
  for (const c of closing) { const p = ttxt(c.prod).toUpperCase(); if (!p) continue; add(cq, p, num(c.qty)); add(ca, p, num(c.tot)); add(cl, p, 1); }
  const g = (m, k) => m.get(k) || 0;
  for (const [p, v] of rfByProd) if (!res.summary.some((k) => ttxt(k.prod).toUpperCase() === p)) res.summary.push({ prod: p, name: v.name, openQ: null, openA: null, prodQ: null, prodA: null, cogsQ: 0, cogsRM: 0, cogs622: 0, cogs627: 0, cogsA: 0, closeQ: null, closeA: null, eligQ: null, layers: null, status: 'OK', msg: 'Rework trả về kho' });
  const RT = { q: 0, rm: 0, a622: 0, a627: 0, tot: 0 };
  for (const k of res.summary) {
    const p = ttxt(k.prod).toUpperCase(); if (!p) continue;
    k.rwQ = g(dq, p); k.rwRM = g(drm, p); k.rw622 = g(d622, p); k.rw627 = g(d627, p); k.rwTot = g(dt, p);
    k.closeQ = g(cq, p); k.closeA = g(ca, p); k.layers = g(cl, p);
    const rf = rfByProd.get(p) || { q: 0, a: 0 }; k.rfQ = rf.q; k.rfA = rf.a;
    const qd = num(k.openQ) + num(k.prodQ) - num(k.cogsQ) - k.rwQ + rf.q - k.closeQ;
    const ad = num(k.openA) + num(k.prodA) - num(k.cogsA) - k.rwTot + rf.a - k.closeA;
    k.rollStatus = Math.abs(qd) <= TOL_QTY && Math.abs(ad) <= TOL_AMT ? 'PASS' : 'CHECK';
    RT.q += k.rwQ; RT.rm += k.rwRM; RT.a622 += k.rw622; RT.a627 += k.rw627; RT.tot += k.rwTot;
  }
  res.totals.closeQ = res.summary.reduce((a, k) => a + num(k.closeQ), 0);
  res.totals.closeA = res.summary.reduce((a, k) => a + num(k.closeA), 0);
  res.totals.layers = res.summary.reduce((a, k) => a + num(k.layers), 0);
  Object.assign(res.totals, { rwQ: RT.q, rwRM: RT.rm, rw622: RT.a622, rw627: RT.a627, rwTot: RT.tot });
  // RW_PatchStep5Reconciliation
  const T = res.totals;
  const st = (d, t) => (Math.abs(d) <= t ? 'PASS' : 'CHECK');
  const q8 = T.openQ + T.prodQ - T.cogsQ - RT.q + RF.q - T.closeQ;
  res.rec[8] = { expected: 0, result: q8, diff: q8, status: st(q8, TOL_QTY), note: 'Opening + Production - Sales COGS - FG Rework - Closing' + (RF.rows ? ' + Rework returned to FG' : '') };
  const a9 = T.openA + T.prodA - T.cogsA - RT.tot + RF.tot - T.closeA;
  res.rec[9] = { expected: 0, result: a9, diff: a9, status: st(a9, TOL_AMT), note: 'Opening + Production - Sales COGS - FG Rework - Closing' + (RF.rows ? ' + Rework returned to FG' : '') };
  const sumOf = (rows, f) => rows.reduce((a, r) => a + num(r[f]), 0);
  const openRows = (opening && opening.rows || []).filter((r) => ttxt(r.lid));
  const prodRows = ledger.filter((l) => l.source === 'PRODUCTION');
  const CS = [res.totals.consRM || 0, res.totals.cons622 || 0, res.totals.cons627 || 0];
  const comp = ['rm', 'a622', 'a627'].map((f, i) => sumOf(openRows, f) + sumOf(prodRows, f) - sumOf(res.sales, ['rm', 'c622', 'c627'][i]) - CS[i] - [RT.rm, RT.a622, RT.a627][i] + [RF.rm, RF.a622, RF.a627][i] - sumOf(closing, f));
  const cd = Math.max(...comp.map(Math.abs));
  res.rec[10] = { expected: 0, result: cd, diff: cd, status: cd <= TOL_AMT ? 'PASS' : 'CHECK', note: 'Max abs component diff after subtracting Rework RM / 622 / 627' };
  // Batch 8
  const regRows = register.rows;
  const rwRows = regRows.filter((r) => utxt(r.rwStatus) !== 'CONSUMPTION'), consRegRows = regRows.filter((r) => utxt(r.rwStatus) === 'CONSUMPTION');
  const srcQty = reworkSourceQty(regRows), erpRef = sumOf(rwRows, 'erpRef');
  const consCost = sumOf(consRegRows.filter((r) => utxt(r.active) === 'Y'), 'fifoCost');
  const completed = sumOf(regRows, 'carryIn'), openWIP = sumOf(regRows, 'closingWIP');
  const writeOff = sumOf(regRows, 'writeOff'), returnedFG = sumOf(regRows, 'returnedFG'), out = writeOff + returnedFG;
  const bfCost = regRows.filter((r) => r.active === 'B/F').reduce((a, r) => a + num(r.bfCost), 0);
  const conflicts = chronologyConflicts(register, salesRows, period);
  const b8 = [
    { label: 'FG Rework source qty', expected: srcQty, result: RT.q, diff: RT.q - srcQty, status: st(RT.q - srcQty, TOL_QTY) },
    { label: 'FG Rework FIFO cost', expected: RT.tot, result: RT.rm + RT.a622 + RT.a627, diff: RT.rm + RT.a622 + RT.a627 - RT.tot, status: st(RT.rm + RT.a622 + RT.a627 - RT.tot, TOL_AMT) },
    { label: 'Completed Rework carry-in', expected: completed, result: num(step4Carry), diff: num(step4Carry) - completed, status: st(num(step4Carry) - completed, TOL_AMT), note: 'Completed NORMAL Rework FIFO cost posted to target Rework PC' },
    { label: 'Closing Rework WIP', expected: bfCost + RT.tot - completed - out, result: openWIP, diff: openWIP - (bfCost + RT.tot - completed - out), status: st(openWIP - (bfCost + RT.tot - completed - out), TOL_AMT), note: 'B/F Rework WIP + FIFO transfer - Completed carry-in' + (out ? ' - Returned to FG - Written off' : '') + ' = Closing Rework WIP (outside FG Closing)' },
    { label: 'ERP Stock Out reference amount', expected: erpRef, result: RT.tot, diff: RT.tot - erpRef, status: 'INFO', note: 'Informational difference only. FIFO cost is used for inventory valuation.' },
    { label: 'FG consumption FIFO cost (Nợ 632 / Có 155)', expected: consCost, result: num(res.totals.consA), diff: num(res.totals.consA) - consCost, status: st(num(res.totals.consA) - consCost, TOL_AMT), note: 'Register consumption rows = layers taken in STEP 5.2 before sales COGS' },
    { label: 'Chronology safety', expected: 0, result: plan ? 0 : conflicts, diff: plan ? 0 : conflicts, status: plan || conflicts === 0 ? 'PASS' : 'BLOCK', note: plan ? `STRICT_DATE: ${conflicts} same-product sales on/after an issue date handled in date order` : '' },
    ...(plan ? [] : [{ label: 'Rework layers dated after issue date', expected: 0, result: lateLayers, diff: lateLayers, status: lateLayers ? 'REVIEW' : 'PASS', note: 'MONTHLY takes the oldest layer left after sales; use STRICT_DATE for issue-date FIFO' }]),
  ];
  const gate8 = b8.some((r) => r.status === 'CHECK' || r.status === 'BLOCK') ? 'CHECK' : 'PASS';
  const fifoQty = sumOf(rwf, 'qty'), fifoCost = sumOf(rwf, 'tot');
  const rollDiff = bfCost + fifoCost - completed - out - openWIP;
  const fgRows = activeReworkCount(register);
  const control = [
    { label: 'FG Source Rows', value: fgRows, note: '', status: fgRows > 0 ? 'INFO' : 'PASS' },
    { label: 'FG Source Qty', value: srcQty, note: '', status: Math.abs(srcQty - fifoQty) <= TOL_QTY ? 'PASS' : 'CHECK' },
    { label: 'FG Consumption (tiêu dùng nội bộ) cost', value: num(res.totals.consA), note: 'Nợ 632 / Có 155 – costed before sales COGS', status: 'INFO' },
    { label: 'ERP Stock Out Amount Ref', value: erpRef, note: 'Memo only - not valuation basis', status: 'INFO' },
    { label: 'FIFO Transfer Qty', value: fifoQty, note: '', status: Math.abs(srcQty - fifoQty) <= TOL_QTY ? 'PASS' : 'CHECK' },
    { label: 'FIFO Transfer Cost', value: fifoCost, note: 'Authoritative FG carrying cost', status: fifoCost > 0 || srcQty === 0 ? 'PASS' : 'CHECK' },
    { label: 'Closing Rework WIP', value: openWIP, note: 'Remains outside FG Closing', status: 'INFO' },
    { label: 'Completed Carry-In', value: completed, note: 'Mapped to completed NORMAL Rework PC', status: 'INFO' },
    { label: 'Chronology Conflicts', value: conflicts, note: plan ? 'STRICT_DATE – handled in date order' : 'Must be zero in MONTHLY mode', status: plan || conflicts === 0 ? 'PASS' : 'BLOCK' },
    { label: 'Opening Rework WIP (B/F)', value: bfCost, note: 'From the previous closed period', status: 'INFO' },
    { label: 'Rework WIP Roll-forward Diff', value: rollDiff, note: 'B/F + FIFO Transfer - Completed - Closing = 0', status: Math.abs(rollDiff) <= TOL_AMT ? 'PASS' : 'CHECK' },
  ];
  // write-off by expense account (default 632) – Dr 632 / 811 … Cr 154
  const woByAcc = {}; for (const r of regRows) if (num(r.writeOff) > TOL_AMT) { const a = ttxt(r.woAccount) || '632'; woByAcc[a] = num(woByAcc[a]) + num(r.writeOff); }
  res.rework = { rows: rwf, batch8: b8, gate8, control, runAt: now, srcQty, fifoQty, fifoCost, completed, openWIP, bfCost, erpRef, writeOff, returnedFG, woByAcc, rfQty: RF.q, conflicts: plan ? 0 : conflicts, rawConflicts: conflicts, lateLayers, mode: plan ? 'STRICT_DATE' : 'MONTHLY',
    consQty: num(res.totals.consQ), consCost: num(res.totals.consA), consRows: consRegRows.filter((r) => utxt(r.active) === 'Y').length };
  return res;
}

/** Carry-in per Rework PC|Output FG from the register (what Step 4 picks up). */
export function carryTotal(register) {
  let t = 0;
  for (const r of (register && register.rows) || []) {
    if (utxt(r.rwType) === 'NORMAL' && utxt(r.rwStatus) === 'COMPLETED' && ttxt(r.pcNo)) {
      const fs = utxt(r.fifoStatus);
      if (fs === 'PASS' || (fs === 'OPENING B/F' && utxt(r.inputCheck) === 'PASS')) t += num(r.carryIn);
    }
  }
  return t;
}

/** Strip internals before persisting. */
export function finalizeRun(res) { delete res._sorted; delete res._rwPlan; delete res._consPlan; return res; }

// ---------------------------------------------------------------- 05_FG_ROLLFORWARD
export function buildRollforward(res, opening, prevItems) {
  const idx = new Map(); const items = [];
  const addItem = (code, name, unit) => {
    code = ttxt(code).toUpperCase(); if (!code) return;
    if (idx.has(code)) { const k = items[idx.get(code)]; if (!k.name) k.name = name; if (!k.unit) k.unit = unit; return; }
    idx.set(code, items.length); items.push({ code, name, unit });
  };
  for (const it of prevItems || []) addItem(it.code, ttxt(it.name), ttxt(it.unit));
  for (const r of (opening && opening.rows) || []) addItem(r.prod, ttxt(r.name), ttxt(r.unit));
  for (const l of res.ledger) addItem(l.prod, ttxt(l.name), ttxt(l.unit));
  for (const s of res.sales) if (s.fin === 'FIFO COGS') addItem(s.prod, ttxt(s.name), '');
  const S = (rows, f, pred) => { const m = new Map(); for (const r of rows) if (pred(r)) { const k = ttxt(r.prod).toUpperCase(); m.set(k, (m.get(k) || 0) + num(r[f])); } return m; };
  const oq = S(res.ledger, 'qtyIn', (l) => l.source === 'OPENING'), oa = S(res.ledger, 'tot', (l) => l.source === 'OPENING');
  const iq = S(res.ledger, 'qtyIn', (l) => l.source === 'PRODUCTION' || l.source === 'REWORK RETURN'), ia = S(res.ledger, 'tot', (l) => l.source === 'PRODUCTION' || l.source === 'REWORK RETURN');
  const sq = S(res.sales, 'fq', (s) => s.fin === 'FIFO COGS' || s.fin === 'RETURN'), sa = S(res.sales, 'tot', (s) => s.fin === 'FIFO COGS' || s.fin === 'RETURN');
  const rq = S(res.ledger, 'remQ', () => true), ra = S(res.ledger, 'remTot', () => true);
  const g = (m, k) => m.get(k) || 0;
  const rows = items.map((it) => {
    const k = it.code;
    const r = { code: it.code, name: it.name, unit: it.unit, openQ: g(oq, k), openA: g(oa, k), inQ: g(iq, k), inA: g(ia, k), outQ: g(sq, k), outA: g(sa, k) };
    r.balQ = r.openQ + r.inQ - r.outQ; r.balA = r.openA + r.inA - r.outA; r.chkQ = r.balQ - g(rq, k); r.chkA = r.balA - g(ra, k);
    return r;
  });
  const tot = Object.fromEntries(['openQ', 'openA', 'inQ', 'inA', 'outQ', 'outA', 'balQ', 'balA', 'chkQ', 'chkA'].map((f) => [f, rows.reduce((a, r) => a + r[f], 0)]));
  return { items: items.map(({ code, name, unit }) => ({ code, name, unit })), rows, total: tot };
}

// ---------------------------------------------------------------- FG HISTORY
export function buildHistory(res, prevRows, ctx) {
  const { period, opening, caRows } = ctx;
  const led = new Map(); for (const l of res.ledger) if (ttxt(l.lid)) led.set(ttxt(l.lid).toUpperCase(), l);
  const op = new Map(); for (const r of (opening && opening.rows) || []) if (ttxt(r.lid)) op.set(ttxt(r.lid).toUpperCase(), r);
  const ca = new Map(); let seq = 0;
  for (const r of productionLayers(caRows || [])) if (ttxt(r.pc) && utxt(r.prod) && num(r.qty)>0)
    ca.set(utxt('PR-' + period.replace('-', '') + '-' + s5t(r.pc) + '-' + pad(++seq,3)), r);
  const keep = [];
  for (const h of prevRows || []) {
    const s = utxt(h.hStatus), ap = ttxt(h.archive);
    if (s === 'HISTORICAL SOLD') keep.push({ ...h });
    else if (s === 'CURRENT COGS' && ap && ap !== period) keep.push({ ...h, hStatus: 'HISTORICAL SOLD', archive: '<=' + ap });
  }
  const costMonth = +period.replace('-', '');
  const out = []; let nCOGS = 0, nClose = 0;
  for (const d of res.detail) {
    const lid = ttxt(d.lid), qty = num(d.qty);
    if (!lid || qty === 0) continue;
    nCOGS++;
    const h = Object.fromEntries(HIST_FIELDS.map((f) => [f, null]));
    Object.assign(h, { pc: ttxt(d.pc), date: d.date, prod: ttxt(d.prod), qty, rmSrc: num(d.rm), rmST: 0, tot: num(d.tot), rm: num(d.rm), a622: num(d.a622), a627: num(d.a627), costMonth, provUSD: 0, pl7: 0, provVND: 0, net: num(d.tot), hStatus: 'CURRENT COGS', archive: period, lid, source: ttxt(d.source) });
    const l = led.get(lid.toUpperCase());
    if (l) { h.mo = ttxt(l.mo); h.name = ttxt(l.name); h.unit = ttxt(l.unit); h.srcPeriod = ttxt(l.srcPeriod); }
    let price = 0, prov = 0, cons = 0;
    const o = op.get(lid.toUpperCase());
    if (o) { h.loc = ttxt(o.loc); price = num(o.price); prov = num(o.prov); cons = num(o.cons); }
    else {
      const c = ca.get(utxt(lid));
      if (c) { if (!ttxt(h.name)) h.name = ttxt(c.name); h.loc = ttxt(c.loc); if (!ttxt(h.unit)) h.unit = ttxt(c.unit); price = num(c.price); }
    }
    h.price = price; h.provVND = prov; h.net = num(d.tot) - prov; h.cons = cons;
    out.push(h);
  }
  // STEP 5R supplies the negative COGS history events for physical returns.
  const retHist = RET.historyRows(res.sales, period, costMonth);
  nCOGS += retHist.length;
  out.push(...retHist);
  for (const c of res.closing) {
    if (!ttxt(c.lid)) continue;
    nClose++;
    const tot = num(c.tot), prov = num(c.prov), cons = num(c.cons);
    out.push({ pc: c.pc, date: c.date, mo: c.mo, prod: c.prod, name: c.name, loc: c.loc, unit: c.unit, qty: c.qty, rmSrc: c.rm, rmST: 0, tot, rm: c.rm, a622: c.a622, a627: c.a627, price: c.price, costMonth: null, provUSD: 0, pl7: 0, srcPeriod: c.srcPeriod, provVND: prov, net: tot - prov, cons, hStatus: 'CLOSING FG', archive: period, lid: c.lid, source: c.source });
  }
  const rows = [...out, ...keep];
  if (!rows.length) throw new Error('Không có dòng FG History để tạo.');
  return { through: period, builtAt: nowISO(), rows, nKeep: keep.length, nCOGS, nClose };
}

/** 05_FG_HISTORY AA2:AH9 archive control. */
export function historyGate(hist, res, period) {
  if (!hist) return { gate: 'NOT RUN', rows: [] };
  const cur = (s) => hist.rows.filter((h) => h.hStatus === s && h.archive === period);
  const sum = (rows, f) => rows.reduce((a, r) => a + num(r[f]), 0);
  const cogs = cur('CURRENT COGS'), cl = cur('CLOSING FG');
  const T = res ? res.totals : {};
  const retHistN = res ? RET.historyCount(res.sales) : 0;
  const exp8 = res ? res.detail.filter((d) => ttxt(d.lid)).length + retHistN + res.closing.length : 0;
  const rows = [
    { label: 'History COGS Qty', hist: sum(cogs, 'qty'), step5: num(T.cogsQ) },
    { label: 'History COGS Amount', hist: sum(cogs, 'tot'), step5: num(T.cogsA) },
    { label: 'History Closing Qty', hist: sum(cl, 'qty'), step5: num(T.closeQ) },
    { label: 'History Closing Amount', hist: sum(cl, 'tot'), step5: num(T.closeA) },
    { label: 'Current Archive Rows', hist: cogs.length + cl.length, step5: exp8 },
  ].map((r) => ({ ...r, diff: r.hist - r.step5 }));
  const tols = [TOL_QTY, 1, TOL_QTY, 1, TOL_QTY];
  const gate = hist.through !== period ? 'OUTDATED' : rows.every((r, i) => Math.abs(r.diff) <= tols[i]) ? 'PASS' : 'REVIEW';
  return { gate, rows, prior: hist.rows.filter((h) => h.hStatus === 'HISTORICAL SOLD').length, curCOGS: cogs.length, curClose: cl.length };
}

// ---------------------------------------------------------------- 05_RECONCILIATION rows 17..60 + month close
/**
 * x = { period, res, freshness ('CURRENT' | 'OUTDATED' | 'NOT RUN'), hist, histGate, gl, fl (Step 4 final), s4, gate6 }
 */
export function step5Recon(x) {
  const { period, res } = x;
  const R = {};
  if (!res) return { rows: R, e17: 'NOT RUN', e18: 'NOT RUN', closeGate: 'BLOCK', finalStatus: 'NOT READY', batch7: 'CHECK' };
  const L4 = res.tol || 1;
  const c17 = x.freshness;
  const e17 = c17 === 'CURRENT' ? 'PASS' : c17 === 'NOT RUN' ? 'NOT RUN' : 'OUTDATED - RERUN STEP 5';
  // YTD 622 / 627 vs GL (review only)
  const y = +period.slice(0, 4);
  const yStart = (Date.UTC(y, 0, 1) - Date.UTC(1899, 11, 30)) / 86400000; const { end } = periodBounds(period);
  const histRows = x.hist ? x.hist.rows : [];
  const inY = (h) => { const d = num(h.date); return d >= yStart && d <= end; };
  const c20 = histRows.filter(inY).reduce((a, h) => a + num(h.a622), 0), c21 = histRows.filter(inY).reduce((a, h) => a + num(h.a627), 0);
  const through = x.hist ? x.hist.through : '';
  const b20 = x.gl && x.gl.ytd622 !== null && x.gl.ytd622 !== undefined && x.gl.ytd622 !== '' ? num(x.gl.ytd622) : '';
  const b21 = x.gl && x.gl.ytd627 !== null && x.gl.ytd627 !== undefined && x.gl.ytd627 !== '' ? num(x.gl.ytd627) : '';
  const ytdSt = (b, c) => (through !== period ? 'REVIEW - HISTORY OUTDATED' : b === '' ? 'REVIEW - INPUT YTD GL' : Math.abs(c - b) <= L4 ? 'PASS' : 'REVIEW');
  R[20] = { label: 'YTD 622 production history vs GL', expected: b20, result: c20, diff: b20 === '' ? '' : c20 - b20, status: ytdSt(b20, c20), note: 'Lũy kế 622 theo FG History vs GL lũy kế (FAST)' };
  R[21] = { label: 'YTD 627 production history vs GL', expected: b21, result: c21, diff: b21 === '' ? '' : c21 - b21, status: ytdSt(b21, c21), note: 'Lũy kế 627 theo FG History vs GL lũy kế (FAST)' };
  const c22 = b20 === '' || b21 === '' ? 'INPUT REQUIRED' : Math.max(Math.abs(c20 - b20), Math.abs(c21 - b21));
  R[22] = { label: 'YTD 622/627 vs GL overall', expected: 0, result: c22, diff: '', status: through !== period ? 'REVIEW' : c22 === 'INPUT REQUIRED' ? 'REVIEW' : c22 <= L4 ? 'PASS' : 'REVIEW', note: 'Chỉ review. Nhập 622/627 lũy kế năm ở màn hình 4.2.' };
  // reporting adjustments (not used on the web): all zero → PASS
  for (const [r, l] of [[24, 'COGS adjustment validation errors'], [25, 'Adjusted reporting COGS'], [26, 'COGS adjustment allocation'], [27, 'Adjustment component allocation'], [28, 'Company net reporting adjustment']]) R[r] = { label: l, expected: r === 25 ? res.totals.cogsA : 0, result: 0, diff: 0, status: 'PASS', note: 'Không có điều chỉnh COGS báo cáo' };
  const rowsRec = res.rec;
  const E = (r) => (rowsRec[r] ? rowsRec[r].status : R[r] ? R[r].status : '');
  const I12 = res.runResult;
  const e18 = e17 !== 'PASS' ? e17 : !I12 ? 'NOT RUN' : (I12 === 'PASS WITH REVIEW' || E(22).startsWith('REVIEW') || [24, 26, 27, 28].some((r) => R[r].status === 'REVIEW') || R[25].status === 'REVIEW') ? 'PASS WITH REVIEW' : I12;
  // history / roll-forward controls
  const hg = x.histGate || { gate: 'NOT RUN', rows: [] };
  const hv = (i) => (hg.rows[i] ? hg.rows[i].hist : 0);
  const T = res.totals;
  R[31] = { label: 'FG History period', expected: period, result: through, diff: through === period ? 0 : 1, status: through === period ? 'PASS' : 'REVIEW', note: 'History Through phải bằng kỳ báo cáo' };
  R[32] = { label: 'FG History COGS qty', expected: T.cogsQ, result: hv(0), diff: hv(0) - T.cogsQ, status: Math.abs(hv(0) - T.cogsQ) <= 0.000001 ? 'PASS' : 'REVIEW', note: '' };
  R[33] = { label: 'FG History COGS amount', expected: T.cogsA, result: hv(1), diff: hv(1) - T.cogsA, status: Math.abs(hv(1) - T.cogsA) <= L4 ? 'PASS' : 'REVIEW', note: '' };
  R[34] = { label: 'FG History closing qty', expected: T.closeQ, result: hv(2), diff: hv(2) - T.closeQ, status: Math.abs(hv(2) - T.closeQ) <= 0.000001 ? 'PASS' : 'REVIEW', note: '' };
  R[35] = { label: 'FG History closing amount', expected: T.closeA, result: hv(3), diff: hv(3) - T.closeA, status: Math.abs(hv(3) - T.closeA) <= L4 ? 'PASS' : 'REVIEW', note: '' };
  const exp36 = res.detail.filter((d) => ttxt(d.lid)).length + RET.historyCount(res.sales) + res.closing.length;
  R[36] = { label: 'FG History current layer count', expected: exp36, result: hv(4), diff: hv(4) - exp36, status: hv(4) === exp36 ? 'PASS' : 'REVIEW', note: '' };
  R[37] = { label: 'Roll-forward source period', expected: period, result: res.period, diff: res.period === period ? 0 : 1, status: res.period === period ? 'PASS' : 'REVIEW', note: '05_FG_CLOSING phải là kỳ hiện tại' };
  // Batch 7
  const fl = x.fl; const prod = res.ledger.filter((l) => l.source === 'PRODUCTION');
  const sp = (f) => prod.reduce((a, l) => a + num(l[f]), 0);
  const caN = fl ? fl.rows.reduce((a, r) => a + num(r.baseRM), 0) : 0, caAC = fl ? fl.rows.reduce((a, r) => a + num(r.baseCost), 0) : 0;
  const b7 = [
    [53, 'W6 integration gate', 'PASS', x.gate6 || '', null, x.gate6 === 'PASS' ? 'PASS' : 'CHECK'],
    [54, 'Production layers vs Final Production Cost', fl ? fl.totals.totalCost : 0, sp('tot')],
    [55, 'Production RM vs Final RM', fl ? fl.totals.totalRM : 0, sp('rm')],
    [56, 'Production 622 unchanged', x.s4 ? x.s4.alloc622 : 0, sp('a622')],
    [57, 'Production 627 unchanged', x.s4 ? x.s4.alloc627 : 0, sp('a627')],
    [58, 'RM uplift = approved PC WIP adjustment', fl ? fl.totals.wipAdj : 0, sp('rm') - caN],
    [59, 'Production cost uplift = approved PC WIP adjustment', fl ? fl.totals.wipAdj : 0, sp('tot') - caAC],
  ];
  for (const [r, label, b, c, , fixed] of b7) {
    const d = typeof b === 'number' && typeof c === 'number' ? c - b : (c === b ? 0 : 1);
    R[r] = { label, expected: b, result: c, diff: d, status: fixed || (Math.abs(d) <= L4 ? 'PASS' : 'CHECK'), note: '' };
  }
  const batch7 = [53, 54, 55, 56, 57, 58, 59].every((r) => R[r].status === 'PASS') ? 'PASS' : 'CHECK';
  // Batch 8 (only when rework rows exist)
  const g8 = res.rework ? res.rework.gate8 : 'PASS';
  // month close gate (E38)
  const blockRows = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  const isP = (s) => s === 'PASS';
  const closeBlock = batch7 !== 'PASS' || e17 !== 'PASS' || !blockRows.every((r) => isP(E(r))) || ![24, 26, 27, 31, 32, 33, 34, 35, 36, 37].every((r) => isP(R[r].status));
  const reviewOnly = E(16) === 'REVIEW' || R[20].status.startsWith('REVIEW') || R[21].status.startsWith('REVIEW') || R[22].status === 'REVIEW' || R[28].status === 'REVIEW';
  const closeGate = closeBlock ? 'BLOCK' : reviewOnly ? 'READY WITH REVIEW' : 'READY TO CLOSE';
  // final production readiness (E49)
  R[43] = { label: 'Core STEP 5 result', expected: 'PASS / PASS WITH REVIEW', result: e18, diff: e18.startsWith('PASS') ? 0 : 1, status: e18.startsWith('PASS') ? 'PASS' : 'BLOCK', note: '' };
  R[44] = { label: 'STEP 5 output freshness', expected: 'CURRENT', result: c17, diff: c17 === 'CURRENT' ? 0 : 1, status: c17 === 'CURRENT' ? 'PASS' : 'BLOCK', note: '' };
  R[45] = { label: 'Reporting adjustment controls', expected: 'PASS', result: 'PASS', diff: 0, status: 'PASS', note: '' };
  R[46] = { label: 'FG History archive', expected: 'PASS', result: hg.gate, diff: hg.gate === 'PASS' ? 0 : 1, status: hg.gate === 'PASS' ? 'PASS' : 'BLOCK', note: '' };
  R[47] = { label: 'Month Close Gate', expected: 'READY', result: closeGate, diff: closeGate.startsWith('READY') ? 0 : 1, status: closeGate.startsWith('READY') ? 'PASS' : 'BLOCK', note: '' };
  const c48 = reviewOnly || e18 === 'PASS WITH REVIEW' || closeGate === 'READY WITH REVIEW' ? 'REVIEW' : 'CLEAR';
  R[48] = { label: 'Review-only flags', expected: 'CLEAR / REVIEW', result: c48, diff: 0, status: c48 === 'REVIEW' ? 'REVIEW' : 'PASS', note: '' };
  const finalStatus = batch7 !== 'PASS' || [43, 44, 45, 46, 47].some((r) => R[r].status !== 'PASS') ? 'NOT READY' : c48 === 'REVIEW' ? 'READY WITH REVIEW' : 'READY FOR PRODUCTION';
  return { rows: R, e17, c17, e18, closeGate, finalStatus, batch7, gate8: g8 };
}

/** STEP5_Close_Month_B333 + Batch 8 gate of the 5B wrapper. Returns '' when the period may be closed. */
export function closeBlockReason(x) {
  const { recon, histGate, res, register, closed } = x;
  if (closed && closed.period === x.period) return `Kỳ ${x.period} đã đóng lúc ${closed.closedAt} bởi ${closed.closedBy}.`;
  if (!res) return 'Chưa chạy STEP 5.';
  if (reworkCount(register) > 0 && (!res.rework || res.rework.gate8 !== 'PASS')) return `FG Rework Batch 8 = ${res.rework ? res.rework.gate8 : 'NOT RUN'}. Mọi kiểm soát Rework FIFO phải PASS.`;
  if (recon.c17 !== 'CURRENT') return 'Kết quả STEP 5 đã cũ (OUTDATED). Chạy lại RUN FIFO COGS.';
  if (recon.batch7 !== 'PASS') return `Batch 7 (giá thành STEP 5) = ${recon.batch7}.`;
  if (!histGate || histGate.gate !== 'PASS') return `FG History = ${histGate ? histGate.gate : 'NOT RUN'}. Chạy BUILD FG HISTORY trước.`;
  if (!recon.closeGate.startsWith('READY')) return `Month Close Gate = ${recon.closeGate}.`;
  if (!recon.finalStatus.startsWith('READY')) return `Final Production Status = ${recon.finalStatus}.`;
  return '';
}

/** Rows archived to 05_REWORK_WIP_HISTORY at close (seed of next period B/F). */
export function archiveReworkWIP(register, period) {
  const out = [];
  for (const r of (register && register.rows) || []) {
    const tag = utxt(r.active), cost = num(r.closingWIP);
    if ((tag === 'Y' || tag === 'B/F') && cost > TOL_AMT) out.push({ archive: period, originPeriod: tag === 'B/F' ? r.originPeriod : period, rid: r.rid, erp: r.erp, doc: r.doc, srcRow: r.srcRow, issueDate: r.issueDate, fg: r.fg, fgName: r.fgName, itemType: r.itemType, loc: r.loc, uom: r.uom, bfQty: tag === 'B/F' ? num(r.bfQty) : num(r.fifoQty), carryCost: cost, reason: r.reason, jobKey: r.jobKey, rwType: r.rwType, rwStatus: r.rwStatus, pcNo: r.pcNo, outFG: r.outFG, compDate: r.compDate, compQty: r.compQty, scrapQty: r.scrapQty, note: r.note, scrapTreat: r.scrapTreat, woAccount: r.woAccount, dispNote: r.dispNote, dispBy: r.dispBy, dispAt: r.dispAt });
  }
  return out;
}

// ---------------------------------------------------------------- FAST general-ledger tie (owner decision 02/10/2026)
/** Recognition date of a sales row: Bill (B/L) date when present, else invoice date. */
export const saleDate = (r) => recognitionDate(r);
export const FAST_ACCOUNTS = [
  ['a154', '154', 'WIP cuối kỳ (vật tư sau 3B + rework WIP)'],
  ['a155', '155', 'Thành phẩm cuối kỳ'],
  ['a2294', '2294', 'Phát sinh Có − Nợ TK 2294 trong kỳ (NRV đã ghi − hoàn nhập khi bán / tiêu dùng; hàng trả lại khôi phục)'],
  ['a632', '632', 'Giá vốn thuần trong kỳ (FIFO bán ra − giá vốn hàng trả lại + DIRECT_632 + NRV đã ghi − hoàn nhập DP khi bán)'],
  ['a511', '511', 'Doanh thu bán hàng – phát sinh Có, trước kết chuyển giảm trừ (file doanh thu)'],
  ['a5212', '5212', 'Hàng bán bị trả lại – phát sinh Nợ (file trả lại: SALES RETURN)'],
  ['a5213', '5213', 'Giảm giá hàng bán – phát sinh Nợ (file trả lại: CREDIT NOTE)'],
];
/** Accounts that need no typing when the web figure is 0 and the FAST figure is left blank (no entry this month). */
const AUTO_ZERO = new Set(['a2294', 'a5212', 'a5213']);
/** TK 511 / 5212 / 5213 of the period from the two books. Deductions are positive (debit) amounts. */
export function revenueBooks(salesRows, returnRows, period, dupDecisions = null) {
  const { start, end } = periodBounds(period);
  const o = { a511: periodRevenue(salesRows, period, dupDecisions), a5212: 0, a5213: 0, n5212: 0, n5213: 0, physical: 0, physicalQty: 0 };
  for (const r of returnRows || []) {
    const d = saleDate(r); if (d === null || d < start || d > end) continue;
    const v = -num(r.amtVND);
    if (bookOf(r) === '5213') { o.a5213 += v; o.n5213++; } else { o.a5212 += v; o.n5212++; if (num(r.qty) < 0) { o.physical++; o.physicalQty += -num(r.qty); } }
  }
  return o;
}
/** Revenue VND of the period by recognition date (all transaction types, returns negative). */
export function periodRevenue(salesRows, period, dupDecisions = null) {
  const { start, end } = periodBounds(period); let s = 0;
  const ex = new Set(Object.entries(dupDecisions || {}).filter(([, v]) => v === 'EXCLUDE').map(([k]) => k.toUpperCase()));
  const keyCount = new Map();
  for (const r of salesRows || []) {
    const d = saleDate(r); if (d === null || d < start || d > end) continue;
    if (ex.size && ex.has(lineKey(r, d, keyCount).toUpperCase())) continue; // confirmed duplicate – not revenue
    s += num(r.amtVND);
  }
  return s;
}
/**
 * Engine balances vs FAST balances. A difference (> 1 VND) needs an approval with a note; the approval is bound to the
 * exact engine + FAST figures (key), so it lapses as soon as either side changes.
 */
export function fastTie(engine, tie) {
  const rows = FAST_ACCOUNTS.map(([k, acc, label]) => {
    const e = num(engine[k]); let f = tie && tie.fast && tie.fast[k] !== undefined && tie.fast[k] !== null && tie.fast[k] !== '' ? num(tie.fast[k]) : null;
    if (f === null && AUTO_ZERO.has(k) && Math.abs(e) <= 1 && tie && tie.fast && Object.keys(tie.fast).length) f = 0; // nothing this month (NRV / returns / price reductions) → 0 needs no typing
    const diff = f === null ? null : e - f;
    return { k, acc, label, engine: e, fast: f, diff, status: f === null ? 'NOT ENTERED' : Math.abs(diff) <= 1 ? 'PASS' : 'DIFF' };
  });
  const key = fp(rows.map((r) => `${r.k}|${Math.round(r.engine)}|${r.fast === null ? '' : Math.round(r.fast)}`).join(';'));
  const entered = rows.every((r) => r.fast !== null);
  const diffs = rows.filter((r) => r.status === 'DIFF').length;
  const approved = !!(tie && tie.approval && tie.approval.key === key);
  const status = !entered ? 'NOT ENTERED' : !diffs ? 'PASS' : approved ? 'APPROVED' : 'REVIEW';
  return { rows, key, entered, diffs, approved, status, approval: tie && tie.approval ? tie.approval : null };
}
