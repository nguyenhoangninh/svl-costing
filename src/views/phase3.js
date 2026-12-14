// Phase 3 views: STEP 5 — Opening FG, FIFO COGS + FG Rework FIFO (5B), FG History & month close.
import * as F5 from '../engine/step5.js';
import { CALC_REV, calcRevReason } from '../engine/calcrev.js';
import * as SP from '../engine/syncpolicy.js';
import { ACTION_MANUAL_COST, approvalDocId, canonicalManualCost, isApprovedFor } from '../engine/approvals.js';
import * as TPL from '../engine/templates.js';
import * as F4 from '../engine/step4.js';
import * as PROV from '../engine/provision.js';
import * as P2 from './phase2.js';
import * as FGP from './fgprod.js';
import { splitBooks, bookOf } from '../engine/revenue.js';
import { num, ttxt, utxt, txt, nowISO, prevPeriod, serialToISO, fpRows } from '../engine/util.js';
import { consFgPendingCount } from '../engine/step2.js';
import { currentNrvDecision, validateNrvInput, buildNrvDecision, nrvSaveAuditText, nrvUndoAuditText } from '../engine/nrvdecision.js';

let A = null;
export function install(api) { A = api; }
const esc = (s) => A.esc(s);
const tabsHTML = (cur, tabs, attr) => `<div class="tabs" role="tablist">${tabs.map(([id, label]) => `<button type="button" role="tab" class="tab ${id === cur ? 'on' : ''}" ${attr}="${id}" aria-selected="${id === cur}">${esc(label)}</button>`).join('')}</div>`;
const colsOf = (fields, headers, types = {}, widths = {}) => fields.map((f, i) => ({ key: f, label: headers[i], type: types[f] || 'text', width: widths[f] || (types[f] === 'num' ? 140 : types[f] === 'qty' ? 100 : f === 'prod' ? 150 : 120), trace: f === 'prod' }));

export const PHASE3_BLOBS = ['dupDecisions', 'fgOpen', 'step5', 'fgHistory', 'fifoOverrides', 's5cfg', 'fgItems', 'closed', 'closedEver', 'rwArchive', 'fastTie', 'nrvDecision', 'returnMatches'];
export const PHASE3_SHEETS = ['05_FG_OPENING', '05_SALES_COGS', '05_SALES_RETURN', '05_RECONCILIATION', '05_FG_HISTORY', '05_FG_ROLLFORWARD', '05_COGS_SUMMARY', '05_FG_REWORK_FIFO'];
export const CLOSED_BLOCK = new Set(['run-step2', 'run-step3', 'roll-wip', 'validate-wip', 'reset-wip', 'reset-erp', '3b-sync', '3b-build', '3b-apply', '3b-foc', '3b-foc-undo', 'sales-save', 'ret-save', 'pm-update', 'run-step4', 'fgp-post', 'fgp-roll', 's5-roll', 's5-validate', 's5-run', 's5r-run', 's5-hist']);

// ======================= derived =======================
/** Sales book (TK 511) and returns book (TK 5212 / 5213) of the period's data – owner decision 06/10/2026. */
export const books = (S) => splitBooks(S.d.salesDB, S.d.returnsDB);
const inPeriod = (S, r) => { const d = F5.saleDate(r); return d !== null && serialToISO(d).slice(0, 7) === S.period; };
/** Return / credit lines of the period (both kinds). */
export const returnsInPeriod = (S) => books(S).returns.filter((r) => inPeriod(S, r));
/** Physical returns of the period (negative qty SALES RETURN) – the only lines with a COGS reversal in STEP 5R. */
const salesReturnsInPeriod = (S) => returnsInPeriod(S).filter((r) => utxt(r.tranType) === 'SALES RETURN' && num(r.qty) < 0);
/** Fingerprint of everything STEP 5R depends on beyond STEP 5.2: the period's return lines and the STEP 5R resolutions. */
export const retKey = (S) => fpRows(returnsInPeriod(S), (r) => [ttxt(r.txnKey), utxt(r.tranType), num(r.qty), num(r.amtVND).toFixed(0), ttxt(r.origInv), ttxt(r.billDate), utxt(r.product)].join('|')) + '#' + rmKey(S);
/** Why the STEP 5R part of the STEP 5 result is missing or out of date ('' = current). */
export function returnStale(S, D5) {
  if (!salesReturnsInPeriod(S).length) return '';
  if (!D5 || !D5.res) return 'Chưa chạy STEP 5.2 (RUN FIFO bán hàng)';
  if (D5.fresh !== 'CURRENT') return 'STEP 5.2 OUTDATED – chạy lại RUN FIFO rồi STEP 5R';
  if (!D5.res.withReturns) return 'Chưa chạy STEP 5R sau lần RUN FIFO gần nhất';
  if (D5.res.retKey !== retKey(S)) return 'Dữ liệu hàng trả lại hoặc cách xử lý (hoá đơn gốc / đơn giá) đã đổi sau lần chạy STEP 5R';
  return '';
}
export function returnStepStatus(S, D5) {
  if (!salesReturnsInPeriod(S).length) return 'PASS';
  if (!D5 || !D5.res || !D5.res.withReturns) return 'NOT RUN';
  if (returnStale(S, D5)) return 'RERUN REQUIRED';
  const rc = D5.res.returnControl;
  return rc && rc.status === 'BLOCK' ? 'BLOCK' : rc && rc.status === 'REVIEW' ? 'PASS WITH REVIEW' : 'PASS';
}
/** NRV amount recorded in FAST for this STEP 5 result (signed; 0 when no current RECORDED decision). */
/** The NRV decision that still belongs to this STEP 5 result, or null. */
export const currentNrv = (S, res) => (res ? currentNrvDecision(S.d.nrvDecision, nrvKey(res)) : null);
/** NRV approved for this STEP 5 result, spread over the closing layers (v1.14.73; see PROV.nrvApproved). */
/**
 * CLOSE gate of 5P (audit AUD-08): opening + increase (NRV approved) − decrease (release) − rework part must equal the
 * provision of the closing layers, and every layer must track. Returns the block reason, or '' when 5P reconciles.
 */
export function provisionGate(S, res) {
  if (!res) return '';
  const approved = nrvApprovedFor(S, res);
  const trk = PROV.provisionTrack(res, approved.byLayer);
  const mv = PROV.provisionMovement(trk, approved);
  if (mv.ok) return '';
  return `5P Dự phòng FG (TK 2294) chưa khớp: đầu kỳ + tăng − giảm − phần rework − cuối kỳ theo lớp = ${A.fmtNum(mv.check)}${trk.ok ? '' : ' · có lớp chưa theo dõi được dự phòng'}. Mở màn 5P để kiểm tra trước khi CLOSE.`;
}
export function nrvApprovedFor(S, res) {
  return PROV.nrvApproved((res && res.closing) || [], res ? currentNrvDecision(S.d.nrvDecision, nrvKey(res)) : null);
}
/**
 * v1.14.86 (audit AUD-02): FG opening rolled forward from the previous period's closing (layers, cost and provision)
 * must still match that closing. Returns the drift message, or '' when it matches or the opening was not rolled.
 * The provision is left out of the comparison when the opening provision was loaded from a file afterwards.
 */
export function fgOpenDrift(S, prevD, p) {
  const op = S.d.fgOpen;
  if (!op || op.srcKind !== 'ROLL FORWARD' || !prevD || !prevD.step5 || prevD.step5.period !== p) return '';
  let exp;
  try { exp = F5.openingFromClosing(prevD.step5, S.period, '', nrvCarryAdd(prevD.step5, prevD.nrvDecision)); } catch (e) { return `FG cuối kỳ ${p} không còn dùng được để chuyển sang kỳ ${S.period}: ${e.message}`; }
  const withProv = !(op.provSource && op.provSource.kind === 'FILE');
  const key = (rows) => (rows || []).map((r) => [ttxt(r.lid), num(r.qty).toFixed(4), num(r.tot).toFixed(0), withProv ? num(r.prov).toFixed(0) : ''].join('|')).sort().join('#');
  if (key(exp.rows) === key(op.rows)) return '';
  return `FG${withProv ? ' / dự phòng' : ''} cuối kỳ ${p} đã thay đổi sau khi chuyển sang FG đầu kỳ ${S.period} – chuyển lại ở 5.1 (Roll forward), Validate rồi chạy lại STEP 5.`;
}
/** Layer provision to add when a period's closing becomes the next opening (negative = more provision). */
const nrvCarryAdd = (step5, decision) => {
  const cur = step5 && decision && decision.key === nrvKey(step5) ? decision : null;
  const by = PROV.nrvApproved((step5 && step5.closing) || [], cur).byLayer;
  return Object.fromEntries(Object.entries(by).map(([lid, v]) => [lid, -v]));
};
/** Opening provision taken over from the previous period's closing (v1.14.73). */
const carriedSource = (step5, decision, prev, by) => {
  const c = PROV.closingProvision(step5, step5 && decision && decision.key === nrvKey(step5) ? decision : null);
  return { kind: 'CARRY', from: prev, expected: c.total, sum: c.total, count: c.layers.filter((l) => Math.abs(l.prov) > 0.005).length, by, at: nowISO() };
};
export function nrvRecordedAmount(S, res) {
  const nd = S.d.nrvDecision;
  return nd && res && nd.key === nrvKey(res) && utxt(nd.status) === 'RECORDED' ? num(nd.recordedAmount ?? nd.amount) : 0;
}
/** Engine side of the FAST tie. */
export function engineBalances(S, p2, res) {
  const d = S.d; const reg = d.register ? d.register.rows : [];
  const wf = p2 && p2.d3b ? p2.d3b.wf : null;
  const w632 = ((d.wipadj && d.wipadj.reg632) || []).filter((r) => r.record === 'RECORDED').reduce((a, r) => a + num(r.impact), 0);
  const nd = d.nrvDecision, nrvAdj = nd && res && nd.key === nrvKey(res) && utxt(nd.status) === 'RECORDED' ? num(nd.recordedAmount ?? nd.amount) : 0;
  // provision released (Dr 2294 / Cr 632) by FIFO sales and FG consumption; a sales return puts it back (negative here) – v1.14.70
  const relProv = res ? num(res.totals.provRelSales) + num(res.totals.provRelCons) : 0;
  return {
    // DIRECT_632 impact > 0 = Dr 632 / Cr 154. NRV recorded adjustment > 0 = Dr 632 / Cr 2294 (< 0 = release).
    a154: (wf ? wf.finalClosing : d.step3 ? d.step3.summary.closingAmt : 0) + reg.reduce((a, r) => a + num(r.closingWIP), 0) - w632,
    a155: res ? res.totals.closeA : 0,
    a2294: nrvAdj - relProv,
    // rework written off to 632 (unrepairable / scrap expensed, owner request 06/10/2026) is part of the 632 movement
    a632: (res ? res.totals.cogsA : 0) + w632 + nrvAdj - relProv + ((d.step2 && d.step2.total.cons) || 0) + reg.filter((r) => (ttxt(r.woAccount) || '632') === '632').reduce((a, r) => a + num(r.writeOff), 0),
    ...(() => { const bk = books(S); const rb = F5.revenueBooks(bk.sales, bk.returns, S.period, d.dupDecisions); return { a511: rb.a511, a5212: rb.a5212, a5213: rb.a5213 }; })(),
  };
}
function snap(S, D4) {
  const d = S.d; const fl = D4 && D4.fl;
  return { period: S.period, step4RunAt: d.step4 ? d.step4.runAt : '', finalCost: fl ? fl.totals.totalCost : 0, dbSavedAt: d.salesDB ? d.salesDB.savedAt : '', openValidatedAt: d.fgOpen ? d.fgOpen.validatedAt : '', mode: cfg(S).mode, dupKey: dupKey(S),
    flKey: flKey(fl), ovKey: ovKey(S), rate: sellRate(S), rwKey: rwKey(S), calcRev: CALC_REV.step5 };
}
/** Rework dispositions entered by the user (status / scrap / expense account / completion) – a change needs RUN FIFO again. */
export const rwKey = (S) => fpRows((S.d.register && S.d.register.rows) || [], (r) => [ttxt(r.rid), utxt(r.rwType), utxt(r.rwStatus), ttxt(r.pcNo), num(r.compQty), num(r.scrapQty), utxt(r.scrapTreat), ttxt(r.woAccount), ttxt(r.dispNote).length >= 5 ? 1 : 0].join('|'));
/** STEP 5R resolutions (original invoice / manual unit cost per return line). */
export const rmKey = (S) => fpRows(Object.entries(effectiveReturnMatches(S)), ([k, v]) => `${k}=${ttxt(v.origInv)}|${num(v.unitCost)}|${ttxt(v.approvedBy)}`);
/**
 * v1.14.41 (maker–checker): a manual unit cost counts only with an APPROVED receipt by another user, for the exact values
 * on this device (isApprovedFor). Any approvedBy written into the STEP 5R blob by an older client is ignored.
 */
export function effectiveReturnMatches(S) {
  const out = {};
  for (const [k, m] of Object.entries(S.d.returnMatches || {})) {
    const r = (S.approvals || {})[approvalDocId(ACTION_MANUAL_COST, k)];
    const ok = isApprovedFor(r, m);
    out[k] = { ...m, by: ok ? r.requestedByEmail : (m.by || ''), approvedBy: ok ? r.approvedByEmail : '', approvedAt: ok ? (r.approvedAt || '') : '' };
  }
  return out;
}
/** Audit F-03: final STEP 4 cost per lot (3B / rework carry-in can move between lots with an unchanged total) and the FIFO overrides. */
export const flKey = (fl) => fpRows(fl ? fl.rows : [], (r) => [r.erp, utxt(r.pc), utxt(r.prod), num(r.qty), num(r.totalRM).toFixed(0), num(r.t622).toFixed(0), num(r.t627).toFixed(0), num(r.totalCost).toFixed(0), r.date, JSON.stringify(r.completions || [])].join('|'));
export const ovKey = (S) => fpRows(Object.entries(S.d.fifoOverrides || {}).filter(([, v]) => v), ([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`);
const cfg = (S) => S.d.s5cfg || { mode: 'MONTHLY', tol: 1 };
/** NRV estimated selling cost (share of selling price); owner decision 02/10/2026: 1.5 % unless changed. */
export const sellRate = (S) => { const c = cfg(S); return c.sellCostRate === undefined || c.sellCostRate === null || c.sellCostRate === '' ? 0.015 : num(c.sellCostRate); };
/** Approval key for NRV decision. Any changed closing layer / provision amount invalidates the prior decision. */
export const nrvKey = (res) => fpRows((res && res.closing) || [], (r) => [ttxt(r.lid), utxt(r.prod), num(r.qty).toFixed(4), num(r.tot).toFixed(0), num(r.price).toFixed(6), num(r.nrvUnit).toFixed(2), num(r.prov).toFixed(0), num(r.provNeed).toFixed(0)].join('|'));
/** Repeated sales lines of the period and how many still need a KEEP / EXCLUDE decision (F-03). */
export function dupStatus(S) {
  const groups = F5.duplicateGroups(books(S).sales, S.period);
  const dec = S.d.dupDecisions || {};
  let pending = 0, excluded = 0;
  for (const g of groups) for (const l of g) if (l.occ > 1) { const v = dec[l.key]; if (!v) pending++; else if (v === 'EXCLUDE') excluded++; }
  return { groups, pending, excluded };
}
const dupKey = (S) => Object.entries(S.d.dupDecisions || {}).filter(([, v]) => v === 'EXCLUDE').map(([k]) => k).sort().join('|');
/** Why STEP 5 is stale (F-01): any upstream step not CURRENT/PASS makes STEP 5 OUTDATED, not only a changed Step 4 run time. */
function staleReason(S, D4, d3b) {
  const r = S.d.step5; if (!r || !r.snap) return '';
  if (D4 && D4.freshness !== 'CURRENT') return `STEP 4 ${D4.freshness}${P2.step4StaleReason(S, d3b) ? ' – ' + P2.step4StaleReason(S, d3b) : ''}`;
  if (D4 && String(D4.controls.status).startsWith('BLOCK')) return `STEP 4 = ${D4.controls.status}`;
  if (!D4 || !D4.fl) return 'STEP 4 chưa có kết quả';
  const c = snap(S, D4), p = r.snap;
  if (c.period !== p.period) return 'Kỳ khác';
  if (c.step4RunAt !== p.step4RunAt) return 'STEP 4 đã chạy lại';
  if (Math.abs(c.finalCost - p.finalCost) > 1) return 'Giá thành STEP 4 đã đổi (điều chỉnh 3B / rework hoàn thành)';
  if (c.dbSavedAt !== p.dbSavedAt) return 'Sales Database đã lưu lại';
  if (c.openValidatedAt !== p.openValidatedAt) return 'FG đầu kỳ đã validate lại';
  if (c.mode !== p.mode) return 'Đổi chế độ FIFO';
  const cr = S.d.closed && S.d.closed.period === S.period ? '' : calcRevReason('step5', p.calcRev, 'STEP 5.2 (RUN FIFO COGS)'); if (cr) return cr;
  if (dupKey(S) !== (p.dupKey || '')) return 'Quyết định dòng nghi trùng đã đổi';
  if (p.flKey !== undefined && c.flKey !== p.flKey) return 'Giá thành từng lô ở STEP 4 đã đổi (điều chỉnh 3B / rework chuyển giữa các lô)';
  if (p.ovKey !== undefined && c.ovKey !== p.ovKey) return 'Lựa chọn xử lý FIFO (override) đã đổi';
  if (p.rate !== undefined && c.rate !== p.rate) return 'Tỷ lệ chi phí bán hàng (NRV) đã đổi';
  if (p.rwKey !== undefined && c.rwKey !== p.rwKey) return 'Xử lý rework đã đổi (hoàn thành / trả về kho / ra chi phí)';
  return '';
}
function freshness(S, D4, d3b) {
  const r = S.d.step5; if (!r || !r.snap) return 'NOT RUN';
  if (staleReason(S, D4, d3b)) return 'OUTDATED';
  const c = snap(S, D4), p = r.snap;
  const same = c.period === p.period && c.step4RunAt === p.step4RunAt && Math.abs(c.finalCost - p.finalCost) <= 1 && c.dbSavedAt === p.dbSavedAt && c.openValidatedAt === p.openValidatedAt && c.mode === p.mode;
  return same ? 'CURRENT' : 'OUTDATED';
}
const sumOf = (rows, f) => (rows || []).reduce((a, r) => a + num(r[f]), 0);

export function derive(S, p2) {
  const d = S.d; const D4 = p2 ? p2.d4 : null; const fl = D4 ? D4.fl : null;
  const res = d.step5 && d.step5.period === S.period ? d.step5 : null;
  const fresh = res ? freshness(S, D4, p2 ? p2.d3b : null) : 'NOT RUN';
  const stale = res ? staleReason(S, D4, p2 ? p2.d3b : null) : '';
  const dups = dupStatus(S);
  const hg = F5.historyGate(d.fgHistory, res, S.period);
  const recon = F5.step5Recon({ period: S.period, res, freshness: fresh, hist: d.fgHistory, histGate: d.fgHistory ? hg : null, gl: d.gl, fl, s4: d.step4, gate6: fl ? fl.gate6 : '' });
  const tie = res ? F5.fastTie(engineBalances(S, p2, res), d.fastTie && d.fastTie.period === S.period ? d.fastTie : null) : null;
  const controls = step5Controls(S, { res, recon, hg, fl, fresh, d3b: p2 ? p2.d3b : null, tie });
  let closeReason = F5.closeBlockReason({ period: S.period, recon, histGate: d.fgHistory ? hg : null, res, register: d.register, closed: d.closed });
  if (res && stale && !(d.closed && d.closed.period === S.period)) closeReason = `STEP 5 OUTDATED: ${stale}. Chạy lại theo thứ tự STEP 4 → RUN FIFO → BUILD FG HISTORY.`;
  if (!closeReason && res && !(d.closed && d.closed.period === S.period)) { const b = P2.threeBBlock(S, p2 ? p2.d3b : null, { forClose: true }); if (b) closeReason = b; }
  if (!closeReason && res && (S.prevDrift || []).length && !(d.closed && d.closed.period === S.period)) closeReason = `Số dư đầu kỳ đã lệch so với kỳ trước: ${S.prevDrift[0]}`;
  // v1.14.86 (AUD-02): the previous period could not be read from the cloud → no CLOSE on an unverified opening
  if (!closeReason && res && S.prevVerifyErr && !(d.closed && d.closed.period === S.period)) closeReason = S.prevVerifyErr;
  if (!closeReason && res && res.undated && res.undated.length) closeReason = `Sales Database có ${res.undated.length} dòng thiếu / sai ngày hoá đơn (vd. ${res.undated.slice(0, 3).map((u) => u.inv || 'dòng ' + u.dbRow).join(', ')}) – không xác định được kỳ nên chưa tính giá vốn. Sửa ngày rồi import & lưu lại.`;
  if (!closeReason && res && dups.pending) closeReason = `Còn ${dups.pending} dòng doanh thu nghi trùng trong kỳ chưa xác nhận (màn hình 4.1 → Nghi trùng).`;
  const r5 = { res, fresh };
  const rStale = res && !(d.closed && d.closed.period === S.period) ? returnStale(S, r5) : '';
  if (!closeReason && rStale) closeReason = `STEP 5R (hàng bán bị trả lại) chưa hoàn tất: ${rStale}. Mở màn hình 5R → RUN STEP 5R.`;
  if (!closeReason && res && res.withReturns && res.returnControl && res.returnControl.status === 'BLOCK') closeReason = `STEP 5R Sales Return còn ${res.returnControl.blocked} giao dịch chưa xử lý đầy đủ (invoice gốc / số lượng / COGS reversal).`;
  if (!closeReason && res && Math.abs(num(res.totals && res.totals.nrvProv)) > 1 && !(d.closed && d.closed.period === S.period)) {
    const nd = d.nrvDecision, key = nrvKey(res);
    if (!nd || nd.key !== key || !['RECORDED', 'NO ADJUSTMENT APPROVED'].includes(utxt(nd.status))) closeReason = `NRV đề xuất dự phòng ${A.fmtNum(res.totals.nrvProv)} VND chưa có quyết định kế toán hiện hành ở 5P (RECORDED hoặc NO ADJUSTMENT APPROVED).`;
  }
  // v1.14.81 (audit AUD-08): the 5P provision movement (TK 2294) must reconcile before CLOSE, the same check as the 5P rail
  if (!closeReason && res && !(d.closed && d.closed.period === S.period)) { const pg = provisionGate(S, res); if (pg) closeReason = pg; }
  if (!closeReason && res && tie && !(d.closed && d.closed.period === S.period)) {
    if (!tie.entered) closeReason = 'Chưa nhập số dư / phát sinh FAST 154 / 155 / 2294 / 632 / 511 / 5212 / 5213 (STEP 5.3 → tab Đối chiếu FAST).';
    else {
      const r511 = tie.rows.find((r) => r.acc === '511');
      if (r511 && Math.abs(num(r511.engine)) <= 1 && Math.abs(num(r511.fast)) > 1) closeReason = `Sales completeness BLOCK: web không có doanh thu 511 trong kỳ nhưng FAST = ${A.fmtNum(r511.fast)} VND. Không được override bằng approval – kiểm tra file doanh thu / Bill Date / phạm vi import.`;
      else if (tie.diffs && !tie.approved) closeReason = `Số liệu lệch FAST ở ${tie.diffs} tài khoản chưa được xác nhận (STEP 5.3 → Đối chiếu FAST → Xác nhận chênh lệch).`;
    }
  }
  return { res, fresh, stale, dups, hg, recon, controls, closeReason, tie, retStale: rStale };
}

/** v1.14.50: chi tiết checkpoint 07 (SL FIFO = SL bán đủ điều kiện) và 08 (sản phẩm thiếu FG), để đối chiếu từng dòng. */
function step5Detail(res, rows, S) {
  if (!res) return '';
  const T = res.totals || {}, EPS = 0.0005;
  const r07 = rows.find((r) => r.no === '07'), r08 = rows.find((r) => r.no === '08'), r09b = rows.find((r) => r.no === '09b'), r10 = rows.find((r) => r.no === '10');
  const dateOf = (v) => (typeof v === 'number' && v > 0 ? serialToISO(v) : '');
  const nf = (n) => Number(n || 0).toLocaleString('vi-VN'); // counts show 0, not the dash used for empty amounts
  const qty = (v) => A.fmtNum(num(v), 3);
  // 07 — sale lines whose FIFO quantity differs from the quantity that must be covered
  const bad = (res.sales || []).filter((s) => s.fin === 'FIFO COGS' && Math.abs(num(s.qty) - num(s.fq)) > EPS);
  const sumGap = bad.reduce((a, s) => a + (num(s.qty) - num(s.fq)), 0);
  const cap = (n) => (n > 500 ? `<p class="muted">Hiển thị 500 / ${A.fmtNum(n)} dòng đầu, sắp theo chênh lệch.</p>` : '');
  const d07 = bad.slice().sort((a, b) => (num(b.qty) - num(b.fq)) - (num(a.qty) - num(a.fq))).slice(0, 500);
  const part07 = `<details class="cp-detail"><summary>Chi tiết 07 · ${nf(bad.length)} dòng bán có SL FIFO ≠ SL cần</summary>
    <p class="muted">Kỳ vọng = Σ SL bán đủ điều kiện (${qty(T.eligQ)}) − hàng trả lại (${qty(T.retQ)}) = <b>${qty(num(T.eligQ) - num(T.retQ))}</b>.
      Thực tế = Σ SL FIFO đã xuất (${qty(num(T.cogsQ) - num(T.consQ))}) = SL FIFO − tiêu dùng nội bộ (${qty(T.consQ)}).
      Tổng chênh các dòng bán bên dưới: <b>${qty(sumGap)}</b>. Chênh checkpoint = hàng trả lại − tổng chênh dòng = ${qty(num(T.retQ) - sumGap)}.</p>
    ${cap(bad.length)}
    <div class="cp-scroll"><table class="cp"><thead><tr><th>Hóa đơn</th><th>Ngày</th><th>Khách hàng</th><th>Mã SP</th><th class="r">SL bán (đủ điều kiện)</th><th class="r">SL FIFO đã xuất</th><th class="r">Chênh</th><th>Loại</th></tr></thead><tbody>
      ${d07.map((s) => `<tr><td>${esc(s.inv || '')}</td><td>${esc(dateOf(s.date))}</td><td>${esc(s.cust || '')}</td><td>${esc(s.prod || '')}</td><td class="r">${qty(s.qty)}</td><td class="r">${qty(s.fq)}</td><td class="r">${qty(num(s.qty) - num(s.fq))}</td><td>${esc(s.book || '')}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Không có dòng lệch.</td></tr>'}
    </tbody></table></div></details>`;
  // 08 — shortages recorded by the FIFO run (sale lines, FG consumption, or whole products in PRORATA mode)
  const list = res.shortList || [];
  const prods = new Set(list.map((x) => x.prod)).size;
  const kindLbl = { SALE: 'Dòng bán', CONS: 'Tiêu dùng nội bộ', PRODUCT: 'Cả sản phẩm' };
  const stale = r08 && num(r08.actual) > 0 && list.length === 0;
  const part08 = `<details class="cp-detail" ${r08 && num(r08.actual) > 0 ? 'open' : ''}><summary>Chi tiết 08 · ${nf(prods)} sản phẩm thiếu FG (${nf(list.length)} dòng)</summary>
    ${stale ? '<p class="alert review">Kết quả này chưa có chi tiết. Bấm RUN FIFO COGS để tạo lại.</p>' : ''}
    <p class="muted">Thiếu = SL cần − SL FIFO được. Mỗi dòng là một lần FIFO không đủ lớp FG dated trước hoặc bằng ngày của dòng bán / phiếu xuất.</p>
    ${cap(list.length)}
    <div class="cp-scroll"><table class="cp"><thead><tr><th>Loại</th><th>Mã SP</th><th>Hóa đơn / phiếu</th><th>Ngày</th><th>Khách hàng</th><th class="r">SL cần</th><th class="r">SL FIFO được</th><th class="r">Thiếu</th><th>Ghi chú</th></tr></thead><tbody>
      ${list.slice(0, 500).map((x) => `<tr><td>${esc(kindLbl[x.kind] || x.kind)}</td><td>${esc(x.prod || '')}</td><td>${esc(x.kind === 'SALE' ? x.inv || '' : x.ref || '')}</td><td>${esc(dateOf(x.date))}</td><td>${esc(x.cust || '')}</td><td class="r">${qty(x.need)}</td><td class="r">${qty(x.fifo)}</td><td class="r">${qty(x.short)}</td><td class="muted">${esc(x.note || '')}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Không có sản phẩm thiếu FG.</td></tr>'}
    </tbody></table></div></details>`;
  // 09b — sale lines the validation flagged for review (advisory: they still take part in FIFO)
  const adv = (res.sales || []).filter((s) => s.vmsg && s.fin === 'FIFO COGS');
  const part09b = `<details class="cp-detail"><summary>Chi tiết 09b · ${nf(adv.length)} dòng bán có cảnh báo kiểm tra dữ liệu</summary>
    <p class="muted">Các dòng này vẫn được tính FIFO (không chặn). Cảnh báo lấy từ kiểm tra dữ liệu bán (thiếu khách hàng, SL × đơn giá lệch, loại OTHER…). Nên rà soát ở nguồn doanh thu.</p>
    ${cap(adv.length)}
    <div class="cp-scroll"><table class="cp"><thead><tr><th>Hóa đơn</th><th>Ngày</th><th>Khách hàng</th><th>Mã SP</th><th class="r">SL</th><th class="r">Giá trị VND</th><th>Cảnh báo</th></tr></thead><tbody>
      ${adv.slice(0, 500).map((s) => `<tr><td>${esc(s.inv || '')}</td><td>${esc(dateOf(s.date))}</td><td>${esc(s.cust || '')}</td><td>${esc(s.prod || '')}</td><td class="r">${qty(s.qty)}</td><td class="r">${A.fmtNum(num(s.vnd))}</td><td>${esc(s.vmsg || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Không có dòng cảnh báo.</td></tr>'}
    </tbody></table></div></details>`;
  // 10 — FG closing layers whose cost after provision is above NRV (NRV = selling price − estimated selling cost)
  const cl = (res.closing || []).filter((c) => utxt(c.status) === 'REVIEW - COST > PRICE').sort((a, b) => num(b.provNeed) - num(a.provNeed));
  const provSum = cl.reduce((a, c) => a + num(c.provNeed), 0);
  const rate = S ? sellRate(S) : 0.015;
  const part10 = `<details class="cp-detail"><summary>Chi tiết 10 · ${nf(cl.length)} lô FG cuối kỳ có giá vốn > NRV</summary>
    <p class="muted">NRV đơn vị = giá bán × tỷ giá − ${(rate * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}% chi phí bán hàng. Giá vốn sau dự phòng = (Thành tiền + dự phòng đã ghi) ÷ SL. Dự phòng cần trích = (giá vốn sau dự phòng − NRV đơn vị) × SL. Tổng dự phòng đề xuất: <b>${A.fmtNum(provSum)}</b> VND (checkpoint 10 đếm số lô).</p>
    ${cap(cl.length)}
    <div class="cp-scroll"><table class="cp"><thead><tr><th>Lô</th><th>PC / nguồn</th><th>Mã SP</th><th>Ngày</th><th class="r">SL còn</th><th class="r">Giá vốn / đv (sau DP)</th><th class="r">NRV / đv</th><th class="r">Dự phòng cần trích</th></tr></thead><tbody>
      ${cl.slice(0, 500).map((c) => { const q = num(c.qty); return `<tr><td>${esc(c.lid || '')}</td><td>${esc(c.pc || '')}${c.source ? ' · ' + esc(c.source) : ''}</td><td>${esc(c.prod || '')}</td><td>${esc(dateOf(c.date))}</td><td class="r">${qty(q)}</td><td class="r">${A.fmtNum(q ? (num(c.tot) + num(c.prov)) / q : 0, 2)}</td><td class="r">${A.fmtNum(num(c.nrvUnit), 2)}</td><td class="r">${A.fmtNum(num(c.provNeed))}</td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">Không có lô nào giá vốn > NRV.</td></tr>'}
    </tbody></table></div></details>`;
  return (r07 ? part07 : '') + (r08 ? part08 : '') + (r09b ? part09b : '') + (r10 ? part10 : '');
}

/** 00_CONTROL_CENTER rows 119..136 — STEP 5 checkpoints. */
function step5Controls(S, x) {
  const d = S.d; const { res, recon, hg, fl } = x;
  const rec = res ? res.rec : {};
  const rows = [];
  const add = (no, label, expected, actual, status, rule) => rows.push({ no, label, expected, actual, diff: typeof expected === 'number' && typeof actual === 'number' ? actual - expected : '', status, rule });
  const R = (r) => rec[r] || { expected: '', result: '', status: '' };
  add('01', 'FG đầu kỳ đã validate', R(4).expected, R(4).result, R(4).status, '05_FG_OPENING nạp & validate');
  add('02', 'STEP 4 CURRENT & PASS', R(5).expected, R(5).result, R(5).status, 'Điều kiện trước FIFO');
  add('03', 'Lớp sản xuất = giá thành STEP 4', R(6).expected, R(6).result, R(6).status, '04_COST_ALLOCATION → FG ledger');
  add('04', 'Roll-forward số lượng', R(8).expected, R(8).result, R(8).status, 'Đầu kỳ + SX − COGS − Rework − Cuối kỳ');
  add('05', 'Roll-forward giá trị', R(9).expected, R(9).result, R(9).status, 'Đầu kỳ + SX − COGS − Rework − Cuối kỳ');
  add('06', 'Roll-forward RM / 622 / 627', R(10).expected, R(10).result, R(10).status, 'Chênh lệch tuyệt đối lớn nhất');
  add('07', 'SL FIFO = SL bán đủ điều kiện', R(11).expected, R(11).result, R(11).status, 'Dòng bán FIFO COGS');
  add('08', 'Sản phẩm thiếu FG', R(13).expected, R(13).result, R(13).status, 'Phải bằng 0');
  add('09', 'Dòng bán cần review', R(15).expected, R(15).result, R(15).status, 'Final Treatment = REVIEW');
  const und = res && res.undated ? res.undated.length : 0, adv = res && res.stats ? num(res.stats.advisory) : 0;
  if (res) {
    add('09a', 'Dòng bán thiếu / sai ngày hoá đơn', 0, und, und ? 'BLOCK' : 'PASS', 'Không xác định được kỳ → chưa tính giá vốn. Sửa ngày ở nguồn rồi import & lưu lại (4.1)');
    if (res.mode === 'STRICT_DATE') { const ul = num(res.stats && res.stats.undatedLayers); add('09c', 'STRICT_DATE: lớp sản xuất không có ngày hoàn thành (không được dùng)', 0, ul, ul ? 'BLOCK' : 'PASS', 'PC-P thiếu / sai Date → không chứng minh được thứ tự thời gian. Sửa Date trên ERP, import lại rồi chạy lại'); }
    add('09b', 'Dòng FIFO có cảnh báo kiểm tra dữ liệu bán', 0, adv, adv ? 'REVIEW' : 'PASS', 'Thiếu khách hàng, SL×đơn giá lệch, loại OTHER… (không chặn)');
    const r5s = returnStepStatus(S, { res, fresh: x.fresh }), nPhys = salesReturnsInPeriod(S).length;
    const rc = res.withReturns && res.returnControl ? res.returnControl : { total: nPhys, processed: 0, blocked: 0, qty: 0, cogsReversal: 0 };
    add('09r', 'STEP 5R · Hàng bán bị trả lại (chạy riêng) đã match & reverse COGS', nPhys, rc.processed, r5s === 'PASS' ? 'PASS' : r5s === 'PASS WITH REVIEW' ? 'REVIEW' : r5s === 'BLOCK' ? 'BLOCK' : r5s === 'NOT RUN' ? 'NOT RUN' : 'RERUN 5R',
      !nPhys ? 'Không có hàng trả lại vật lý trong kỳ' : r5s === 'NOT RUN' || r5s === 'RERUN REQUIRED' ? 'Màn hình 5R → RUN STEP 5R' : `Unresolved=${rc.blocked}; Return qty=${A.fmtNum(rc.qty)}; COGS reversal=${A.fmtNum(rc.cogsReversal)}`);
  }
  add('10', `Lô cuối kỳ giá vốn > NRV (giá bán − ${(sellRate(S) * 100).toLocaleString('vi-VN')}% CPBH)`, R(16).expected, R(16).result, R(16).status, res && res.totals && res.totals.nrvProv ? `Dự phòng giảm giá đề xuất (TK 2294): ${A.fmtNum(res.totals.nrvProv)} VND – xem STEP 5.2 → Tồn cuối` : 'Review NRV (sau dự phòng)');
  if (res && res.stats && res.stats.returns) add('10b', 'Hàng bán bị trả lại nhập lại kho', 'INFO', res.stats.returns, 'INFO', `${A.fmtNum(res.totals.retQ)} sp · ${A.fmtNum(res.totals.retA)} VND giảm giá vốn (theo giá vốn hoá đơn gốc)`);
  const reg = d.register ? d.register.rows : [];
  // tiêu dùng nội bộ (2B) chưa tính giá (NOT COSTED) cũng khiến 5B lệch cho tới khi chạy RUN FIFO
  const stale = reg.some((r) => (r.active === 'Y' && utxt(r.fifoStatus) === 'NOT RUN') || utxt(r.fifoStatus).startsWith('RERUN')) || consFgPendingCount(reg) > 0;
  const rw = res && res.rework ? res.rework : null;
  const srcQ = F5.reworkSourceQty(reg), fifoQ = rw ? rw.fifoQty : 0, fifoC = rw ? rw.fifoCost : 0;
  const bf = reg.filter((r) => r.active === 'B/F').reduce((a, r) => a + num(r.bfCost), 0);
  const rwOut = sumOf(reg, 'writeOff') + sumOf(reg, 'returnedFG');
  const e12 = fifoC + bf, f12 = sumOf(reg, 'closingWIP') + sumOf(reg, 'carryIn') + rwOut;
  const comp = sumOf(reg, 'carryIn'), stepCarry = fl ? fl.totals.carryIn : 0;
  add('11', '5B · SL rework = SL chuyển FIFO', srcQ, fifoQ, stale ? 'RERUN FIFO' : Math.abs(fifoQ - srcQ) <= 0.000001 ? 'PASS' : 'CHECK', 'Sổ rework (không gồm tiêu dùng nội bộ) ↔ FIFO rework');
  if (rw && rw.consRows) add('11b', '5B · Tiêu dùng nội bộ (2B) – không qua FIFO rework', 'INFO', rw.consQty, 'INFO', 'Nợ 632 / Có 155 (JE07B) · tính ở STEP 5.2, không qua FIFO rework');
  add('12', '5B · FIFO + B/F = WIP rework cuối + chuyển vào', e12, f12, stale ? 'RERUN FIFO' : Math.abs(f12 - e12) <= 1 ? 'PASS' : 'CHECK', 'Không mất giá trị rework');
  add('13', '5B · Rework hoàn thành = chuyển vào STEP 4', comp, stepCarry, stale ? 'RERUN FIFO' : Math.abs(stepCarry - comp) <= 1 ? 'PASS' : 'CHECK', 'Giá trị lô rework vào STEP 4');
  { const ageN = num((d.rwCfg && d.rwCfg.agingMonths) || 3); const mb = (x) => (/^\d{4}-\d{2}$/.test(x) ? (+S.period.slice(0, 4) - +x.slice(0, 4)) * 12 + (+S.period.slice(5) - +x.slice(5)) : 0);
    const aged = reg.filter((r) => num(r.closingWIP) > 1 && mb(ttxt(r.originPeriod) || S.period) >= ageN);
    if (reg.length) add('13b', `5B · Rework treo từ ${ageN} tháng trở lên`, 0, aged.length, aged.length ? 'REVIEW' : 'PASS', aged.length ? `${A.fmtNum(aged.reduce((a, r) => a + num(r.closingWIP), 0))} VND – xử lý ở màn hình 5B (hoàn thành / trả về kho / ra chi phí)` : 'Không có'); }
  const conf = rw ? rw.conflicts : 0;
  add('14', '5B · Xung đột thứ tự thời gian', 0, conf, conf === 0 ? 'PASS' : 'BLOCK', rw && rw.mode === 'STRICT_DATE' ? `STRICT_DATE: bán hàng và rework chạy chung theo ngày (${rw.rawConflicts || 0} trường hợp đã xử lý)` : 'Phải bằng 0 ở chế độ MONTHLY');
  if (rw && rw.mode !== 'STRICT_DATE' && rw.lateLayers) add('14b', '5B · Rework lấy lớp hoàn thành sau ngày xuất', 0, rw.lateLayers, 'REVIEW', 'MONTHLY lấy lớp cũ nhất còn lại sau bán hàng – dùng STRICT_DATE để FIFO theo ngày xuất');
  const T = res ? res.totals : null;
  const rfA = rw ? num(rw.returnedFG) : 0;
  const f201 = T ? T.openA + (fl ? fl.totals.totalCost : 0) - T.cogsA - num(T.rwTot) + rfA - T.closeA : 0;
  add('15', 'Cầu nối TK 155 (gồm rework)', 0, f201, Math.abs(f201) <= 1 ? 'PASS' : 'REVIEW', 'Đầu kỳ + nhập kho − COGS − xuất rework + rework trả về kho − cuối kỳ');
  // audit F-17: VBA Control Center F200 "WIP 154 bridge (incl. 3B & Rework)"
  const s3 = d.step3, s4 = d.step4;
  if (res && s3 && fl && x.d3b && s4 && !s4.blocked) {
    const S3 = s3.summary;
    const f200 = num(s3.openingAmt) + num(S3.miAmt) + num(S3.soAmt) + num(s4.alloc622) + num(s4.alloc627) + fifoC + bf - num(S3.mrAmt) - fl.totals.totalCost - x.d3b.wf.finalClosing - sumOf(reg, 'closingWIP') - rwOut;
    add('15a', 'Cầu nối TK 154 (gồm 3B & rework)', 0, f200, Math.abs(f200) <= 1 ? 'PASS' : stale ? 'RERUN FIFO' : 'REVIEW', 'WIP đầu kỳ + B/F + MI + Stock Out + 622 + 627 + FG đi rework − MR − nhập kho − WIP cuối (sau 3B) − rework WIP cuối');
  }
  // v1.16.0 (audit ACC-07): materials still negative after 3B, with how long they have been held
  if (x.d3b && x.d3b.negHold && x.d3b.negHold.length) {
    const nh = x.d3b.negHold; const long = nh.filter((r) => r.streak >= 3); const open = long.filter((r) => !String(r.note || r.prevNote || '').trim());
    add('15c', '3B · WIP âm còn treo sau điều chỉnh', 0, nh.length, open.length ? 'REVIEW' : 'INFO', `${A.fmtNum(nh.reduce((a, r) => a + num(r.amt), 0))} VND · ${long.length} mã treo từ 3 kỳ · ${open.length} chưa giải trình – xem STEP 3B → tab WIP âm treo`);
  }
  if (res && x.tie) add('15b', 'Đối chiếu FAST 154 / 155 / 2294 / 632 / 511 / 5212 / 5213', 0, x.tie.diffs, x.tie.status === 'PASS' ? 'PASS' : x.tie.status === 'APPROVED' ? 'REVIEW' : x.tie.status === 'NOT ENTERED' ? 'REVIEW' : 'REVIEW', x.tie.status === 'NOT ENTERED' ? 'Chưa nhập số dư FAST' : x.tie.status === 'APPROVED' ? `Chênh lệch đã xác nhận bởi ${x.tie.approval.by}` : x.tie.diffs ? 'Lệch – cần xác nhận trước khi đóng kỳ' : 'Khớp FAST');
  add('16', 'FG History', 'PASS', hg.gate, hg.gate === 'PASS' ? 'PASS' : 'RERUN HISTORY', 'BUILD FG HISTORY sau FIFO');
  const f135 = recon.finalStatus;
  add('17', 'Cổng đóng kỳ', 'READY', res ? f135 : '', !res ? 'NOT RUN' : f135.startsWith('READY') ? (f135.includes('REVIEW') ? 'PASS WITH REVIEW' : 'PASS') : 'BLOCK', '05_RECONCILIATION dòng 49');
  const H = rows.map((r) => String(r.status || ''));
  const ok = H.filter((s) => s === 'PASS' || s === 'CURRENT' || s === 'INFO').length;
  const status = H.some((s) => s.startsWith('BLOCK') || s.startsWith('CHECK')) ? 'BLOCK' : H.some((s) => s === 'NOT RUN' || s.startsWith('RERUN')) ? 'RERUN REQUIRED' : H.some((s) => s.startsWith('REVIEW')) ? 'PASS WITH REVIEW' : 'PASS';
  const byNo = (no) => rows.find((r) => r.no === no) || { status: 'NOT RUN' };
  const op = d.fgOpen;
  const opSt = !op ? 'NOT LOADED' : op.status;
  const fifoNeedsRun = ['04', '05', '11', '14'].some((no) => !['PASS', 'INFO'].includes(byNo(no).status));
  const next = d.closed && d.closed.period === S.period ? `Kỳ đã đóng – tạo kỳ ${nextP(S.period)}`
    : opSt === 'NOT LOADED' ? 'Roll forward / import FG đầu kỳ'
      : !opSt.startsWith('VALIDATED') ? 'Validate FG đầu kỳ'
        : byNo('02').status !== 'PASS' ? 'Hoàn tất STEP 4 trước'
          : fifoNeedsRun ? 'Chạy FIFO COGS'
            : ['NOT RUN', 'RERUN 5R'].includes(byNo('09r').status) ? 'Chạy STEP 5R (hàng bán bị trả lại) ở màn hình 5R'
            : byNo('16').status !== 'PASS' ? 'Build FG History'
              : byNo('17').status.startsWith('PASS') ? 'CLOSE MONTH'
                : 'Xử lý cổng đóng kỳ (05_RECONCILIATION dòng 49)';
  return { rows, okText: `${ok} / ${rows.length} OK`, status: d.closed && d.closed.period === S.period ? 'CLOSED' : status, next };
}
const nextP = (p) => { let y = +p.slice(0, 4), m = +p.slice(5, 7) + 1; if (m > 12) { m = 1; y++; } return `${y}-${String(m).padStart(2, '0')}`; };

export function railStatus(S, D5) {
  const op = S.d.fgOpen;
  const s5o = !op ? 'NOT RUN' : op.status === 'VALIDATED' ? 'PASS' : op.status === 'VALIDATED WITH REVIEW' ? 'PASS WITH REVIEW' : op.status === 'BLOCKED' ? 'BLOCK' : 'NOT VALIDATED';
  const closed = S.d.closed && S.d.closed.period === S.period;
  const s5 = !D5.res ? 'NOT RUN' : D5.fresh !== 'CURRENT' ? 'RERUN REQUIRED' : D5.recon.e18;
  const s5r = returnStepStatus(S, D5);
  const s5c = closed ? 'CLOSED' : !D5.res ? 'NOT RUN' : D5.hg.gate !== 'PASS' ? 'RERUN HISTORY' : D5.recon.finalStatus;
  return { s5o, s5, s5r, s5c };
}

// ======================= 5.1 Opening FG =======================
const LAYER_T = { date: 'date', qty: 'qty', rm: 'num', a622: 'num', a627: 'num', tot: 'num', unitCost: 'num', price: 'qty', prov: 'num', status: 'status' };
const LAYER_W = { lid: 200, name: 220, msg: 260, prod: 150 };
export function viewOpen(el) {
  const S = A.S; const d = S.d; const op = d.fgOpen; const closed = d.closed && d.closed.period === S.period;
  const st = op ? op.stats || {} : {};
  el.innerHTML = `<section class="page">
    <header class="ph"><div><h1>STEP 5.1 · FG đầu kỳ theo lô</h1><p class="lead">Mỗi dòng là một lớp FIFO còn tồn (lô sản xuất) đầu kỳ ${esc(S.period)}. Tháng đầu tiên: import template; các tháng sau: roll forward từ FG cuối kỳ ${esc(prevPeriod(S.period))} (kỳ trước phải đã đóng).</p></div>
      <div class="result"><span>Trạng thái</span>${A.pill(op ? op.status : 'NOT LOADED')}<small>${op && op.validatedAt ? 'Validate ' + A.fmtTs(op.validatedAt) : ''}</small></div></header>
    ${closed ? `<div class="alert pass">Kỳ ${esc(S.period)} đã đóng – chỉ xem.</div>` : ''}
    <div class="row">
      <button class="btn" data-act="s5-roll" type="button">Roll forward từ ${esc(prevPeriod(S.period))}</button>
      <label class="btn ghost">Import file FG đầu kỳ…<input type="file" id="f-fgopen" accept=".xlsx,.xlsm,.xls" hidden></label>
      <button class="btn ghost" data-act="s5-template" type="button">Tải template</button>
      <button class="btn" data-act="s5-validate" type="button" ${op ? '' : 'disabled'}>Validate FG đầu kỳ</button>
    </div>
    ${op ? `<p class="muted">Nguồn: ${esc(op.source || '')} · nạp ${A.fmtTs(op.loadedAt)}</p>` : ''}
    <p class="muted">Dự phòng đầu kỳ (TK 2294) nạp ở tab <a href="#provision">5P · Dự phòng FG</a>.</p>
    <div class="kpis">${A.kpiN('Số lớp', st.layers)}${A.kpiN('Số lượng', st.qty)}${A.kpi('Giá trị FG đầu kỳ', st.amt ?? null, true)}${A.kpiN('BLOCK', st.block)}${A.kpiN('REVIEW', st.review)}</div>
    <div id="t-op"></div></section>`;
  el.querySelector('#f-fgopen').addEventListener('change', (e) => importOpenFile(e.target.files[0]));
  if (!op) { el.querySelector('#t-op').innerHTML = A.emptyNote('Chưa có FG đầu kỳ.'); return; }
  const cols = colsOf(F5.LAYER_FIELDS, F5.LAYER_HEADERS, LAYER_T, LAYER_W);
  A.mountTable(el.querySelector('#t-op'), { columns: cols, rows: op.rows, filterKey: 'status', height: 520, totals: ['qty', 'rm', 'a622', 'a627', 'tot'], onExport: A.exportTable('05_FG_OPENING', cols) });
}
async function importOpenFile(file) {
  if (!file || !A.guardEdit() || closedGuard()) return;
  const S = A.S;
  if (S.d.fgOpen && S.d.fgOpen.rows.length && !confirm('FG đầu kỳ đã có dữ liệu. Thay bằng file mới?')) return;
  await A.busy(`Đang đọc ${file.name}…`, async () => {
    try {
      const res = await A.parseFile(await file.arrayBuffer(), 'all');
      S.d.fgOpen = F5.importOpeningFG(res.grids, file.name, S.period);
      refreshFgRef(S);
      A.audit('STEP 5 - IMPORT OPENING FG', `${S.d.fgOpen.srcKind} | Layers=${S.d.fgOpen.stats.layers}; Amount=${A.fmtNum(S.d.fgOpen.stats.amt)}; File=${file.name}`);
      A.markDirty('fgOpen', 'fgRef', 'audit');
      A.toast(`Đã nạp ${S.d.fgOpen.stats.layers} lớp FG đầu kỳ. Bước tiếp: Validate.`, 'pass');
    } catch (e) { A.toast('Import FG đầu kỳ lỗi: ' + e.message, 'block'); }
  });
  A.render();
}
export function closedGuard() {
  const S = A.S;
  if (S.d.closed && S.d.closed.period === S.period) { A.toast(`Kỳ ${S.period} đã đóng. Mở lại kỳ (quản trị viên) nếu cần sửa.`, 'review'); return true; }
  return false;
}
export async function doRollOpen() {
  const S = A.S; const prev = prevPeriod(S.period);
  const pd = await A.loadPeriodData(prev);
  if (!pd || !pd.step5) { A.toast(`Kỳ ${prev} chưa có kết quả STEP 5 trên web. Dùng Import file FG đầu kỳ.`, 'block'); return; }
  let reason = '';
  if (!pd.closed || pd.closed.period !== prev) {
    reason = (prompt(`Kỳ ${prev} CHƯA ĐÓNG.\nQuy trình chuẩn: BUILD FG HISTORY → CLOSE MONTH → ROLL FORWARD.\nNhập lý do để vẫn roll forward (chỉ dùng khi thiết lập ban đầu / khôi phục), để trống để huỷ:`, '') || '').trim();
    if (!reason) return;
    A.audit('STEP 5 - ROLL FORWARD OVERRIDE', `Kỳ ${prev} chưa đóng. Lý do: ${reason}`);
  }
  if (S.d.fgOpen && S.d.fgOpen.rows.length && !confirm(`FG đầu kỳ đã có dữ liệu. Thay bằng FG cuối kỳ ${prev}?`)) return;
  try {
    // the provision balance at the previous close (layers + NRV approved there) becomes this period's opening provision
    S.d.fgOpen = F5.openingFromClosing(pd.step5, S.period, reason, nrvCarryAdd(pd.step5, pd.nrvDecision));
    S.d.fgOpen.provSource = carriedSource(pd.step5, pd.nrvDecision, prev, A.who());
    refreshFgRef(S);
    A.audit('STEP 5 - ROLL FORWARD OPENING FG', `Layers=${S.d.fgOpen.stats.layers}; Amount=${A.fmtNum(S.d.fgOpen.stats.amt)}`);
    A.markDirty('fgOpen', 'fgRef', 'audit');
    A.toast(`Đã roll forward ${S.d.fgOpen.stats.layers} lớp từ ${prev}. Bước tiếp: Validate.`, 'pass');
  } catch (e) { A.toast(e.message, 'block'); }
}
export function doValidateOpen() {
  const S = A.S;
  try {
    F5.validateOpeningFG(S.d.fgOpen, S.period);
    const st = S.d.fgOpen.stats;
    A.audit('STEP 5 - VALIDATE OPENING FG', `${S.d.fgOpen.status} | Layers=${st.layers}; Block=${st.block}; Review=${st.review}; Amount=${A.fmtNum(st.amt)}`);
    A.markDirty('fgOpen', 'audit');
    A.toast(`FG đầu kỳ: ${S.d.fgOpen.status} · BLOCK ${st.block} · REVIEW ${st.review}`, st.block ? 'block' : 'pass');
  } catch (e) { A.toast(e.message, 'block'); }
}
export async function doTemplate() {
  const S = A.S; const prev = prevPeriod(S.period);
  const pd = await A.loadPeriodData(prev);
  let rows = [];
  if (pd && pd.step5 && pd.step5.closing && confirm(`Điền sẵn template bằng FG cuối kỳ ${prev} (${pd.step5.closing.length} lớp)?`)) {
    // v1.14.76: 22 columns; provision includes the NRV approved at that close (same as the 5P carry), so Net Inventory = Total + Provision
    const add = nrvCarryAdd(pd.step5, pd.nrvDecision);
    rows = pd.step5.closing.map((c) => {
      const prov = num(c.prov) + num(add[c.lid]), q = num(c.qty), tot = num(c.tot);
      return [c.pc, typeof c.date === 'number' ? serialToISO(c.date) : c.date, c.mo, c.prod, c.name, c.loc, c.unit, c.qty,
        c.splitOK ? num(c.rmPC) : '', c.splitOK ? num(c.rmSO) : '', c.rm, c.a622, c.a627, c.tot, q ? Math.round(tot / q * 100) / 100 : '', c.price,
        '', prov, tot + prov, c.cons, `05_FG_CLOSING ${prev} | ${c.lid}`, ''];
    });
  }
  await A.exportBook(`SVL_FG_Opening_Import_Template_v2_${S.period}.xlsx`, [{ name: 'FG_OPENING', keep: true, header: 4, aoa: [[F5.TPL_MARKER, 'v2', 'SVL - OPENING FINISHED GOODS BY PRODUCTION LOT (IMPORT TEMPLATE FOR STEP 5)'], ['Opening Period', '', S.period, 'Source Closing', prev, 'Prepared By', '', 'Prepared At'], ['Mỗi dòng là một lô còn tồn. Bắt buộc: PC No., Layer Date, Product Code, Qty, RM / 622 / 627 / Total Amount. RM cost, RM cost (Stock out), Unit Cost, Provision USD, Net Inventory: không bắt buộc. Không đổi tiêu đề dòng 4 và dấu A1. Hướng dẫn: sheet HUONG_DAN.'], F5.TPL_HEADERS, ...rows], cols: [15, 11, 17, 19, 32, 12, 7, 10, 16, 18, 17, 16, 16, 17, 14, 11, 15, 17, 18, 13, 22, 24] }, TPL.fgOpeningGuide(S.period)]);
}

// ======================= 5.2 FIFO COGS =======================
export function viewFIFO(el) {
  const S = A.S; const d = S.d; const D = A.derived(); const D5 = D.d5; const res = D5.res; const c = D5.controls;
  const conf = cfg(S); const tab = S.tab5 && S.tab5 !== 'prov' ? S.tab5 : 'sales'; const edit = A.canEdit(); // 'prov' moved to 5P (v1.14.71)
  const T = res ? res.totals : null;
  el.innerHTML = `<section class="page">
    <header class="ph"><div><h1>STEP 5.2 · FIFO giá vốn &amp; FIFO rework</h1><p class="lead">FG đầu kỳ + nhập kho từ STEP 4 → xuất bán theo FIFO từng sản phẩm (lớp cũ nhất trước: ngày lô, đầu kỳ trước sản xuất). Sau đó FG xuất đi rework lấy tiếp theo FIFO từ lớp còn lại (5B).</p></div>
      <div class="result"><span>Kết quả</span>${A.pill(c.status)}<small>${esc(c.okText)}</small></div></header>
    <div class="toolbar">
    <div class="row">
      <label>Chế độ FIFO <select id="s5-mode" ${edit ? '' : 'disabled'}>${['MONTHLY', 'STRICT_DATE'].map((m) => `<option ${conf.mode === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>Chi phí bán hàng ước tính (NRV) <input id="s5-rate" inputmode="decimal" value="${(sellRate(S) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}" ${edit ? '' : 'disabled'} style="width:70px;text-align:right"> % doanh thu</label>
      <button class="btn" data-act="s5-run" type="button">RUN FIFO COGS</button>
      <span class="spacer"></span><span class="muted tb-status">${res ? `Chạy ${A.fmtTs(res.runAt)} · ${res.runSeconds}s · ${A.pill(D5.fresh)}` : 'Chưa chạy'}</span>
    </div>
    <p class="muted tb-note">${conf.mode === 'STRICT_DATE' ? '<b>STRICT_DATE</b> = FIFO theo ngày: dòng bán (ngày Bill / hoá đơn) và phiếu xuất rework (ngày xuất) chạy chung theo thứ tự thời gian; mỗi sự kiện chỉ dùng lớp có ngày ≤ ngày của nó.' : '<b>MONTHLY</b> = FIFO theo tháng, tách theo hoá đơn: lần lượt từng dòng hoá đơn trong tháng (theo ngày) lấy lô cũ nhất còn tồn; một hoá đơn lấy nhiều lô thì tự tách thành nhiều dòng ở tab FIFO detail (gắn tháng, hoá đơn, khách, lô). Tổng giá vốn tháng giống workbook Excel; lô sản xuất trong tháng dùng được cho mọi hoá đơn của tháng. Phân bổ theo lô xem thêm ở 4.4 → Phân bổ giá vốn theo hoá đơn.'}</p>
    </div>
    ${res && D5.fresh !== 'CURRENT' ? `<div class="alert review"><b>STEP 5 OUTDATED:</b> ${esc(D5.stale)}. Chạy lại theo thứ tự (STEP 4 nếu cần) → RUN FIFO COGS → BUILD FG HISTORY.</div>` : ''}
    ${D5.dups.pending ? `<div class="alert review">Còn <b>${D5.dups.pending}</b> dòng doanh thu nghi trùng trong kỳ chưa xác nhận – đang được tính FIFO như dòng thật (giống Excel). <a href="#sales">Xác nhận ở 4.1 → Nghi trùng</a>. Chưa xác nhận thì không đóng kỳ được.</div>` : ''}
    ${T ? (() => { const op = (x) => `<i class="op" aria-hidden="true">${x}</i>`; return `<div class="kpis kpi-flow">${A.kpi('FG đầu kỳ', T.openA, false, { tone: 'base', sub: 'Lớp FIFO đầu kỳ' })}${op('+')}${A.kpi('Nhập kho (STEP 4)', T.prodA, false, { tone: 'in', sub: 'Giá thành nhập kho' })}${op('−')}${A.kpi('Giá vốn bán ra (FIFO)', T.cogsA + num(T.retA), true, { tone: 'out', sub: `${A.fmtNum(T.cogsQ) || 0} sp xuất bán` })}${res.withReturns ? op('+') + A.kpi('Giảm giá vốn hàng trả lại (5R)', num(T.retA), false, { tone: 'in', sub: `Giá vốn thuần 632: ${A.fmtNum(T.cogsA)}` }) : ''}${op('−')}${A.kpi('Chuyển rework (5B)', num(T.rwTot), false, { tone: 'out', sub: 'FG xuất đi rework' })}${op('=')}${A.kpi('FG cuối kỳ', T.closeA, true, { tone: 'res', sub: `${A.fmtNum(T.layers) || 0} lớp còn tồn` })}</div>`; })() : ''}
    ${res && D5.fresh === 'CURRENT' && D5.retStale ? `<div class="alert review"><b>Bước tiếp: STEP 5R.</b> Kết quả 5.2 chỉ gồm bán hàng. Kỳ có ${salesReturnsInPeriod(S).length} dòng hàng bán bị trả lại – chạy riêng ở <a href="#salesreturn">màn hình 5R</a> (${esc(D5.retStale)}).</div>` : ''}
    <p class="muted">Việc tiếp theo: <b>${esc(c.next)}</b></p>
    <details ${String(c.status).startsWith('PASS') ? '' : 'open'}><summary>Checkpoint STEP 5 (${esc(c.okText)})</summary>${A.cpTable(c.rows)}${step5Detail(res, c.rows, S)}</details>
    ${res ? tabsHTML(tab, [['sales', 'Giá vốn theo dòng bán'], ['detail', 'FIFO detail'], ['ledger', 'FG ledger'], ['closing', 'FG cuối kỳ'], ['sum', 'Tổng hợp theo SP'], ['rw', 'FIFO rework'], ['xnt', 'Nhập – xuất – tồn'], ['rec', 'Đối chiếu']], 'data-tab5') : ''}
    <div id="t5"></div></section>`;
  const modeSel = el.querySelector('#s5-mode');
  const rateIn = el.querySelector('#s5-rate');
  if (rateIn) rateIn.addEventListener('change', () => { if (!A.guardEdit()) return; const v = A.parseNum(rateIn.value, 'Tỷ lệ NRV'); if (v === undefined || v < 0 || v >= 100) { A.render(); return; } S.d.s5cfg = { ...cfg(S), sellCostRate: v / 100 }; A.audit('STEP 5 CONFIG', `NRV selling cost = ${v}%`); A.markDirty('s5cfg', 'audit'); A.render(); });
  modeSel.addEventListener('change', () => { if (!A.guardEdit()) return; S.d.s5cfg = { ...conf, mode: modeSel.value }; A.audit('STEP 5 CONFIG', `FIFO Mode = ${modeSel.value}`); A.markDirty('s5cfg', 'audit'); A.render(); });
  el.querySelectorAll('[data-tab5]').forEach((b) => b.addEventListener('click', () => { S.tab5 = b.dataset.tab5; A.render(); }));
  const box = el.querySelector('#t5');
  if (!res) { box.innerHTML = A.emptyNote('Chưa chạy FIFO COGS.'); return; }
  if (tab === 'sales') {
    const cols = colsOf(F5.SALES_VIEW_FIELDS, F5.SALES_VIEW_HEADERS, { date: 'date', qty: 'qty', usd: 'num', vnd: 'num', provRev: 'num', fq: 'qty', rm: 'num', c622: 'num', c627: 'num', tot: 'num', unit: 'num', status: 'status', seq: 'int', dbRow: 'int' }, { name: 220, msg: 260, key: 300, cust: 180, edNo: 150, provRev: 140, custItem: 160 });
    const ov = d.fifoOverrides || {};
    const rows = res.sales.filter((s) => s.book !== 'RETURNS').map((s) => ({ ...s, ovr: ov[s.key] || '' }));
    const ci = cols.findIndex((x) => x.key === 'ovr'); cols[ci] = { ...cols[ci], editable: edit, options: ['FIFO COGS', 'NO COGS', 'REVIEW'] };
    box.innerHTML = '<p class="muted">Cột Override Treatment là ô nhập duy nhất (FIFO COGS / NO COGS / REVIEW), giữ theo Line Key khi chạy lại. Thay đổi có hiệu lực ở lần RUN FIFO COGS tiếp theo.</p><div id="t5s"></div>';
    A.mountTable(box.querySelector('#t5s'), { columns: cols, rows, filterKey: 'status', height: 520, totals: ['qty', 'usd', 'vnd', 'fq', 'rm', 'c622', 'c627', 'tot'], onExport: A.exportTable('05_SALES_COGS', cols),
      onEdit: !edit ? undefined : (row, key, val) => { const o = S.d.fifoOverrides || (S.d.fifoOverrides = {}); if (val) o[row.key] = val; else delete o[row.key]; row.ovr = val; A.audit('STEP 5 OVERRIDE', `${row.key} = ${val || '(xoá)'}`); A.markDirty('fifoOverrides', 'audit'); } });
  } else if (tab === 'detail') {
    const cols = [{ key: 'saleDate', label: 'Ngày HĐ', type: 'date', width: 95 }, { key: 'inv', label: 'Hoá đơn', width: 150 }, { key: 'cust', label: 'Khách hàng', width: 180 }, { key: 'srcPeriod', label: 'Kỳ nhập lô', width: 85 },
      ...colsOf(F5.DETAIL_FIELDS, F5.DETAIL_HEADERS, { date: 'date', layerQty: 'qty', qty: 'qty', rm: 'num', a622: 'num', a627: 'num', tot: 'num', unit: 'num', left: 'qty', seq: 'int', line: 'int' }, { lid: 220 })];
    A.mountTable(box, { columns: cols, rows: res.detail, filterKey: 'take', height: 520, totals: ['qty', 'rm', 'a622', 'a627', 'tot'], onExport: A.exportTable('05_FIFO_DETAIL', cols) });
  } else if (tab === 'ledger') {
    const cols = colsOf(F5.LEDGER_FIELDS, F5.LEDGER_HEADERS, { date: 'date', qtyIn: 'qty', rm: 'num', a622: 'num', a627: 'num', tot: 'num', unitCost: 'num', qtyOut: 'qty', rmOut: 'num', o622: 'num', o627: 'num', totOut: 'num', remQ: 'qty', remTot: 'num', seq: 'int' }, { lid: 220, name: 220, flag: 260 });
    A.mountTable(box, { columns: cols, rows: res.ledger, filterKey: 'source', height: 520, totals: ['qtyIn', 'tot', 'qtyOut', 'totOut', 'remQ', 'remTot'], onExport: A.exportTable('05_FG_LEDGER', cols) });
  } else if (tab === 'closing') {
    const cols = [...colsOf(F5.LAYER_FIELDS, F5.LAYER_HEADERS, LAYER_T, LAYER_W), { key: 'nrvUnit', label: 'NRV / đv (VND)', type: 'num', width: 120 }, { key: 'provNeed', label: 'Dự phòng đề xuất (VND)', type: 'num', width: 150 }];
    A.mountTable(box, { columns: cols, rows: res.closing, filterKey: 'status', height: 520, totals: ['qty', 'rm', 'a622', 'a627', 'tot', 'provNeed'], onExport: A.exportTable('05_FG_CLOSING', cols) });
    box.insertAdjacentHTML('afterbegin', `<p class="muted">NRV = giá bán (Price Master × tỷ giá) × (1 − ${(sellRate(S) * 100).toLocaleString('vi-VN')}% chi phí bán hàng ước tính). Dự phòng đề xuất theo lớp = dự phòng đã ghi + max(0, giá vốn còn − NRV); dương = trích thêm, âm = hoàn nhập. Tổng: <b>${A.fmtNum(res.totals.nrvProv || 0)}</b> VND.</p>`);
  } else if (tab === 'sum') {
    const t = { openQ: 'qty', openA: 'num', prodQ: 'qty', prodA: 'num', cogsQ: 'qty', cogsRM: 'num', cogs622: 'num', cogs627: 'num', cogsA: 'num', closeQ: 'qty', closeA: 'num', eligQ: 'qty', layers: 'int', status: 'status', rwQ: 'qty', rwRM: 'num', rw622: 'num', rw627: 'num', rwTot: 'num', rollStatus: 'status' };
    const cols = colsOf(F5.SUM_FIELDS, F5.SUM_HEADERS, t, { name: 220, msg: 220 });
    A.mountTable(box, { columns: cols, rows: res.summary, filterKey: 'status', height: 520, totals: ['openQ', 'openA', 'prodQ', 'prodA', 'cogsQ', 'cogsA', 'closeQ', 'closeA', 'rwQ', 'rwTot'], onExport: A.exportTable('05_COGS_SUMMARY', cols) });
  } else if (tab === 'rw') {
    const rw = res.rework;
    if (!rw) { box.innerHTML = A.emptyNote('Kỳ này không có FG xuất rework (sổ 2B trống).'); return; }
    const rr = (r) => `<tr><td>${esc(r.label)}</td><td class="r">${A.cpVal(r.expected)}</td><td class="r">${A.cpVal(r.result)}</td><td class="r">${A.cpVal(r.diff)}</td><td>${A.pill(r.status)}</td><td class="muted">${esc(r.note || '')}</td></tr>`;
    box.innerHTML = `<h2>Batch 8 – FIFO rework <small>${A.pill(rw.gate8)}</small></h2><table class="cp"><thead><tr><th>Kiểm soát</th><th class="r">Kỳ vọng / Nguồn</th><th class="r">Kết quả</th><th class="r">Chênh lệch</th><th>Trạng thái</th><th>Ghi chú</th></tr></thead><tbody>${rw.batch8.map(rr).join('')}</tbody></table>
      <h2>Kiểm soát rework</h2><table class="cp"><tbody>${rw.control.map((r) => `<tr><td>${esc(r.label)}</td><td class="r">${A.cpVal(r.value)}</td><td class="muted">${esc(r.note)}</td><td>${A.pill(r.status)}</td></tr>`).join('')}</tbody></table>
      <h2>Chi tiết FIFO rework</h2><div id="t5r"></div>`;
    const cols = colsOf(F5.RWF_FIELDS, F5.RWF_HEADERS, { issueDate: 'date', layerDate: 'date', layerQty: 'qty', qty: 'qty', rm: 'num', a622: 'num', a627: 'num', tot: 'num', unit: 'num', seq: 'int' }, { rid: 280, lid: 220 });
    A.mountTable(box.querySelector('#t5r'), { columns: cols, rows: rw.rows, height: 360, totals: ['qty', 'rm', 'a622', 'a627', 'tot'], onExport: A.exportTable('05_FG_REWORK_FIFO', cols) });
  } else if (tab === 'xnt') {
    const rf = res.rollforward || { rows: [], total: {} };
    const t = Object.fromEntries(['openQ', 'inQ', 'outQ', 'balQ', 'chkQ'].map((k) => [k, 'qty']).concat(['openA', 'inA', 'outA', 'balA', 'chkA'].map((k) => [k, 'num'])));
    const cols = colsOf(F5.XNT_FIELDS, F5.XNT_HEADERS, t, { name: 260 });
    box.innerHTML = '<p class="muted">Tồn kho thành phẩm theo mã (đầu kỳ / nhập / xuất bán / tồn). Cột “check vs lots” = phần chênh với tồn theo lô – khác 0 khi có FG xuất rework.</p><div id="t5x"></div>';
    A.mountTable(box.querySelector('#t5x'), { columns: cols, rows: rf.rows, height: 520, totals: ['openQ', 'openA', 'inQ', 'inA', 'outQ', 'outA', 'balQ', 'balA', 'chkQ', 'chkA'], onExport: A.exportTable('05_FG_ROLLFORWARD', cols) });
  } else if (tab === 'rec') {
    box.innerHTML = recTable(res.rec, [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], REC_LABELS) + `<p class="muted">Run snapshot: chế độ ${esc(res.mode)} · ${res.openLayers} lớp đầu kỳ · override dùng ${res.overridesUsed} · kết quả ${esc(res.runResult)}</p>`;
  }
}
const RET_SALES_COLS = () => [...F4.SALES_FIELDS.map((f, i) => ({ key: f, label: F4.SALES_HEADERS[i], type: f === 'invDate' ? 'date' : ['fx', 'qty', 'unitPrice'].includes(f) ? 'qty' : ['amtUSD', 'amtVND'].includes(f) ? 'num' : 'text', width: f === 'prodName' ? 220 : f === 'customer' ? 180 : f === 'remark' ? 260 : 110 })),
  { key: 'billDate', label: 'Bill Date', type: 'date', width: 100 }, { key: 'origInv', label: 'Original Invoice No.', width: 140 }];
/** STEP 5R · Hàng bán bị trả lại & giảm giá – own file, own database, own run, own FAST accounts (5212 / 5213). */
export function viewReturns(el) {
  const S = A.S; const d = S.d; const D5 = A.derived().d5; const res = D5 && D5.res;
  const bk = books(S); const rb = F5.revenueBooks(bk.sales, bk.returns, S.period, d.dupDecisions);
  const src = salesReturnsInPeriod(S);
  const status = returnStepStatus(S, D5);
  const st = d.returnsImport; const closed = d.closed && d.closed.period === S.period;
  const tab = S.tab5r || (bk.returns.length || st ? 'run' : 'import');
  const ran = res && res.withReturns;
  const rc = ran && res.returnControl ? res.returnControl : { rows: [], total: src.length, processed: 0, blocked: 0, review: 0, qty: 0, cogsReversal: 0, status: src.length ? 'NOT RUN' : 'PASS' };
  el.innerHTML = `<section class="page">
    <header class="ph"><div><h1>STEP 5R · Hàng bán bị trả lại &amp; giảm giá</h1><p class="lead">Tách riêng khỏi doanh thu bán hàng: file riêng, dữ liệu riêng, bước chạy riêng và đối chiếu FAST riêng. <b>SALES RETURN → TK 5212</b> (có số lượng: nhập lại kho theo giá vốn hoá đơn gốc, giảm 632). <b>CREDIT NOTE → TK 5213</b> (giảm giá, không nhập kho).</p></div>
      <div class="result"><span>Kết quả STEP 5R</span>${A.pill(status)}<small>${src.length} dòng trả lại có số lượng trong kỳ</small></div></header>
    ${closed ? `<div class="alert pass">Kỳ ${esc(S.period)} đã đóng – chỉ xem.</div>` : ''}
    ${bk.usingLegacy ? `<div class="alert review">Đang đọc <b>${bk.legacyCount}</b> dòng trả lại / giảm giá từ Sales Database cũ (trước v1.11). Lần Validate &amp; Save tiếp theo (ở đây hoặc 4.1) sẽ chuyển hẳn chúng sang dữ liệu trả lại riêng.</div>` : ''}
    <div class="kpis">${A.kpi('5212 · Hàng bán bị trả lại', rb.a5212)}${A.kpi('5213 · Giảm giá hàng bán', rb.a5213)}${A.kpiN('Dòng trả lại có SL', src.length)}${A.kpiN('SL nhập lại kho', rb.physicalQty)}${A.kpi('Giảm giá vốn (632)', ran ? -rc.cogsReversal : null, true)}<div class="kpi"><span>Return control</span><b>${A.pill(ran ? rc.status : status)}</b></div></div>
    ${tabsHTML(tab, [['run', 'Xử lý giá vốn (RUN 5R)'], ['import', 'Import & Validate'], ['db', `Dữ liệu trả lại / giảm giá (${bk.returns.length})`]], 'data-tab5r')}
    <div id="t5r-box"></div>
  </section>`;
  el.querySelectorAll('[data-tab5r]').forEach((b) => b.addEventListener('click', () => { S.tab5r = b.dataset.tab5r; A.render(); }));
  const box = el.querySelector('#t5r-box');
  if (tab === 'import') {
    box.innerHTML = `<div class="row"><label>Chế độ <select id="r-mode"><option>YTD</option><option>MONTHLY</option></select></label>
      <label class="btn">Chọn file hàng trả lại / giảm giá…<input type="file" id="f-ret" accept=".xlsx,.xlsm,.xls,.xlsb" hidden></label><button class="btn ghost" type="button" data-act="ret-tpl">Tải template (có hướng dẫn)</button>
      <button class="btn" type="button" data-act="ret-save" ${st && st.rows.length && !String(st.status).includes('SAVED') && !closed ? '' : 'disabled'}>Validate &amp; Save</button>
      <span class="muted">${st ? `${esc(st.fileName || '')} · ${esc(st.mode || '')} · ${A.pill(st.status)}` : 'Chưa import.'}</span></div>
      <p class="muted">Cùng cấu trúc cột với file doanh thu (Invoice Date, Customer, Product Number, Quantity, Amount USD / VND, SI Invoice No., Transaction Type; nên có <b>Original Invoice No.</b> và Bill Date). Chỉ nhận dòng <b>SALES RETURN</b> (SL âm, hoặc chỉ có tiền) và <b>CREDIT NOTE</b>; dòng bán hàng thường bị bỏ qua, nên dùng được cả file ERP xuất chung. Validate &amp; Save thay toàn bộ dòng trả lại cũ trong khoảng ngày của file (YTD: từ 01/01 đến hết kỳ).</p><div id="t-rstg"></div>`;
    box.querySelector('#f-ret').addEventListener('change', (e) => importReturnsFile(e.target.files[0], box.querySelector('#r-mode').value));
    if (st && st.rows.length) {
      const cols = [...RET_SALES_COLS(), { key: 'validStat', label: 'Validation', type: 'status', width: 100 }, { key: 'validMsg', label: 'Validation Message', width: 320 }, { key: 'txnKey', label: 'Transaction Key', width: 220 }, { key: 'saveStat', label: 'Save', width: 80 }];
      A.mountTable(box.querySelector('#t-rstg'), { columns: cols, rows: st.rows, filterKey: 'validStat', height: 480, totals: ['qty', 'amtUSD', 'amtVND'], onExport: A.exportTable('05R_RETURNS_IMPORT', cols) });
    }
    return;
  }
  if (tab === 'db') {
    if (!bk.returns.length) { box.innerHTML = A.emptyNote('Chưa có dữ liệu hàng trả lại / giảm giá.'); return; }
    const rows = bk.returns.map((r) => ({ ...r, acc: bookOf(r), kind: utxt(r.tranType) === 'CREDIT NOTE' ? 'Giảm giá' : num(r.qty) < 0 ? 'Trả hàng (có SL)' : 'Chỉ giảm tiền' }));
    const cols = [{ key: 'acc', label: 'TK', width: 60 }, { key: 'kind', label: 'Loại', width: 130 }, ...RET_SALES_COLS(), { key: 'validResult', label: 'Validation', type: 'status', width: 100 }, { key: 'validMsg', label: 'Validation Message', width: 300 }, { key: 'txnKey', label: 'Transaction Key', width: 220 }];
    box.innerHTML = `<p class="muted">${d.returnsDB ? `Lưu lần cuối ${A.fmtTs(d.returnsDB.savedAt)}${d.returnsDB.migratedFrom ? ' · chuyển từ Sales Database cũ' : ''}` : 'Đọc từ Sales Database cũ'} · ${bk.returns.length} dòng (mọi kỳ). Dữ liệu được mang sang kỳ sau. Dòng SALES RETURN chỉ có tiền (không SL) vẫn vào TK 5212; nếu FAST hạch toán là giảm giá thì sửa Transaction Type thành CREDIT NOTE ở file nguồn.</p><div id="t-rdb"></div>`;
    A.mountTable(box.querySelector('#t-rdb'), { columns: cols, rows, filterKey: 'acc', height: 520, totals: ['qty', 'amtUSD', 'amtVND'], onExport: A.exportTable('05R_RETURNS_DATA', cols) });
    return;
  }
  // run tab
  const ready = res && D5.fresh === 'CURRENT';
  box.innerHTML = `<div class="row"><button class="btn" data-act="s5r-run" type="button" ${src.length && ready && !closed ? '' : 'disabled'}>RUN STEP 5R · Hàng bán bị trả lại</button>
      <span class="muted">${ran ? `Chạy ${A.fmtTs(res.runAt)}` : ''} Thứ tự: STEP 5.2 RUN FIFO (bán hàng) → <b>RUN STEP 5R</b> → STEP 5.3 BUILD FG HISTORY → CLOSE MONTH.</span></div>
    ${!src.length ? `<div class="alert pass">Kỳ này không có hàng bán bị trả lại có số lượng – không có giá vốn cần xử lý.${rb.n5212 + rb.n5213 ? ` Giảm trừ chỉ có tiền: 5212 = ${A.fmtNum(rb.a5212)} · 5213 = ${A.fmtNum(rb.a5213)} VND, đối chiếu FAST ở STEP 5.3.` : ''}</div>`
      : !res ? '<div class="alert review"><b>Chưa chạy STEP 5.2.</b> Chạy RUN FIFO COGS (bán hàng) trước – STEP 5R cần giá vốn của hoá đơn gốc.</div>'
        : D5.fresh !== 'CURRENT' ? `<div class="alert review"><b>STEP 5.2 OUTDATED.</b> ${esc(D5.stale || 'Dữ liệu đầu vào đã thay đổi')}. Chạy lại RUN FIFO COGS rồi RUN STEP 5R.</div>`
          : !ran ? `<div class="alert review"><b>Chưa chạy STEP 5R</b> sau lần RUN FIFO gần nhất (${A.fmtTs(res.runAt)}). Bấm <b>RUN STEP 5R</b>.</div>`
            : D5.retStale ? `<div class="alert review"><b>STEP 5R cần chạy lại:</b> ${esc(D5.retStale)}.</div>`
              : rc.blocked ? `<div class="alert block"><b>Còn ${rc.blocked} dòng trả lại chưa xử lý.</b> Chọn hoá đơn gốc hoặc nhập đơn giá vốn ở bảng "Xử lý dòng trả lại" bên dưới, rồi RUN STEP 5R lại.</div>`
                : rc.review ? `<div class="alert review"><b>${rc.review} dòng trả lại cần xác nhận</b> (tự khớp hoá đơn gần nhất hoặc đơn giá nhập tay) – xem bảng "Xử lý dòng trả lại".</div>`
                  : '<div class="alert pass"><b>STEP 5R PASS.</b> Toàn bộ hàng trả lại đã khớp hoá đơn gốc và giảm giá vốn đúng giá gốc.</div>'}
    <h2>Hàng trả lại có số lượng (giá vốn)</h2><div id="t5r-main"></div>
    <h2>Giảm trừ chỉ có tiền trong kỳ (không nhập kho)</h2><div id="t5r-amt"></div>`;
  const amtRows = returnsInPeriod(S).filter((r) => !(utxt(r.tranType) === 'SALES RETURN' && num(r.qty) < 0)).map((r) => ({ ...r, acc: bookOf(r), recog: F5.saleDate(r) }));
  const ac = [{ key: 'acc', label: 'TK', width: 60 }, { key: 'recog', label: 'Ngày ghi nhận', type: 'date', width: 100 }, { key: 'invNo', label: 'Số chứng từ', width: 140 }, { key: 'customer', label: 'Khách hàng', width: 200 }, { key: 'tranType', label: 'Transaction Type', width: 120 }, { key: 'prodName', label: 'Diễn giải', width: 320 }, { key: 'amtUSD', label: 'USD', type: 'num', width: 110 }, { key: 'amtVND', label: 'VND', type: 'num', width: 140 }, { key: 'origInv', label: 'HĐ gốc', width: 130 }];
  if (amtRows.length) A.mountTable(box.querySelector('#t5r-amt'), { columns: ac, rows: amtRows, filterKey: 'acc', height: Math.min(360, 30 * amtRows.length + 110), totals: ['amtUSD', 'amtVND'], onExport: A.exportTable('05R_AMOUNT_ONLY', ac) });
  else box.querySelector('#t5r-amt').innerHTML = A.emptyNote('Không có.');
  if (!ran || !rc.rows.length) { box.querySelector('#t5r-main').innerHTML = A.emptyNote(src.length ? 'Chưa chạy STEP 5R.' : 'Không có.'); return; }
  const rt = { seq: 'int', date: 'date', returnQty: 'qty', cogsRM: 'num', cogs622: 'num', cogs627: 'num', cogsTotal: 'num', status: 'status' };
  const cols = colsOf(F5.RETURN_FIELDS, F5.RETURN_HEADERS, rt, { returnInv: 140, customer: 180, productName: 220, originalInv: 160, layerId: 220, message: 320 });
  A.mountTable(box.querySelector('#t5r-main'), { columns: cols, rows: rc.rows, filterKey: 'status', height: Math.min(560, 30 * rc.rows.length + 110), totals: ['returnQty', 'cogsRM', 'cogs622', 'cogs627', 'cogsTotal'], onExport: A.exportTable('05_SALES_RETURN', cols) });
  resolvePanel(el, S, res, rc);
}
async function importReturnsFile(file, mode) {
  if (!file || !A.guardEdit() || closedGuard()) return;
  await A.busy(`Đang đọc ${file.name}…`, async () => {
    try {
      const res = await A.parseFile(await file.arrayBuffer(), 'all');
      const st = F4.importSales(res.grids, file.name, mode, A.S.period);
      const n = F4.bookRows(st, 'RETURNS').take.length;
      A.S.d.returnsImport = st;
      A.audit('RETURNS IMPORT', `${file.name} · ${mode} · ${st.rows.length} dòng (trả lại / giảm giá ${n})`);
      A.markDirty('returnsImport', 'audit');
      A.toast(n ? `Đã import ${n} dòng trả lại / giảm giá${st.rows.length > n ? ` (bỏ qua ${st.rows.length - n} dòng bán hàng)` : ''}. Bước tiếp: Validate & Save.` : 'File không có dòng SALES RETURN / CREDIT NOTE nào.', n ? 'pass' : 'review');
    } catch (e) { A.toast('Import hàng trả lại lỗi: ' + e.message, 'block'); }
  });
  A.render();
}
export function doReturnsSave() {
  const S = A.S; const d = S.d;
  if (closedGuard()) return;
  try {
    P2.migrateLegacyReturns(S);
    const pv = F4.salesSavePreview(d.returnsImport, d.returnsDB, S.period, { book: 'RETURNS' });
    if (pv.from !== null && !confirm(`Validate & Save hàng trả lại / giảm giá (${pv.mode})\n\nThay thế dòng trả lại cũ từ ${serialToISO(pv.from)} đến ${serialToISO(pv.to)}: ${pv.replaced} dòng\nThêm mới từ file: ${pv.inserted} dòng${pv.skipped ? `\nBỏ qua ${pv.skipped} dòng bán hàng (thuộc 4.1)` : ''}\nGiữ nguyên ngoài khoảng: ${pv.kept} dòng\n\nTiếp tục?`)) return;
    const r = F4.validateSaveSales(d.returnsImport, d.returnsDB, S.period, { book: 'RETURNS' });
    d.returnsDB = r.db; // own database: Price Master, STEP 4 and STEP 5.2 are not affected, only STEP 5R and the 5212 / 5213 tie
    A.audit('RETURNS VALIDATE & SAVE', `${r.stats.mode} ${serialToISO(r.stats.from)}→${serialToISO(r.stats.to)}: lưu ${r.stats.saved} dòng; bỏ qua (bán hàng) ${r.stats.skipped}; PASS ${r.stats.pass}; REVIEW ${r.stats.review}; thay thế ${r.stats.replaced}`);
    A.markDirty('returnsImport', 'returnsDB', 'audit');
    const n = salesReturnsInPeriod(S).length;
    A.toast(`Đã lưu ${r.stats.saved} dòng trả lại / giảm giá (REVIEW ${r.stats.review}, thay thế ${r.stats.replaced}).${n ? ` Kỳ có ${n} dòng trả lại có SL → RUN STEP 5R.` : ''}`, r.stats.review ? 'review' : 'pass');
    S.tab5r = 'run';
  } catch (e) { A.toast('Validate & Save hàng trả lại lỗi: ' + e.message, 'block'); }
}
/** v1.14.19 (audit P0-02) / v1.14.41: a manual unit cost needs a second person; the receipt in approvals decides. */
function approvalCell(key, m, edit, approvals) {
  if (!m || !(num(m.unitCost) > 0)) return '';
  const r = (approvals || {})[approvalDocId(ACTION_MANUAL_COST, key)];
  if (isApprovedFor(r, m)) return `<div class="muted">Đã duyệt: ${esc(r.approvedByEmail)}</div>`;
  if (!A.cloudOn()) return '<div class="muted">Cần đăng nhập Google để gửi / duyệt</div>';
  if (r && r.status === 'REQUESTED' && r.canonical === canonicalManualCost(m)) {
    if (utxt(r.requestedByEmail) === utxt(A.who())) return '<div class="muted">Chờ người khác duyệt</div>';
    return edit ? ' <button class="btn sm" type="button" data-5r-approve>Duyệt</button>' : '<div class="muted">Chờ duyệt</div>';
  }
  return '<div class="muted">Chưa có duyệt hợp lệ – bấm Lưu để gửi duyệt</div>';
}
/** STEP 5R resolution: original invoice or manual unit cost per return line (stored in returnMatches, rerun FIFO to apply). */
function resolvePanel(el, S, res, rc) {
  const d = S.d; const M = d.returnMatches || {};
  const edit = A.canEdit() && !(d.closed && d.closed.period === S.period);
  const need = rc.rows.filter((r) => r.status !== 'PROCESSED' || M[r.key]);
  if (!need.length) return;
  const inv = new Map(); // invoices of this period per product (FIFO lines) as suggestions
  for (const x of res.sales) if (x.fin === 'FIFO COGS' && num(x.fq) > 0 && x.inv) { const k = utxt(x.prod); if (!inv.has(k)) inv.set(k, new Set()); inv.get(k).add(x.inv); }
  el.querySelector('.page').insertAdjacentHTML('beforeend', `<h2>Xử lý dòng trả lại</h2>
    <p class="muted">Dòng <b>BLOCK</b>: chưa tìm được hoá đơn gốc. <b>AUTO-MATCHED</b>: hệ thống tự chọn hoá đơn gần nhất của cùng khách – sản phẩm (cần xác nhận). <b>MANUAL COST</b>: dùng đơn giá vốn nhập tay – chỉ được áp dụng sau khi <b>một người dùng khác</b> bấm Duyệt; không dùng để trả vượt số lượng còn lại của hoá đơn gốc.
    Nhập <b>Hoá đơn gốc</b> (ưu tiên) hoặc <b>Đơn giá vốn/sp (VND)</b> khi hàng bán trước thời kỳ dùng web, kèm ghi chú, rồi bấm RUN STEP 5R lại.</p>
    <div class="el-wrap"><table class="cp" id="t5r-fix"><thead><tr><th>Ngày</th><th>Hoá đơn trả</th><th>Khách hàng</th><th>Sản phẩm</th><th class="r">SL trả</th><th>Trạng thái</th><th>Hoá đơn gốc</th><th>Đơn giá vốn/sp (VND)</th><th>Ghi chú</th><th></th></tr></thead><tbody>
    ${need.map((r, i) => { const m = M[r.key] || {}; const dl = `dl5r${i}`; return `<tr data-k="${esc(r.key)}"><td>${esc(serialToISO(r.date))}</td><td>${esc(r.returnInv)}</td><td>${esc(r.customer)}</td><td>${esc(r.product)}</td><td class="r">${A.fmtNum(r.returnQty)}</td><td>${A.pill(r.status === 'PROCESSED' ? 'PASS' : r.status === 'BLOCK' ? 'BLOCK' : 'REVIEW')} <small>${esc(r.status)}</small></td>
      <td><input name="origInv" list="${dl}" value="${esc(m.origInv || (r.status === 'AUTO-MATCHED' ? r.originalInv : ''))}" ${edit ? '' : 'disabled'} style="min-width:150px"><datalist id="${dl}">${[...(inv.get(utxt(r.product)) || [])].map((x) => `<option value="${esc(x)}">`).join('')}</datalist></td>
      <td><input name="unitCost" inputmode="decimal" value="${m.unitCost ? A.fmtNum(m.unitCost) : ''}" ${edit ? '' : 'disabled'} style="width:130px;text-align:right"></td>
      <td><input name="note" value="${esc(m.note || '')}" ${edit ? '' : 'disabled'} placeholder="Căn cứ / chứng từ" style="min-width:180px"></td>
      <td>${edit ? `<button class="btn sm" type="button" data-5r-save>Lưu</button>${M[r.key] ? ' <button class="btn ghost sm" type="button" data-5r-del>Xoá</button>' : ''}` : ''}${approvalCell(r.key, m, edit, A.approvals())}</td></tr>`; }).join('')}
    </tbody></table></div>`);
  if (!edit) return;
  el.querySelectorAll('#t5r-fix [data-5r-save]').forEach((b) => b.addEventListener('click', async () => {
    const tr = b.closest('tr'); const key = tr.dataset.k;
    const origInv = tr.querySelector('[name=origInv]').value.trim(), rawU = tr.querySelector('[name=unitCost]').value.trim(), note = tr.querySelector('[name=note]').value.trim();
    let unitCost = 0; if (rawU) { const v = A.parseNum(rawU, 'Đơn giá vốn'); if (v === undefined) return; unitCost = v; }
    if (!origInv && !(unitCost > 0)) { A.toast('Nhập hoá đơn gốc hoặc đơn giá vốn.', 'review'); return; }
    // the engine uses the original invoice first and ignores the manual cost: refuse the ambiguous entry instead of asking for an approval that cannot apply
    if (origInv && unitCost > 0) { A.toast('Đang có cả hoá đơn gốc và đơn giá: hệ thống dùng hoá đơn gốc, đơn giá bị bỏ qua. Xoá hoá đơn gốc nếu muốn dùng đơn giá nhập tay.', 'block'); return; }
    if (note.length < 3) { A.toast('Nhập ghi chú / căn cứ.', 'review'); return; }
    if (!A.guardEdit()) return;
    (d.returnMatches || (d.returnMatches = {}))[key] = { origInv, unitCost, note, by: A.who(), at: nowISO() };
    A.audit('STEP 5R RESOLVE', `${key}: ${origInv ? 'HĐ gốc ' + origInv : ''}${unitCost ? ' đơn giá ' + unitCost : ''} – ${note}`);
    A.markDirty('returnMatches', 'audit');
    if (unitCost > 0) { // a manual cost waits for another person; any earlier approval no longer matches these values
      const entry = d.returnMatches[key];
      const w = await A.approvalWrite('request', { id: approvalDocId(ACTION_MANUAL_COST, key), key, values: { origInv, unitCost, note }, canonical: canonicalManualCost(entry) });
      A.toast(w.ok ? 'Đã lưu và gửi duyệt đơn giá. Bấm RUN STEP 5R sau khi được duyệt.' : 'Đã lưu nhưng CHƯA gửi duyệt được: ' + w.error, w.ok ? 'review' : 'block');
    } else A.toast('Đã lưu. Bấm RUN STEP 5R để áp dụng.', 'review');
    A.render();
  }));
  el.querySelectorAll('#t5r-fix [data-5r-approve]').forEach((b) => b.addEventListener('click', async () => {
    if (!A.guardEdit()) return;
    const key = b.closest('tr').dataset.k; const m = d.returnMatches && d.returnMatches[key];
    const r = (A.approvals() || {})[approvalDocId(ACTION_MANUAL_COST, key)];
    if (!m || !r || r.status !== 'REQUESTED' || r.canonical !== canonicalManualCost(m)) { A.toast('Chưa có yêu cầu duyệt khớp với đơn giá hiện tại. Bấm Lưu để gửi lại.', 'review'); return; }
    if (!confirm(`Duyệt đơn giá vốn ${A.fmtNum(r.values.unitCost)} VND/sp cho dòng trả lại này?\nCăn cứ: ${r.values.note || ''}\nNgười gửi duyệt: ${r.requestedByEmail || ''}`)) return;
    const w = await A.approvalWrite('approve', { id: approvalDocId(ACTION_MANUAL_COST, key), key, canonical: canonicalManualCost(m) }); // rules + client refuse self-approval and changed values
    if (!w.ok) { A.toast('Không duyệt được: ' + w.error, 'block'); A.render(); return; }
    A.audit('STEP 5R APPROVE MANUAL COST', `${key}: đơn giá ${r.values.unitCost} (gửi bởi ${r.requestedByEmail}) – ${r.values.note || ''}`);
    A.toast('Đã duyệt. Bấm RUN STEP 5R để áp dụng.', 'review'); A.render();
  }));
  el.querySelectorAll('#t5r-fix [data-5r-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!A.guardEdit()) return;
    const key = b.closest('tr').dataset.k;
    if (A.cloudOn()) { // the receipt goes first: if the requester rule refuses, the line stays on this device too
      const w = await A.approvalWrite('delete', { id: approvalDocId(ACTION_MANUAL_COST, key), key });
      if (!w.ok) { A.toast('Không xoá được: ' + w.error, 'block'); return; }
    }
    delete d.returnMatches[key];
    A.audit('STEP 5R RESOLVE', `${key}: xoá`); A.markDirty('returnMatches', 'audit'); A.render();
  }));
}

const REC_LABELS = { 4: 'Opening FG validation', 5: 'STEP 4 output current & passed', 6: 'Production layers vs STEP 4 total cost', 7: 'Production qty vs STEP 4 complete qty', 8: 'Qty roll-forward', 9: 'Amount roll-forward', 10: 'Component roll-forward RM / 622 / 627', 11: 'FIFO qty = eligible sales qty', 12: 'Sales line COGS = FIFO detail total', 13: 'Products with insufficient FG', 14: 'Layers with negative remaining qty', 15: 'Sales lines needing review', 16: 'Closing lots with unit cost above selling price' };
function recTable(rec, keys, labels) {
  return `<table class="cp"><thead><tr><th>Kiểm soát</th><th class="r">Kỳ vọng / Nguồn</th><th class="r">Kết quả</th><th class="r">Chênh lệch</th><th>Trạng thái</th><th>Ghi chú</th></tr></thead><tbody>
    ${keys.filter((k) => rec[k]).map((k) => { const r = rec[k]; return `<tr><td>${esc(r.label || labels[k] || k)}</td><td class="r">${A.cpVal(r.expected)}</td><td class="r">${A.cpVal(r.result)}</td><td class="r">${r.diff === '' ? '' : A.cpVal(r.diff)}</td><td>${A.pill(r.status)}</td><td class="muted">${esc(r.note || '')}</td></tr>`; }).join('')}</tbody></table>`;
}

/** Aggregated invoice+product FIFO origins from all known earlier periods – authoritative source cost for Sales Return. */
async function priorSalesFor(S) {
  const pS = S.period;
  if (!salesReturnsInPeriod(S).length) return [];
  const origins = new Map(), returned = new Map();
  const keyOf = (inv, prod) => `${utxt(inv)}|${utxt(prod)}`;
  const known = (S.periods || []).filter((p) => /^\d{4}-\d{2}$/.test(p) && p < pS).sort().reverse();
  const periods = known.length ? known : (() => { const a = []; let p = pS; for (let k = 0; k < 60; k++) { p = prevPeriod(p); a.push(p); } return a; })();
  for (const p of periods) {
    const pd = await A.loadPeriodData(p).catch(() => null);
    const r5 = pd && pd.step5 && pd.step5.period === p ? pd.step5 : null;
    if (!r5) continue;
    for (const x of r5.sales || []) {
      if (x.fin === 'FIFO COGS' && num(x.fq) > 0 && ttxt(x.inv) && ttxt(x.prod)) {
        const key = keyOf(x.inv, x.prod), o = origins.get(key);
        if (o) {
          o.fq += num(x.fq); o.rm += num(x.rm); o.c622 += num(x.c622); o.c627 += num(x.c627); o.tot += num(x.tot); o.provRel = num(o.provRel) + num(x.provRel);
          o.date = Math.min(num(o.date), num(x.date));
        } else origins.set(key, { inv: x.inv, cust: x.cust, prod: x.prod, date: x.date, fq: num(x.fq), rm: num(x.rm), c622: num(x.c622), c627: num(x.c627), tot: num(x.tot), provRel: num(x.provRel), period: p });
      }
      if (x.fin === 'RETURN' && x.status === 'RETURNED' && ttxt(x.origInv || x.matchedOrigInv) && num(x.fq) < 0) {
        const key = keyOf(x.origInv || x.matchedOrigInv, x.prod);
        returned.set(key, (returned.get(key) || 0) + -num(x.fq));
      }
    }
  }
  return [...origins.entries()].map(([key, o]) => ({ ...o, returned: returned.get(key) || 0 }));
}
/**
 * STEP 5.2 runs the sales book only (withReturns = false). STEP 5R (doRun5R) reruns the same engine with the returns book
 * added: returns are booked at the original invoice cost and come back as dated FG layers. MONTHLY books them after the
 * month's FIFO; STRICT_DATE books them in date order, so goods returned earlier in the month can be resold later.
 */
export async function doRunFIFO(withReturns = false) {
  const S = A.S; const d = S.d;
  if (closedGuard()) return;
  const bk = books(S);
  const D4 = P2.derive(S).d4; const fl = D4.fl;
  if (!fl) { A.toast('Chưa có kết quả STEP 4.', 'block'); return; }
  let conf = cfg(S);
  // Owner decision #1: active FG rework always runs in date order. Switch automatically instead of stopping the user.
  if (conf.mode !== 'STRICT_DATE' && F5.activeReworkCount(d.register) > 0) {
    conf = { ...conf, mode: 'STRICT_DATE' }; S.d.s5cfg = conf;
    A.audit('STEP 5 CONFIG', 'FIFO Mode = STRICT_DATE (tự chuyển: kỳ có FG rework)'); A.markDirty('s5cfg', 'audit');
    A.toast('Kỳ có FG rework → tự chuyển FIFO sang STRICT_DATE (bán hàng và rework chạy chung theo ngày).', 'review');
  }
  const gate = F5.reworkGate(d.register, bk.sales, S.period, conf.mode);
  if (gate) { A.toast('FG Rework FIFO không chạy: ' + gate, 'block'); return; }
  const before = snap(S, D4);
  const priorSales = withReturns ? await priorSalesFor(S) : [];
  try {
    const res = F5.runFIFO({ priorSales, returnMatches: effectiveReturnMatches(S), sellCostRate: sellRate(S), period: S.period, opening: d.fgOpen, caRows: fl.rows, salesRows: bk.sales, returnRows: withReturns ? bk.returns : [], pmRows: d.pm ? d.pm.rows : [], fx: d.gl ? d.gl.fx : 0, register: d.register, overrides: d.fifoOverrides || {}, dupDecisions: d.dupDecisions || {}, mode: conf.mode, tol: conf.tol,
      step4: { current: D4.freshness, overall: fl.overall, finalCost: fl.totals.totalCost, qty: d.step4.totalQty } });
    let rwMsg = '';
    if (F5.reworkCount(d.register)) {
      F5.runReworkFIFO(res, d.register, { period: S.period, opening: d.fgOpen, salesRows: bk.sales, step4Carry: fl.totals.carryIn });
      rwMsg = `; Rework=${A.fmtNum(res.rework.fifoCost)}`;
    }
    F5.finalizeRun(res);
    const rf = F5.buildRollforward(res, d.fgOpen, d.fgItems);
    res.rollforward = { rows: rf.rows, total: rf.total }; d.fgItems = rf.items;
    res.snap = before;
    res.withReturns = !!withReturns;
    if (withReturns) res.retKey = retKey(S);
    d.step5 = res;
    refreshFgRef(S);
    try { P2.runLotCheck(); } catch { /* lot check is review-only */ }
    const after = P2.derive(S).d4.fl;
    const step4Changed = after && Math.abs(after.totals.carryIn - fl.totals.carryIn) > 1;
    if (withReturns) {
      const rc = res.returnControl;
      A.audit('STEP 5R - RUN SALES RETURN', `${rc.status} | Returns=${rc.total}; Processed=${rc.processed}; Unresolved=${rc.blocked}; Qty=${A.fmtNum(rc.qty)}; COGS reversal=${A.fmtNum(rc.cogsReversal)}; Net COGS=${A.fmtNum(res.totals.cogsA)}; Close=${A.fmtNum(res.totals.closeA)}`);
      A.markDirty('step5', 'register', 'fgItems', 'fgRef', 'lotCheck', 'audit');
      A.toast(`STEP 5R xong: ${rc.processed}/${rc.total} dòng trả lại · giảm giá vốn ${A.fmtNum(Math.abs(rc.cogsReversal))} VND${rc.blocked ? ` · còn ${rc.blocked} dòng chưa xử lý` : rc.review ? ` · ${rc.review} dòng cần xác nhận` : ''}.`, rc.blocked ? 'block' : rc.review ? 'review' : 'pass');
      return;
    }
    A.audit('STEP 5 - RUN FIFO COGS', `${res.runResult} | Mode=${res.mode}; Open=${A.fmtNum(res.totals.openA)}; Prod=${A.fmtNum(res.totals.prodA)}; COGS=${A.fmtNum(res.totals.cogsA)}${rwMsg}; Close=${A.fmtNum(res.totals.closeA)}; Lines=${res.stats.lines}`);
    A.markDirty('step5', 'register', 'fgItems', 'fgRef', 'lotCheck', 'audit');
    if (step4Changed) A.toast('FIFO rework đã tính, nhưng giá trị rework hoàn thành chuyển vào STEP 4 vừa thay đổi → giá thành STEP 4 đổi. Chạy RUN FIFO COGS thêm một lần nữa.', 'review');
    else A.toast(`FIFO bán hàng xong: ${res.runResult}. COGS ${A.fmtNum(res.totals.cogsA)} · FG cuối kỳ ${A.fmtNum(res.totals.closeA)} VND.${salesReturnsInPeriod(S).length ? ` Kỳ có ${salesReturnsInPeriod(S).length} dòng hàng trả lại → bước tiếp: RUN STEP 5R ở màn hình 5R.` : ''}`, res.runResult === 'BLOCKED' ? 'block' : salesReturnsInPeriod(S).length ? 'review' : 'pass');
  } catch (e) { A.toast('STEP 5 dừng: ' + e.message, 'block'); }
}
export async function doRun5R() {
  const S = A.S; const D5 = derive(S, P2.derive(S));
  if (closedGuard()) return;
  const n = salesReturnsInPeriod(S).length;
  if (!n) { A.toast('Kỳ này không có hàng bán bị trả lại có số lượng – không có giá vốn cần xử lý. Giảm trừ chỉ có tiền (5212 / 5213) được đối chiếu FAST ở STEP 5.3.', 'review'); return; }
  if (!D5.res) { A.toast('Chạy STEP 5.2 · RUN FIFO COGS (bán hàng) trước, rồi mới chạy STEP 5R.', 'block'); return; }
  if (D5.fresh !== 'CURRENT') { A.toast(`STEP 5.2 OUTDATED: ${D5.stale}. Chạy lại RUN FIFO COGS trước.`, 'block'); return; }
  await doRunFIFO(true);
}
function refreshFgRef(S) {
  const d = S.d;
  const ref = { opening: [], closingQty: {} };
  for (const r of (d.fgOpen && d.fgOpen.rows) || []) if (ttxt(r.lid)) ref.opening.push({ prod: r.prod, qty: r.qty, rm: r.rm });
  if (d.step5 && d.step5.period === S.period) for (const c of d.step5.closing) { const k = ttxt(c.pc) + '|' + ttxt(c.prod); ref.closingQty[k] = num(ref.closingQty[k]) + num(c.qty); }
  else if (d.fgRef) ref.closingQty = d.fgRef.closingQty || {};
  d.fgRef = ref;
}

// ======================= 5.3 FG History & close =======================
export function nrvDecisionHTML(S, res, closed) {
  const amt = num(res.totals && res.totals.nrvProv), key = nrvKey(res);
  const d = currentNrvDecision(S.d.nrvDecision, key), current = !!d;
  // v1.14.74: compact — one summary line; when a decision exists the form sits behind "Thay đổi quyết định"
  const summary = current
    ? `<div class="alert info"><b>NRV: ${esc(d.status)}</b>${utxt(d.status) === 'RECORDED' ? ' · đã ghi ' + A.fmtNum(num(d.recordedAmount ?? d.amount)) + ' VND' : ''} · ${esc(d.by || '')} · ${A.fmtTs(d.at)}${d.ref ? ' · Ref ' + esc(d.ref) : ''}${d.note ? `<br><span class="muted">${esc(d.note)}</span>` : ''}</div>`
    : `<div class="alert review"><b>Chưa có quyết định NRV.</b> Cần quyết định trước khi CLOSE MONTH; quyết định cũ hết hiệu lực khi số liệu STEP 5 thay đổi.</div>`;
  if (closed || !A.canEdit()) return summary;
  const form = `<form id="f-nrv-decision" class="inline"><label>Quyết định NRV <select name="status"><option value="">-- chọn --</option><option>RECORDED</option><option>NO ADJUSTMENT APPROVED</option></select></label><label>Số đã ghi FAST (VND)<input name="recordedAmount" inputmode="decimal" value="${A.fmtNum(amt)}"></label><label>Tham chiếu kế toán<input name="ref" placeholder="JV / FAST ref"></label><label style="flex:1">Giải trình<input name="note" placeholder="Lý do / bằng chứng review" style="min-width:220px"></label><button class="btn" type="submit">Lưu quyết định NRV</button></form>`;
  if (!current) return summary + form;
  return summary + `<div class="row"><button class="btn danger ghost sm" type="button" id="nrv-undo">Hoàn tác quyết định NRV</button></div><details class="nrv-change"><summary>Thay đổi quyết định</summary>${form}</details>`;
}
/** NRV decision block (v1.14.73: shown in 5P). Call after the HTML from nrvDecisionHTML is in el. */
export function mountNrvDecision(el, S, res) {
  const nrvNow = nrvKey(res), fmtN = (v) => A.fmtNum(num(v));
  const nf = el.querySelector('#f-nrv-decision');
  if (nf) nf.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!A.canEdit()) { A.toast('Tài khoản chỉ có quyền xem.', 'block'); return; }
    const input = { status: utxt(nf.elements.status.value), ref: nf.elements.ref.value.trim(), note: nf.elements.note.value.trim() };
    if (input.status === 'RECORDED') {
      input.recordedAmount = A.parseNum(nf.elements.recordedAmount.value, 'Số NRV đã ghi FAST');
      if (input.recordedAmount === undefined || input.recordedAmount === null) return;
    }
    const bad = validateNrvInput(input);
    if (bad) { A.toast(bad, 'review'); return; }
    const prev = currentNrvDecision(S.d.nrvDecision, nrvNow);
    if (prev && !confirm(`Thay thế quyết định NRV hiện tại (${prev.status}${prev.status === 'RECORDED' ? `, ${fmtN(prev.recordedAmount)} VND ghi FAST` : ''}, ${prev.by || '-'}) bằng quyết định mới?`)) return;
    const required = num(res.totals.nrvProv);
    const next = buildNrvDecision({ ...input, key: nrvNow, amount: required, by: A.who(), at: nowISO() });
    S.d.nrvDecision = next;
    A.audit('NRV DECISION', nrvSaveAuditText(next, required, prev, fmtN));
    A.markDirty('nrvDecision', 'audit'); A.render();
  });
  const un = el.querySelector('#nrv-undo');
  if (un) un.addEventListener('click', () => {
    if (!A.canEdit()) { A.toast('Tài khoản chỉ có quyền xem.', 'block'); return; }
    const cur = currentNrvDecision(S.d.nrvDecision, nrvNow);
    if (!cur) { A.render(); return; }
    if (!confirm(`Hoàn tác quyết định NRV ${cur.status}${cur.status === 'RECORDED' ? ` (${fmtN(cur.recordedAmount)} VND ghi FAST)` : ''}? Kỳ sẽ cần quyết định NRV mới trước khi đóng kỳ.`)) return;
    S.d.nrvDecision = null;
    A.audit('NRV DECISION UNDO', nrvUndoAuditText(cur, fmtN));
    A.markDirty('nrvDecision', 'audit');
    A.toast('Đã hoàn tác quyết định NRV. Cần quyết định NRV mới trước khi đóng kỳ.', 'review');
    A.render();
  });
}
export function viewClose(el) {
  const S = A.S; const d = S.d; const D5 = A.derived().d5; const { recon, hg, res } = D5;
  const closed = d.closed && d.closed.period === S.period;
  const H = d.fgHistory; const tab = S.tabH || 'gate';
  el.innerHTML = `<section class="page">
    <header class="ph"><div><h1>STEP 5.3 · FG History &amp; đóng kỳ</h1><p class="lead">FG History lưu toàn bộ lịch sử lô đã bán (cộng dồn qua các kỳ) và ảnh chụp FG cuối kỳ. Đóng kỳ chỉ được khi STEP 5 CURRENT, Batch 7 PASS, FG History khớp và Final Production Status = READY.</p></div>
      <div class="result"><span>Final status</span>${A.pill(closed ? 'CLOSED' : recon.finalStatus)}<small>${closed ? `Đóng ${A.fmtTs(d.closed.closedAt)}` : `Cổng đóng kỳ: ${esc(recon.closeGate)}`}</small></div></header>
    ${closed ? `<div class="alert pass"><b>Kỳ ${esc(S.period)} đã đóng</b> lúc ${A.fmtTs(d.closed.closedAt)} bởi ${esc(d.closed.closedBy)} · trạng thái ${esc(d.closed.status)}. Tạo kỳ ${esc(nextP(S.period))} rồi Roll forward FG đầu kỳ.</div>` : ''}
    <div class="row">
      <button class="btn" data-act="s5-hist" type="button" ${res ? '' : 'disabled'}>BUILD FG HISTORY</button>
      <button class="btn" data-act="s5-close" type="button" ${closed || !A.isAdmin() ? 'disabled' : ''} title="${A.isAdmin() ? '' : 'Chỉ quản trị viên được đóng kỳ'}">CLOSE MONTH${A.isAdmin() ? '' : ' (quản trị viên)'}</button>
      ${closed && A.isAdmin() ? '<button class="btn danger ghost" data-act="s5-reopen" type="button">Mở lại kỳ…</button>' : ''}
      <span class="muted">${H ? `History đến ${esc(H.through)} · tạo ${A.fmtTs(H.builtAt)}` : 'Chưa có FG History.'}</span>
    </div>
    ${!closed && D5.closeReason && res ? `<div class="alert review"><b>Chưa đóng được:</b> ${esc(D5.closeReason)}</div>` : ''}
    ${res && Math.abs(num(res.totals && res.totals.nrvProv)) > 1 && !currentNrvDecision(d.nrvDecision, nrvKey(res)) ? `<div class="alert review"><b>NRV đề xuất ${A.fmtNum(res.totals.nrvProv)} VND chưa có quyết định.</b> Quyết định NRV nằm ở <a href="#provision">5P · Dự phòng FG</a>.</div>` : ''}
    <div class="kpis">${A.kpiN('Dòng history', H ? H.rows.length : null)}${A.kpiN('Đã bán các kỳ trước', hg.prior)}${A.kpiN('COGS kỳ này (lớp)', hg.curCOGS)}${A.kpiN('FG cuối kỳ (lớp)', hg.curClose)}<div class="kpi"><span>Archive gate</span><b>${A.pill(hg.gate)}</b></div></div>
    ${tabsHTML(tab, [['gate', 'Cổng đóng kỳ'], ['fast', `Đối chiếu FAST${D5.tie ? ' · ' + (D5.tie.status === 'PASS' ? 'khớp' : D5.tie.status === 'APPROVED' ? 'đã xác nhận' : D5.tie.status === 'NOT ENTERED' ? 'chưa nhập' : 'lệch') : ''}`], ['hist', 'FG History'], ['b7', 'Batch 7 – giá thành → FIFO']], 'data-tabh')}
    <div id="th"></div></section>`;
    el.querySelectorAll('[data-tabh]').forEach((b) => b.addEventListener('click', () => { S.tabH = b.dataset.tabh; A.render(); }));
  const box = el.querySelector('#th');
  if (tab === 'gate') {
    box.innerHTML = `<h2>Đối chiếu YTD 622 / 627 (chỉ review)</h2>${recTable(recon.rows, [20, 21, 22], {})}
      <h2>FG History / roll forward <small>${A.pill(recon.closeGate)}</small></h2>${recTable(recon.rows, [31, 32, 33, 34, 35, 36, 37], {})}
      <h2>Final production readiness <small>${A.pill(recon.finalStatus)}</small></h2>${recTable(recon.rows, [43, 44, 45, 46, 47, 48], {})}
      <h2>Kiểm soát archive FG History <small>${A.pill(hg.gate)}</small></h2><table class="cp"><thead><tr><th>Chỉ tiêu</th><th class="r">FG History</th><th class="r">STEP 5</th><th class="r">Chênh lệch</th></tr></thead><tbody>${hg.rows.map((r) => `<tr><td>${esc(r.label)}</td><td class="r">${A.cpVal(r.hist)}</td><td class="r">${A.cpVal(r.step5)}</td><td class="r">${A.cpVal(r.diff)}</td></tr>`).join('')}</tbody></table>`;
  } else if (tab === 'fast') {
    fastTab(box, D5, closed);
  } else if (tab === 'b7') {
    box.innerHTML = `<h2>Batch 7 <small>${A.pill(recon.batch7)}</small></h2>${recTable(recon.rows, [53, 54, 55, 56, 57, 58, 59], {})}`;
  } else {
    if (!H) { box.innerHTML = A.emptyNote('Chưa BUILD FG HISTORY.'); return; }
    const t = { date: 'date', qty: 'qty', rmSrc: 'num', rmST: 'num', tot: 'num', rm: 'num', a622: 'num', a627: 'num', price: 'qty', costMonth: 'int', provVND: 'num', net: 'num', hStatus: 'status' };
    const cols = colsOf(F5.HIST_FIELDS, F5.HIST_HEADERS, t, { name: 220, lid: 220 });
    A.mountTable(box, { columns: cols, rows: H.rows, filterKey: 'hStatus', height: 520, totals: ['qty', 'tot', 'rm', 'a622', 'a627'], onExport: A.exportTable('05_FG_HISTORY', cols) });
  }
}
function fastTab(box, D5, closed) {
  const S = A.S; const d = S.d; const tie = D5.tie;
  if (!tie) { box.innerHTML = A.emptyNote('Chạy RUN FIFO COGS trước để có số dư cuối kỳ.', 'step5', 'Mở STEP 5.2'); return; }
  const edit = !closed && A.canEdit();
  const ft = d.fastTie && d.fastTie.period === S.period ? d.fastTie : null;
  const canApproveDiff = edit && !!ft; // owner decision #8: anyone with edit rights may confirm (note + audit kept)
  box.innerHTML = `<p class="muted">Nhập số dư / phát sinh trên FAST (sổ cái) để đối chiếu với kết quả giá thành. Doanh thu và giảm trừ đối chiếu riêng: <b>511</b> = phát sinh Có trước bút toán kết chuyển giảm trừ, <b>5212</b> = hàng bán bị trả lại, <b>5213</b> = giảm giá hàng bán (để trống = 0 khi web cũng bằng 0). Lệch > 1 VND phải được xác nhận kèm giải trình trước khi đóng kỳ; xác nhận tự hết hiệu lực nếu số liệu hai bên thay đổi.</p>
    <form id="f-fast" autocomplete="off"><table class="cp"><thead><tr><th>TK</th><th>Nội dung</th><th class="r">Theo giá thành (web)</th><th class="r">Số FAST</th><th class="r">Chênh lệch</th><th>Trạng thái</th></tr></thead><tbody>
    ${tie.rows.map((r) => `<tr><td><b>${r.acc}</b></td><td>${esc(r.label)}</td><td class="r">${A.fmtNum(r.engine)}</td><td class="r"><input name="${r.k}" inputmode="decimal" value="${r.fast === null ? '' : A.fmtNum(r.fast)}" ${edit ? '' : 'disabled'} aria-label="Số FAST TK ${r.acc}" style="text-align:right;max-width:180px"></td><td class="r">${r.diff === null ? '' : A.fmtNum(r.diff)}</td><td>${A.pill(r.status === 'DIFF' ? 'REVIEW' : r.status)}</td></tr>`).join('')}
    </tbody></table>${edit ? '<div class="row"><button class="btn" type="submit">Lưu số FAST</button></div>' : ''}</form>
    ${ft ? `<p class="muted">Nhập bởi ${esc(ft.by || '')} lúc ${A.fmtTs(ft.enteredAt)}.</p>` : ''}
    ${tie.diffs ? (tie.approved ? `<div class="alert info"><b>Chênh lệch đã được xác nhận</b> bởi ${esc(tie.approval.by)} lúc ${A.fmtTs(tie.approval.at)}: ${esc(tie.approval.note)}</div>`
      : `<div class="alert review"><b>${tie.diffs} tài khoản lệch FAST.</b> Kiểm tra nguyên nhân (bút toán chưa ghi, điều chỉnh tay trên FAST, chênh làm tròn…) rồi xác nhận.${canApproveDiff && tie.entered ? `<form id="f-fast-ok" class="row" style="margin-top:8px"><input name="note" placeholder="Giải trình chênh lệch (bắt buộc)" style="flex:1;min-width:240px"><button class="btn" type="submit">Xác nhận chênh lệch</button></form>` : ''}</div>`) : tie.entered ? `<div class="alert pass">Khớp FAST ở cả ${tie.rows.length} tài khoản.</div>` : ''}`;
  const f = box.querySelector('#f-fast');
  if (f && edit) f.addEventListener('submit', (e) => {
    e.preventDefault(); if (closedGuard()) return;
    const fast = {};
    for (const r of tie.rows) { const raw = f.elements[r.k].value.trim(); if (raw === '') continue; const v = A.parseNum(raw, 'TK ' + r.acc); if (v === undefined) return; fast[r.k] = v; }
    d.fastTie = { period: S.period, fast, enteredAt: nowISO(), by: A.who(), approval: ft && ft.approval ? ft.approval : null };
    A.audit('FAST TIE INPUT', F5.FAST_ACCOUNTS.map(([k, acc]) => `${acc}=${fast[k] ?? ''}`).join('; '));
    A.markDirty('fastTie', 'audit'); A.render();
  });
  const ok = box.querySelector('#f-fast-ok');
  if (ok) ok.addEventListener('submit', (e) => {
    e.preventDefault(); if (closedGuard()) return;
    if (!A.canEdit()) return;
    const note = ok.elements.note.value.trim();
    if (note.length < 5) { A.toast('Nhập giải trình chênh lệch (ít nhất 5 ký tự).', 'review'); return; }
    d.fastTie.approval = { key: tie.key, by: A.who(), at: nowISO(), note, diffs: tie.rows.filter((r) => r.status === 'DIFF').map((r) => ({ acc: r.acc, diff: r.diff })) };
    A.audit('FAST TIE APPROVE', `${note} · ${d.fastTie.approval.diffs.map((x) => `${x.acc}: ${A.fmtNum(x.diff)}`).join('; ')}`);
    A.markDirty('fastTie', 'audit'); A.render();
  });
}
export function doBuildHistory() {
  const S = A.S; const d = S.d; const D5 = derive(S, P2.derive(S));
  if (closedGuard()) return;
  const { recon, res } = D5;
  if (!res) { A.toast('Chưa chạy FIFO COGS.', 'block'); return; }
  if (recon.c17 !== 'CURRENT' || !recon.e18.startsWith('PASS')) { A.toast(`FG History KHÔNG được tạo: STEP 5 chưa CURRENT (${recon.c17} / ${recon.e18}). Chạy lại RUN FIFO COGS.`, 'block'); return; }
  if (recon.batch7 !== 'PASS') { A.toast(`FG History KHÔNG được tạo: Batch 7 = ${recon.batch7}.`, 'block'); return; }
  const rs = returnStale(S, D5);
  if (rs) { A.toast(`BUILD FG HISTORY bị chặn – STEP 5R: ${rs}. Mở màn hình 5R → RUN STEP 5R.`, 'block'); return; }
  // v1.14.19 (audit P1-06): an auto-matched original invoice must be confirmed by a user before history is final
  const rcRows = (res.returnControl && res.returnControl.rows) || [];
  const rBlk = rcRows.filter((r) => r.status === 'BLOCK').length, rAuto = rcRows.filter((r) => r.status === 'AUTO-MATCHED').length;
  if (rBlk) { A.toast(`BUILD FG HISTORY bị chặn – STEP 5R còn ${rBlk} dòng trả lại BLOCK (chưa có hoá đơn gốc / đơn giá chưa duyệt / trả vượt hoá đơn).`, 'block'); return; }
  if (rAuto) { A.toast(`BUILD FG HISTORY bị chặn – STEP 5R còn ${rAuto} dòng AUTO-MATCHED: kiểm tra hoá đơn gốc hệ thống tự chọn, bấm Lưu để xác nhận rồi RUN STEP 5R.`, 'block'); return; }
  if (F5.reworkCount(d.register) && (!res.rework || res.rework.gate8 !== 'PASS')) { A.toast(`BUILD FG HISTORY bị chặn: FG Rework Batch 8 = ${res.rework ? res.rework.gate8 : 'NOT RUN'}.`, 'block'); return; }
  try {
    const fl = P2.derive(S).d4.fl;
    const h = F5.buildHistory(res, d.fgHistory ? d.fgHistory.rows : [], { period: S.period, opening: d.fgOpen, caRows: fl ? fl.rows : [] });
    const g = F5.historyGate(h, res, S.period);
    if (g.gate !== 'PASS') throw new Error(`FG History không khớp (gate ${g.gate}).`);
    d.fgHistory = h;
    A.audit('STEP 5 - BUILD FG HISTORY', `PASS; Current COGS=${h.nCOGS}; Closing=${h.nClose}; Historical Sold=${h.nKeep}`);
    A.markDirty('fgHistory', 'audit');
    A.toast(`FG History: ${h.rows.length} dòng (COGS kỳ này ${h.nCOGS}, FG cuối kỳ ${h.nClose}, đã bán trước ${h.nKeep}). Archive gate PASS.`, 'pass');
  } catch (e) { A.toast('BUILD FG HISTORY lỗi: ' + e.message, 'block'); }
}
const cloudTransitionMessage = (op, err) => {
  const msg = err && err.message ? err.message : String(err || '');
  return /missing or insufficient permissions/i.test(msg)
    ? `${op}: Firestore từ chối quyền ghi. Kiểm tra (1) tài khoản đang đăng nhập là Quản trị (email chủ sở hữu trong firestore.rules trên Firebase console hoặc role admin ở Cài đặt → Người dùng); (2) đã Publish firestore.rules mới nhất. Kỳ vẫn giữ nguyên trạng thái trên cloud.`
    : `${op}: ${msg}`;
};

export async function doClose() {
  const S = A.S; const d = S.d;
  // audit F-16: closing is an approval step – administrators only (reopen already is)
  if (!A.isAdmin()) { A.toast('Chỉ quản trị viên được CLOSE MONTH. Người lập chuẩn bị số liệu; quản trị viên kiểm tra và đóng kỳ.', 'review'); return; }
  if (A.refreshPrevDrift) await A.refreshPrevDrift(); // ENH-10: the previous period is re-read now, not at the last screen refresh
  const D5 = derive(S, P2.derive(S));
  if (D5.closeReason) { A.toast('CLOSE MONTH bị chặn: ' + D5.closeReason, 'block'); return; }
  let sourceRev = null;
  if (A.cloudOn() && A.cloudMeta) {
    try {
      const meta = await A.cloudMeta(S.period);
      if (meta && meta.summary && meta.summary.closed) {
        A.toast('Cloud đã ghi kỳ này là CLOSED nhưng dữ liệu trên máy đang OPEN. Hãy Pull cloud / mở lại kỳ từ trạng thái cloud thay vì CLOSE thêm lần nữa.', 'block');
        return;
      }
      // DATA-04: bind CLOSE to the revision of the preceding period that was
      // verified by the opening-balance controls. Revalidate this dependency
      // inside the Cloud transaction so a late concurrent update cannot slip through.
      const sourcePeriod = prevPeriod(S.period);
      const sourceMeta = await A.cloudMeta(sourcePeriod);
      sourceRev = sourceMeta ? sourceMeta.rev || 0 : null;
      if (S.prevVerifiedPeriod === sourcePeriod && S.prevVerifiedRev !== sourceRev) {
        A.toast(`CLOSE MONTH bị chặn: kỳ nguồn ${sourcePeriod} đã thay đổi sau bước kiểm tra Closing → Opening. Hãy xác minh và tính lại.`, 'block');
        return;
      }
    } catch (e) { A.toast(cloudTransitionMessage('CLOSE preflight', e), 'block'); return; }
  }
  const { recon } = D5;
  let msg = `Đóng kỳ kế toán ${S.period}?\n\nFinal Production Status: ${recon.finalStatus}\nMonth Close Gate: ${recon.closeGate}\nFG History: PASS\nBatch 7: PASS`;
  if (recon.finalStatus.includes('REVIEW') || recon.closeGate.includes('REVIEW')) msg += '\n\nKỳ này còn mục REVIEW. Xác nhận đã được quản lý review trước khi đóng.';
  if (!confirm(msg)) return;
  const before = { fgProd: d.fgProd, closed: d.closed, closedEver: d.closedEver, rwArchive: d.rwArchive };
  const exceptions = [];
  for (const [no, r] of Object.entries(recon.rows || {})) if (String(r && r.status || '').startsWith('REVIEW')) exceptions.push({ control: 'REC-' + no, label: r.label || '', status: r.status, expected: r.expected ?? '', result: r.result ?? '', diff: r.diff ?? '', note: r.note || '' });
  for (const r of (D5.controls && D5.controls.rows) || []) if (String(r.status || '').startsWith('REVIEW')) exceptions.push({ control: 'CC-' + r.no, label: r.label || '', status: r.status, expected: r.expected ?? '', result: r.actual ?? r.result ?? '', diff: r.diff ?? '', note: r.rule || '' });
  if (D5.tie && D5.tie.diffs) exceptions.push({ control: 'FAST', label: 'FAST reconciliation', status: D5.tie.status, result: D5.tie.rows.filter((r) => r.status === 'DIFF').map((r) => `${r.acc}:${r.diff}`).join('; '), note: D5.tie.approval ? D5.tie.approval.note : '' });
  if (d.nrvDecision) exceptions.push({ control: 'NRV', label: 'NRV decision', status: d.nrvDecision.status, result: d.nrvDecision.amount, note: d.nrvDecision.note || '', ref: d.nrvDecision.ref || '' });
  // ENH-09 (v1.14.36): prepare locally → commit to the cloud → finalize. Nothing reaches the audit trail before the commit,
  // and a failed commit rolls back every blob the close touched (including the FG history posting).
  const fgText = FGP.postCurrent(S, { silent: true, defer: true }); // STEP 4.4: the closed month's production is in the YTD table rolled into next month
  if (fgText) A.markDirty('fgProd'); // saved while the period is still OPEN: a CLOSED period accepts only the close blobs
  d.closedEver = true;
  d.closed = { period: S.period, closedAt: nowISO(), closedBy: A.who(), status: recon.finalStatus, closeGate: recon.closeGate, runAt: d.step5.runAt, note: `FG History PASS; Close Gate=${recon.closeGate}; Batch7=PASS`, exceptions };
  d.rwArchive = F5.archiveReworkWIP(d.register, S.period);
  const arcCost = d.rwArchive.reduce((a, r) => a + num(r.carryCost), 0);
  const trail = [];
  if (fgText) trail.push(['STEP 4.4 - POST FG PRODUCTION', fgText]);
  trail.push(['STEP 5 - CLOSE MONTH', `${recon.finalStatus}; ${recon.closeGate}; FG HISTORY PASS`], ['STEP 5B - REWORK WIP CARRY-FORWARD', `Rows=${d.rwArchive.length}; carrying cost=${A.fmtNum(arcCost, 2)}`]);
  const doneMsg = `Kỳ ${S.period} đã ĐÓNG${A.cloudOn() ? ' (cloud đã xác nhận)' : ''}. Rework WIP chuyển kỳ: ${d.rwArchive.length} dòng / ${A.fmtNum(arcCost)} VND. Bước tiếp: tạo kỳ ${nextP(S.period)} → Roll forward.`;
  if (!A.cloudOn()) {
    for (const [a, t] of trail) A.audit(a, t);
    A.markDirty('closed', 'closedEver', 'rwArchive', 'audit');
    A.toast(doneMsg, 'pass'); A.render(); return;
  }
  // v1.14.89 (audit AUD-01 / AUD-10): this CLOSE has its own transition id, committed with the close revision; the outcome
  // is read back from the cloud pointer, so a lost reply, a failed write and a close made by another session are told apart
  const trId = SP.newTransitionId('CLOSE', S.period);
  d.closed.transitionId = trId;
  if (A.setPendingTransition) A.setPendingTransition({ id: trId, kind: 'CLOSE', period: S.period, from: 'OPEN', to: 'CLOSED', at: d.closed.closedAt, reason: '', sourcePeriod: prevPeriod(S.period), sourceRev });
  A.markDirty('closed', 'closedEver', 'rwArchive');
  A.toast('Đang ghi trạng thái ĐÓNG KỲ lên cloud…', 'review');
  const r = await A.syncNow();
  let meta = null, metaError = false;
  try { meta = await A.cloudMeta(S.period); } catch { metaError = true; }
  let outcome = SP.transitionOutcome({ ok: r.ok, skipped: r.skipped, writtenId: r.writtenId, meta, metaError, id: trId, kind: 'CLOSE' });
  // a pointer written before transition ids existed: the close timestamp still proves it was this close
  if (outcome !== 'COMMITTED' && SP.closeCommitted(meta, d.closed.closedAt)) outcome = 'COMMITTED';
  if (A.setPendingTransition) A.setPendingTransition(null);
  const rollback = () => { d.fgProd = before.fgProd; d.closed = before.closed; d.closedEver = before.closedEver; d.rwArchive = before.rwArchive; A.markDirty('closed', 'closedEver', 'rwArchive', 'fgProd'); };
  if (outcome === 'BY_OTHER') {
    rollback();
    const t = meta && meta.transition;
    A.audit('STEP 5 - CLOSE MONTH NOT APPLIED', `Kỳ đã được đóng từ phiên khác${t ? ` (${t.actor || ''} · ${t.at || ''} · ${t.id || ''})` : ''}; yêu cầu ${trId} không ghi`);
    A.toast(`Kỳ ${S.period} đã được ĐÓNG từ phiên khác${t && t.actor ? ` (${t.actor})` : ''}. Lần bấm này không ghi gì; hãy tải lại bản cloud.`, 'review');
    A.render(); return;
  }
  if (outcome === 'UNKNOWN') {
    // keep the local close: if the cloud did not commit, the next sync writes the same close revision again
    A.audit('STEP 5 - CLOSE MONTH UNVERIFIED', `Chưa đọc được cloud để xác nhận ${trId}: ${r.error || ''}`);
    A.toast(`Chưa xác minh được CLOSE trên cloud (${r.error || 'mất kết nối'}). Dữ liệu trên máy giữ trạng thái đóng; mở lại màn hình khi có kết nối để kiểm tra.`, 'review');
    A.render(); return;
  }
  // confirmed by reading the cloud back (reply lost): this device now holds the cloud revision, so the next write does not conflict
  if (outcome === 'COMMITTED' && !r.ok && meta && A.adoptCommit) await A.adoptCommit(S.period, meta);
  if (outcome !== 'COMMITTED') {
    rollback();
    A.audit('STEP 5 - CLOSE MONTH FAILED', `Cloud chưa xác nhận: ${r.error}`);
    A.toast(cloudTransitionMessage('CHƯA đóng kỳ', { message: r.error }), 'block');
    A.render(); return;
  }
  for (const [a, t] of trail) A.audit(a, t);
  A.markDirty('audit');
  A.toast(doneMsg, 'pass');
  A.render();
}
export async function doReopen() {
  const S = A.S;
  if (!A.isAdmin()) { A.toast('Chỉ quản trị viên được mở lại kỳ đã đóng.', 'review'); return; }
  if (A.cloudOn() && A.cloudMeta) {
    try {
      const meta = await A.cloudMeta(S.period);
      if (meta && !(meta.summary && meta.summary.closed)) {
        A.toast('Cloud đang ở trạng thái OPEN nhưng dữ liệu trên máy vẫn CLOSED. Hãy Pull cloud để đồng bộ thay vì tạo thêm revision REOPEN.', 'block');
        return;
      }
    } catch (e) { A.toast(cloudTransitionMessage('REOPEN preflight', e), 'block'); return; }
  }
  const np = nextP(S.period);
  // v1.14.86 (audit AUD-03): the next period's status is read from the cloud itself, not from this device's cache
  if (A.cloudOn() && A.cloudMeta) {
    let nm;
    try { nm = await A.cloudMeta(np); } catch (e) { A.toast(`Không thể mở lại ${S.period}: không đọc được trạng thái kỳ kế tiếp ${np} trên cloud (${e.message || e}). Thử lại khi có kết nối.`, 'block'); return; }
    if (nm && nm.summary && nm.summary.closed) {
      A.toast(`Không thể mở lại ${S.period}: kỳ kế tiếp ${np} đã ĐÓNG trên cloud và đang phụ thuộc số dư cuối kỳ này. Mở lại ${np} trước, sau đó mới mở lại ${S.period}.`, 'block');
      return;
    }
  }
  const nd = await A.loadPeriodData(np).catch(() => null);
  if (nd && nd.closed && nd.closed.period === np) {
    A.toast(`Không thể mở lại ${S.period}: kỳ kế tiếp ${np} đã ĐÓNG và đang phụ thuộc số dư cuối kỳ này. Mở lại ${np} trước, sau đó mới mở lại ${S.period}.`, 'block');
    return;
  }
  const reason = (prompt(`Mở lại kỳ ${S.period} đã đóng (để sửa số liệu). Nhập lý do:`, '') || '').trim();
  if (!reason) return;
  const was = S.d.closed;
  S.d.closed = null;
  A.markDirty('closed');
  if (A.cloudOn()) {
    // v1.14.89 (audit AUD-09 / AUD-10): the REOPEN carries its transition id and reason; the result is read back from the
    // cloud. A lost reply after the commit must not put the device back to CLOSED (the next sync would close it again).
    const trId = SP.newTransitionId('REOPEN', S.period);
    if (A.setPendingTransition) A.setPendingTransition({ id: trId, kind: 'REOPEN', period: S.period, from: 'CLOSED', to: 'OPEN', at: nowISO(), reason });
    A.toast('Đang ghi revision MỞ LẠI KỲ lên cloud…', 'review');
    const r = await A.syncNow();
    let meta = null, metaError = false;
    try { meta = await A.cloudMeta(S.period); } catch { metaError = true; }
    const outcome = SP.transitionOutcome({ ok: r.ok, skipped: r.skipped, writtenId: r.writtenId, meta, metaError, id: trId, kind: 'REOPEN' });
    if (A.setPendingTransition) A.setPendingTransition(null);
    if (outcome === 'NOT_COMMITTED') {
      S.d.closed = was;
      A.markDirty('closed');
      A.toast(cloudTransitionMessage('CHƯA mở lại kỳ', { message: r.error }), 'block');
      A.render(); return;
    }
    if (outcome === 'COMMITTED' && !r.ok && meta && A.adoptCommit) await A.adoptCommit(S.period, meta);
    if (outcome === 'BY_OTHER' && meta && A.adoptCommit) await A.adoptCommit(S.period, meta);
    if (outcome === 'BY_OTHER') {
      const t = meta && meta.transition;
      A.audit('STEP 5 - REOPEN NOT APPLIED', `Kỳ đã được mở lại từ phiên khác${t ? ` (${t.actor || ''} · ${t.at || ''} · ${t.id || ''})` : ''}; yêu cầu ${trId} không ghi`);
      A.toast(`Kỳ ${S.period} đã được MỞ LẠI từ phiên khác${t && t.actor ? ` (${t.actor})` : ''}. Máy này theo trạng thái cloud (OPEN).`, 'review');
      A.render(); return;
    }
    if (outcome === 'UNKNOWN') {
      A.audit('STEP 5 - REOPEN UNVERIFIED', `Chưa đọc được cloud để xác nhận ${trId}: ${r.error || ''} · lý do: ${reason}`);
      A.toast(`Chưa xác minh được MỞ LẠI KỲ trên cloud (${r.error || 'mất kết nối'}). Máy này giữ trạng thái OPEN; mở lại màn hình khi có kết nối để kiểm tra.`, 'review');
      A.render(); return;
    }
  }
  S.d.closedEver = true;
  A.audit('STEP 5 - REOPEN PERIOD', `${reason} (đóng lúc ${was ? was.closedAt : '?'} bởi ${was ? was.closedBy : '?'})`);
  A.markDirty('closedEver', 'audit');
  A.toast(`Đã mở lại kỳ ${S.period}${A.cloudOn() ? ' (cloud đã xác nhận)' : ''}. Sau khi sửa: RUN FIFO → BUILD FG HISTORY → CLOSE MONTH.`, 'pass');
}

// ======================= migration / carry-forward =======================
export async function migratePhase3(g, S, period) {
  const d = S.d; const cell = (gr, r, c) => (gr && gr[r - 1] ? gr[r - 1][c - 1] : null);
  const oG = g['05_FG_OPENING'];
  if (oG) {
    const rows = [];
    for (let r = 5; r < oG.length; r++) { const x = oG[r] || []; if (!ttxt(x[2])) continue; rows.push(Object.fromEntries(F5.LAYER_FIELDS.map((f, i) => [f, x[i] ?? null]))); }
    d.fgOpen = { period, status: txt(cell(oG, 2, 2)) || 'LOADED - NOT VALIDATED', loadedAt: nowISO(), source: txt(cell(oG, 2, 6)), srcKind: 'MIGRATED', validatedAt: '', rows, stats: {} };
    if (rows.length) F5.validateOpeningFG(d.fgOpen, period);
  }
  const sG = g['05_SALES_COGS'];
  d.fifoOverrides = {};
  if (sG) for (let r = 5; r < sG.length; r++) { const x = sG[r] || []; if (ttxt(x[22]) && ttxt(x[12])) d.fifoOverrides[ttxt(x[22])] = utxt(x[12]); }
  const rG = g['05_RECONCILIATION'];
  d.s5cfg = { mode: utxt(cell(rG, 3, 12)) === 'STRICT_DATE' ? 'STRICT_DATE' : 'MONTHLY', tol: num(cell(rG, 4, 12)) || 1 };
  const xG = g['05_FG_ROLLFORWARD'];
  d.fgItems = [];
  if (xG) for (let r = 4; r < xG.length; r++) { const x = xG[r] || []; if (ttxt(x[0])) d.fgItems.push({ code: utxt(x[0]), name: ttxt(x[1]), unit: ttxt(x[2]) }); }
  const hG = g['05_FG_HISTORY']; let prevHist = [];
  if (hG) for (let r = 5; r < hG.length; r++) { const x = hG[r] || []; if (!ttxt(x[22]) && !ttxt(x[0])) continue; prevHist.push(Object.fromEntries(F5.HIST_FIELDS.map((f, i) => [f, x[i] ?? null]))); }
  const histThrough = ttxt(cell(hG, 2, 2));
  d.fgHistory = prevHist.length ? { through: histThrough, builtAt: '', rows: prevHist, nKeep: 0, nCOGS: 0, nClose: 0 } : null;
  let msg = '';
  try {
    if (d.fgOpen && String(d.fgOpen.status).startsWith('VALIDATED') && d.step4 && !d.step4.blocked) {
      await doRunFIFO();
      if (d.step5 && histThrough === period) doBuildHistory();
    } else msg = 'STEP 5: FG đầu kỳ chưa VALIDATED hoặc STEP 4 chưa chạy được – chưa chạy FIFO.';
  } catch (e) { msg = 'STEP 5: ' + e.message; }
  const res = d.step5;
  const cmp = [
    ['STEP 5 · FG đầu kỳ', d.fgOpen ? d.fgOpen.stats.amt : null, cell(oG, 3, 8)],
    ['STEP 5 · Giá vốn FIFO', res ? res.totals.cogsA : null, cell(g['05_COGS_SUMMARY'], 3, 11)],
    ['STEP 5 · Chuyển rework (5B)', res ? num(res.totals.rwTot) : null, cell(g['05_COGS_SUMMARY'], 3, 22)],
    ['STEP 5 · FG cuối kỳ', res ? res.totals.closeA : null, cell(g['05_COGS_SUMMARY'], 3, 13)],
    ['STEP 5 · Số lớp FG cuối kỳ', res ? res.totals.layers : null, cell(g['05_COGS_SUMMARY'], 3, 15)],
    ['STEP 5 · Dòng FG History', d.fgHistory && d.fgHistory.through === period ? d.fgHistory.rows.length : null, cell(hG, 3, 2)],
  ];
  return { cmp, msg };
}
/** Carried into the next period: FG history, rollforward item order, FIFO config; opening FG is rolled forward when the period was closed. */
export function carryForward(prev, newPeriod) {
  const out = {};
  if (prev.fgHistory) out.fgHistory = prev.fgHistory;
  if (prev.fgItems) out.fgItems = prev.fgItems;
  if (prev.s5cfg) out.s5cfg = prev.s5cfg;
  if (prev.step5 && prev.closed && prev.closed.period === prev.step5.period && prevPeriod(newPeriod) === prev.step5.period) {
    try {
      // v1.14.73: the NRV approved at the previous close goes with the layers, and 5P sees the opening provision as carried
      out.fgOpen = F5.openingFromClosing(prev.step5, newPeriod, '', nrvCarryAdd(prev.step5, prev.nrvDecision));
      out.fgOpen.provSource = carriedSource(prev.step5, prev.nrvDecision, prev.step5.period, 'carry');
    } catch { /* not reconciled */ }
  }
  return out;
}
export { F5 };
