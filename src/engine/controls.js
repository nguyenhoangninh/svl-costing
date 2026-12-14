// Control Center checkpoints (port of 00_CONTROL_CENTER formulas rows 9-70)
import { ttxt, num, headerCol, headerColAny, isNumeric, cellYM, cellDateSerial } from './util.js';
import { ruleSummary } from './step2report.js';
import { blockingSummary } from './dataquality.js';

const abs = Math.abs;
export const FALLBACK_REVIEW = 0.05;
/** Amount allocated through the broad STEP 2 fallbacks ('O fallback ALL', 'S other -> equal T+O', R6 on R5a–c or RM Cost basis). */
export function fallbackAlloc(s2) {
  let a = 0;
  for (const d of (s2 && s2.detail) || []) { const note = String(d[17] || ''); if (note.includes('fallback ALL') || ['FALLBACK EQUAL', 'FALLBACK RM COST', 'FALLBACK R5 BASIS'].includes(d[16])) a += num(d[15]); }
  return a;
}
function overall(rows, nextOk, nextBad) {
  const st = rows.map((r) => r.status);
  const ok = st.filter((s) => s === 'PASS' || s === 'CURRENT' || s === 'INFO').length;
  const has = (p) => st.some((s) => s.startsWith(p));
  const status = has('BLOCK') || has('CHECK') ? 'BLOCK'
    : st.some((s) => s === 'NOT RUN') || has('RERUN') ? 'RERUN REQUIRED'
      : has('REVIEW') ? 'PASS WITH REVIEW' : 'PASS';
  return { okText: `${ok} / ${rows.length} OK`, status, next: status.startsWith('PASS') ? nextOk : nextBad };
}
const cp = (no, label, expected, actual, diff, status, rule) => ({ no, label, expected, actual, diff, status, rule });
const later = (a, b) => (a || '') >= (b || ''); // ISO timestamps

/** ERP transaction-date integrity: out-of-period, blank, invalid and missing Date column all block STEP 2. */
const dateCache = new WeakMap();
export function outOfPeriodRows(datasets, period) {
  const out = [];
  const keyNames = ['Code', 'PC No.', 'MI No.', 'MR No.', 'Material Code', 'Item Code', 'Product Code'];
  const qtyNames = ['Quantity', 'Base Qty', 'Current Complete Qty', 'Current Issue Qty', 'Bad Quantity'];
  for (const [k, ds] of Object.entries(datasets || {})) {
    if (!ds || !ds.rows || !ds.header) continue;
    let x = dateCache.get(ds);
    if (!x || x.period !== period) {
      const dc = headerCol(ds.header, 'Date'), ac = headerCol(ds.header, 'Total Cost');
      const kc = keyNames.map((n) => headerCol(ds.header, n)).filter((i) => i >= 0);
      const qc = qtyNames.map((n) => headerCol(ds.header, n)).filter((i) => i >= 0);
      let outside = 0, blank = 0, invalid = 0, missingDateColumn = 0, amt = 0; const months = new Set();
      const tx = (r) => {
        const keys = kc.map((i) => ttxt(r[i])).filter(Boolean);
        if (!keys.length) return false; // footer/subtotal rows with an amount but no business key are not transactions
        if (keys.some((v) => /^(TOTAL|NOTICE)\b/i.test(v) || /access right/i.test(v))) return false; // ERP footer / access-right notice line
        if (qc.length && ac >= 0 && !qc.some((i) => isNumeric(r[i]) && num(r[i]) !== 0) && !(isNumeric(r[ac]) && num(r[ac]) !== 0)) return false; // no quantity and no amount
        return true;
      };
      for (const r of ds.rows) {
        if (!tx(r)) continue;
        if (dc < 0) { missingDateColumn++; if (ac >= 0 && isNumeric(r[ac])) amt += num(r[ac]); continue; }
        const raw = r[dc];
        if (raw === null || raw === undefined || ttxt(raw) === '') { blank++; if (ac >= 0 && isNumeric(r[ac])) amt += num(r[ac]); continue; }
        const serial = cellDateSerial(raw);
        if (serial === null) { invalid++; if (ac >= 0 && isNumeric(r[ac])) amt += num(r[ac]); continue; }
        const ym = cellYM(raw);
        if (ym !== period) { outside++; months.add(ym); if (ac >= 0 && isNumeric(r[ac])) amt += num(r[ac]); }
      }
      x = { period, n: outside + blank + invalid + missingDateColumn, outside, blank, invalid, missingDateColumn, amt, months: [...months].filter(Boolean).sort() };
      dateCache.set(ds, x);
    }
    if (x.n) out.push({ key: k, ...x });
  }
  return out;
}
export function step1Controls(s1, accessLimited = 0, dateIssues = [], dq = null) {
  const imported = s1.checklist.filter((c) => c.status === 'IMPORTED').length;
  const noData = s1.checklist.filter((c) => c.status === 'NO DATA').length;
  const missing = 21 - imported - noData;
  const sysReady = Object.values(s1.bySys).filter((s) => s.status === 'READY').length;
  // v1.14.25: abnormal ERP material lines (PC-M / MI-M) must be confirmed at STEP 1 before STEP 2
  const dqFix = !!(dq && dq.status === 'BLOCK - FIX DATA');
  const dqBlock = !!(dq && (dq.status === 'BLOCK - CONFIRM' || dqFix)), dqConfirmed = !!(dq && dq.status === 'REVIEW - CONFIRMED');
  return {
    coreReady: `${imported + noData} / 21`, sysReady: `${sysReady} / 3`,
    status: dateIssues.length || dqBlock ? 'BLOCK' : sysReady === 3 && imported + noData === 21 ? (dqConfirmed ? 'PASS WITH REVIEW' : 'PASS') : missing === 21 ? 'NOT RUN' : 'REVIEW',
    imported, noData, missing, totalRows: s1.checklist.reduce((a, c) => a + c.dataRows, 0), accessLimited,
    next: missing === 0 ? (dateIssues.length ? `Sửa / xuất lại ${dateIssues.length} báo cáo có lỗi ngày giao dịch trước khi chạy STEP 2` : dqFix ? `Sửa file ERP có ô số không đọc được rồi import lại (STEP 1)${dq.blocking && dq.blocking.length ? ': ' + blockingSummary(dq.blocking) : ''}` : dqBlock ? `Rà soát và xác nhận dữ liệu ERP bất thường (STEP 1) trước khi chạy STEP 2${dq.blocking && dq.blocking.length ? ': ' + blockingSummary(dq.blocking) : ''}` : 'Chạy STEP 2') : 'Import các báo cáo còn thiếu',
    result: missing === 0 ? (dateIssues.length ? 'BLOCK - ERP DATE CONTROL' : dqFix ? 'BLOCK - SỬA DỮ LIỆU ERP' : dqBlock ? 'BLOCK - XÁC NHẬN DỮ LIỆU BẤT THƯỜNG' : dqConfirmed ? 'PASS - ĐÃ XÁC NHẬN BẤT THƯỜNG' : 'PASS') : missing === 21 ? 'NOT RUN' : 'REVIEW',
    dateIssues, dq,
  };
}

export function step2Controls(st) {
  const { period, step2: s2, register: reg, latestImport } = st;
  if (!s2) return { rows: [], okText: '0 / 10 OK', status: 'NOT RUN', next: 'Chạy STEP 2 – Phân bổ Stock Out' };
  const t = s2.total;
  const curRows = reg ? reg.rows.filter((r) => r.active === 'Y') : [];
  const fgQty = reg ? reg.rows.reduce((a, r) => a + (+r.issueQty || 0), 0) : 0;
  const fgAmt = reg ? reg.rows.reduce((a, r) => a + (+r.erpRef || 0), 0) : 0;
  const blocks = reg ? reg.rows.filter((r) => String(r.inputCheck || '').startsWith('BLOCK')).length : 0;
  const rows = [
    cp('01', 'Source = Allocated + Unallocated + Consumption', t.src, t.alloc + t.unalloc + (t.cons || 0), t.alloc + t.unalloc + (t.cons || 0) - t.src, abs(t.alloc + t.unalloc + (t.cons || 0) - t.src) < 0.01 ? 'PASS' : 'CHECK', 'STOCK OUT ALLOCATION – dòng TOTAL (Consumption = tiêu hao NVL → 632)'),
    cp('02', 'Stock Out chưa phân bổ', 0, t.unalloc, t.unalloc, abs(t.unalloc) < 0.01 ? 'PASS' : 'REVIEW', 'Phải bằng 0'),
    cp('03', 'Trạng thái engine phân bổ', 'PASS', s2.status, '', s2.status === 'PASS' ? 'PASS' : 'CHECK', 'Kết quả engine STEP 2'),
    cp('04', 'Kỳ STEP 2 = kỳ báo cáo', period, s2.period, '', s2.period === period ? 'PASS' : 'BLOCK', 'Chặn lệch kỳ'),
    cp('05', 'Freshness: chạy sau import ERP', latestImport, s2.runAt, '', !s2.runAt ? 'NOT RUN' : later(s2.runAt, latestImport) ? 'CURRENT' : 'RERUN STEP 2', 'Expected = import ERP gần nhất | Actual = lần chạy STEP 2'),
    cp('06', '2B · Số dòng FG Stock Out (Rework)', 'INFO', curRows.length, '', 'INFO', 'FG xuất kho không phải NVL – chuyển sang Rework FIFO'),
    cp('07', '2B · Số lượng FG xuất (nguồn Rework)', 'INFO', fgQty, '', 'INFO', 'Register cột Issue Qty'),
    cp('08', '2B · Giá trị FG theo ERP (memo)', 'MEMO', fgAmt, '', 'INFO', 'Không phải cơ sở định giá – FIFO ở STEP 5B'),
    cp('09', '2B · Dòng Rework bị BLOCK', 0, blocks, blocks, blocks === 0 ? 'PASS' : 'BLOCK', 'Register cột Input Check'),
    cp('10', '2B · Register cập nhật sau STEP 2', s2.runAt, reg ? reg.refreshedAt : '', '', !reg || !reg.refreshedAt ? (curRows.length === 0 ? 'PASS' : 'NOT RUN') : later(reg.refreshedAt, s2.runAt) ? 'CURRENT' : 'RERUN STEP 2', 'Expected = lần chạy STEP 2 | Actual = cập nhật register'),
  ];
  // audit F-12: Stock Out spread by the broad fallbacks (O → all O lots, S other → equal T+O) is visible, and REVIEW above 5 %
  const fb = fallbackAlloc(s2), fr = t.alloc ? Math.abs(fb / t.alloc) : 0;
  const needFbApproval = Math.abs(fb) > 1 && fr > FALLBACK_REVIEW;
  const ap = s2.fallbackApproval;
  const fbApproved = !!(ap && Math.abs(num(ap.amount) - fb) <= 1 && Math.abs(num(ap.totalAlloc) - num(t.alloc)) <= 1);
  // v1.14.18: amounts in whole VND (no fractional display); the ratio is shown as text, the threshold as an amount.
  if (s2.detail) {
    const threshold = Math.round(FALLBACK_REVIEW * num(t.alloc)), fbR = Math.round(fb);
    const pctTxt = `${(fr * 100).toFixed(2).replace('.', ',')}%`;
    rows.push(cp('11', 'Stock Out phân bổ theo quy tắc dự phòng rộng', threshold, fbR, fbR - threshold, needFbApproval ? (fbApproved ? 'REVIEW - APPROVED' : 'BLOCK - APPROVAL') : 'INFO', `Kỳ vọng = ngưỡng ${FALLBACK_REVIEW * 100}% × tổng đã phân bổ; Chênh lệch = số tiền vượt ngưỡng (VND). Tỷ lệ thực tế ${pctTxt}. Vượt ngưỡng phải được Quản trị xác nhận kèm lý do`));
    // broad rules only (R4c = O còn lại → mọi lô O, R6 = S khác → T+O): the same amount as fallbackAlloc
    for (const r of ruleSummary(s2).filter((x) => x.code === 'R4c' || x.code === 'R6')) {
      rows.push(cp(`11.${r.code}`, `${r.code} · ${r.label}`, '', Math.round(r.alloc), '', 'INFO', `${r.lines} dòng PC · ${(r.share * 100).toFixed(2).replace('.', ',')}% tổng đã phân bổ`));
    }
  }
  return { rows, ...overall(rows, 'Chạy STEP 3 – Material WIP', 'Xử lý các checkpoint STEP 2 rồi chạy lại STEP 2') };
}

export function step3Controls(st) {
  const { period, opening: op, step3: s3, step2: s2 } = st;
  const opStatus = op ? op.status || 'NOT VALIDATED' : 'NO DATA';
  const opAmt = op && op.stats ? op.stats.totalAmt : 0;
  const rows = [
    cp('01', 'Trạng thái Opening WIP', 'READY', opStatus, '', opStatus === 'READY' ? 'PASS' : opStatus.startsWith('READY') ? 'REVIEW' : 'BLOCK', 'Kết quả validate WIP_OPENING'),
    cp('02', 'Kỳ Opening WIP = kỳ báo cáo', period, op ? op.period : '', '', op && op.period === period ? 'PASS' : 'BLOCK', 'Chặn lệch kỳ'),
  ];
  if (!s3) {
    rows.push(cp('03', 'Opening WIP dùng trong STEP 3', opAmt, '', '', 'NOT RUN', 'WIP_OPENING = opening của Material WIP'));
    return { rows, okText: `${rows.filter((r) => r.status === 'PASS').length} / 10 OK`, status: 'NOT RUN', next: 'Chạy STEP 3 – Material WIP' };
  }
  const S = s3.summary, c = s3.checks;
  const exp6 = S.opening + S.inAmt - S.outAmt;
  rows.push(
    cp('03', 'Opening WIP dùng trong STEP 3', opAmt, S.opening, S.opening - opAmt, abs(S.opening - opAmt) < 1 ? 'PASS' : 'RERUN STEP 3', 'WIP_OPENING = opening của Material WIP'),
    cp('04', 'WIP vào (MI + Stock Out)', 'INFO', S.inAmt, '', 'INFO', 'Material WIP'),
    cp('05', 'WIP ra (PC + MR + Stock Out)', 'INFO', S.outAmt, '', 'INFO', 'Material WIP'),
    cp('06', 'Closing WIP ERP = Opening + Vào − Ra', exp6, S.closingAmt, S.closingAmt - exp6, abs(S.closingAmt - exp6) < 1 ? 'PASS' : 'CHECK', 'Roll-forward trước STEP 3B'),
    cp('07', 'Stock Out khớp STEP 2', 0, c.soVsStep2.value, c.soVsStep2.value, c.soVsStep2.status, 'Đối chiếu độc lập với STEP 2'),
    ...(c.consVsStep2 && c.consVsStep2.lines ? [cp('07b', 'Tiêu hao NVL ngoài WIP (632 / 152)', 0, c.consVsStep2.value, c.consVsStep2.value, c.consVsStep2.status, 'Dòng Stock Out tiêu hao không qua TK 154; tổng phải bằng tiêu hao STEP 2')] : []),
    cp('08', 'Chi phí NVL PC-M vs PC-P', 0, c.pcmVsPcp.value, c.pcmVsPcp.value, c.pcmVsPcp.status, 'Đối chiếu độc lập PC-M ↔ PC-P'),
    cp('09', 'Ngoại lệ cần review', 0, c.exceptions.value, c.exceptions.value, c.exceptions.value === 0 ? 'PASS' : 'REVIEW', 'Số lượng âm / thiếu master data'),
    cp('10', 'Kỳ & freshness', period, s3.period, '', s3.period !== period ? 'BLOCK' : later(s3.runAt, s2 ? s2.runAt : '') && later(s3.runAt, op ? op.changedAt || '' : '') ? 'CURRENT' : 'RERUN STEP 3', 'Chạy sau STEP 2 và sau mọi thay đổi Opening WIP'),
  );
  // audit F-22: ERP S material issue / consumption is outside the 154 costing (VBA IC_SubsystemMemo) – shown, not costed
  if (st.datasets) {
    const mi = dsTotal(st.datasets['MI-M-S']), pc = dsTotal(st.datasets['PC-M-S']);
    rows.push(cp('11', 'Hệ S: xuất NVL MI-M-S (ngoài giá thành 154)', 'INFO', mi, '', 'INFO', 'STEP 3/4 chỉ tính hệ T và O'),
      cp('12', 'Hệ S: tiêu hao PC-M-S (ngoài giá thành 154)', 'INFO', pc, mi - pc, 'INFO', 'MI − PC = biến động WIP hệ S, đối chiếu trên FAST'));
  }
  return { rows, ...overall(rows, 'Chạy STEP 3B – Điều chỉnh WIP trực tiếp', 'Xử lý các checkpoint STEP 3A, chạy lại STEP 3') };
}
function dsTotal(ds) {
  if (!ds || !ds.rows) return 0;
  const c = headerCol(ds.header, 'Total Cost'); if (c < 0) return 0;
  let s = 0; for (const r of ds.rows) if (isNumeric(r[c])) s += num(r[c]);
  return s;
}

/** Rows whose first column says the ERP user lacked access rights (Control Center M22). */
export function accessLimitedCount(datasets) {
  let n = 0;
  for (const ds of Object.values(datasets || {})) for (const r of ds.rows || []) if (ttxt(r[0]).toLowerCase().includes('access right')) n++;
  return n;
}

/** STEP 3B checkpoints (00_CONTROL_CENTER rows 75-95). x = derived 3B context from the app. */
export function step3bControls(x) {
  const { period, input, inputD, engine, engDyn, detail, control, reg632, wf, balancePass, step3, step4Posted } = x;
  const TOLA = 1;
  const inN = (input || []).filter((r) => ttxt(r.code)).length;
  // No CHECK NEGATIVE material in STEP 3A and nothing in INPUT: STEP 3B has nothing to adjust (no BUILD / APPLY needed).
  const negN = step3 ? step3.rows.filter((r) => r.status === 'CHECK NEGATIVE').length : 0;
  if (step3 && step3.period === period && negN === 0 && inN === 0) {
    const rows0 = [
      cp('01', 'Kỳ STEP 3A = kỳ báo cáo', period, step3.period, '', 'PASS', '03_WIP_ALLOCATION'),
      cp('02', 'Vật tư WIP âm (CHECK NEGATIVE) ở STEP 3A', 0, 0, 0, 'PASS', 'Không có vật tư âm – kỳ này không cần điều chỉnh WIP (không BUILD / APPLY)'),
      cp('03', 'WIP cuối = Closing ERP (không điều chỉnh)', wf ? wf.erpClosing : '', wf ? wf.finalClosing : '', wf ? wf.bridge : '', wf && wf.bridgeStatus === 'PASS' ? 'PASS' : 'CHECK', 'Final Closing WIP'),
    ];
    const o0 = overall(rows0, '', '');
    return { rows: rows0, okText: o0.okText, status: o0.status, next: 'Không có WIP âm – không cần STEP 3B. Chạy STEP 4', approve: 0, holdRev: 0, noNegative: true };
  }
  const rowsC = control ? control.rows : [];
  // v1.15.1: a BLOCK material the reviewer put on HOLD books nothing, so its BLOCK is a warning (REVIEW), not a stop
  const held = new Set(rowsC.filter((r) => String(r.status).startsWith('BLOCK') && String(r.decision).toUpperCase() === 'HOLD').map((r) => String(r.code)));
  const sev = (codes) => (codes.some((c) => !held.has(String(c))) ? 'BLOCK' : 'REVIEW - HOLD');
  const inBlk = (inputD || []).filter((r) => String(r.check).startsWith('BLOCK'));
  const blocksIn = inBlk.length;
  const detBlk = (detail || []).filter((d) => String(d.status).startsWith('BLOCK'));
  const passC = rowsC.filter((r) => r.status === 'PASS').length;
  const approve = rowsC.filter((r) => String(r.decision).toUpperCase() === 'APPROVE').length;
  const holdRev = rowsC.filter((r) => ['HOLD', 'REVIEW'].includes(String(r.decision).toUpperCase())).length;
  const blankDec = rowsC.filter((r) => !ttxt(r.decision)).length;
  const sumZ = rowsC.reduce((a, r) => a + (+r.wipPostAmt || 0), 0);
  const sumAB = rowsC.reduce((a, r) => a + (+r.pcPostAmt || 0), 0);
  const sumABnon632 = rowsC.filter((r) => r.method !== 'DIRECT_632').reduce((a, r) => a + (+r.pcPostAmt || 0), 0);
  const engPosted = (engDyn || []).filter((e) => e.Y === 'Y').reduce((a, e) => a + e.AA, 0);
  const shareBadRows = rowsC.filter((r) => r.method !== 'DIRECT_632' && Math.abs((+r.share || 0) - 1) > 0.000001);
  const shareBad = shareBadRows.length;
  const pending632 = (reg632 || []).filter((r) => r.record === 'READY FOR ACCOUNTING' || r.record === 'PENDING RECORD INFO').length;
  const builtAt = control ? control.builtAt : '', appliedAt = control ? control.appliedAt : '';
  // v1.15.2: checkpoint 10 checks that every CONTROL row has a decision. APPROVE all, HOLD all (NO ADJ) and a mix are all valid decisions;
  // only a missing decision or a row left on REVIEW stays REVIEW.
  const holdN = rowsC.filter((r) => String(r.decision).toUpperCase() === 'HOLD').length;
  const revN = rowsC.filter((r) => String(r.decision).toUpperCase() === 'REVIEW').length;
  const decided = rowsC.length - blankDec;
  const d84 = !rowsC.length ? 'PASS' : blankDec > 0 ? 'REVIEW - DECISION MISSING' : revN > 0 ? 'REVIEW - DECISION REVIEW' : 'PASS';
  const postedOK = rowsC.filter((r) => r.postCheck === 'POSTED PASS' || r.postCheck === '632 REGISTER READY').length;
  const fresh = !builtAt ? 'NOT RUN' : (step3 && builtAt < step3.runAt) || x.buildStale ? 'RERUN BUILD' : approve === 0 && !rowsC.some((r) => r.gate === 'READY TO POST') ? 'CURRENT' : (appliedAt || '') < builtAt ? 'RERUN APPLY' : 'CURRENT';
  const rows = [
    cp('01', 'Kỳ INPUT = kỳ báo cáo', period, step3 ? step3.period : '', '', step3 && step3.period === period ? 'PASS' : 'BLOCK', '03_WIP_DIRECT_ADJ_INPUT B2'),
    cp('02', 'Số vật tư trong INPUT', '> 0', inN, '', inN > 0 ? 'PASS' : 'NOT RUN', 'Vật tư WIP âm đưa vào INPUT'),
    cp('03', 'Dòng INPUT bị BLOCK', 0, blocksIn, blocksIn, blocksIn === 0 ? 'PASS' : sev(inBlk.map((r) => r.key || r.code)), 'INPUT cột Input Check'),
    cp('04', 'Kỳ cơ sở ENGINE', period, engine ? engine.period : '', '', engine && engine.period === period ? 'PASS' : 'RERUN ENGINE', 'Tự dựng lại từ PC-M / PC-P khi BUILD'),
    cp('05', 'Số dòng DETAIL', '> 0', detail ? detail.length : 0, '', detail && detail.length ? 'PASS' : 'RERUN BUILD', 'Chạy 1 BUILD / REFRESH'),
    cp('06', 'Dòng DETAIL bị BLOCK', 0, detBlk.length, '', detBlk.length ? sev(detBlk.map((d) => d.code)) : 'PASS', 'Share = 0 / ERP amount = 0'),
    cp('07', 'CONTROL PASS = số vật tư INPUT', inN, passC, passC - inN, passC === inN ? 'PASS' : rowsC.some((r) => String(r.status).startsWith('BLOCK')) ? sev(rowsC.filter((r) => String(r.status).startsWith('BLOCK')).map((r) => r.code)) : 'REVIEW', 'CONTROL cột Control Status'),
    cp('08', 'Tỷ lệ phân bổ <> 100% (dòng)', 0, shareBad, shareBad, shareBad === 0 ? 'PASS' : sev(shareBadRows.map((r) => r.code)), 'Share phải bằng 100%'),
    cp('09', 'Chiều số dư', rowsC.length, balancePass, balancePass - rowsC.length, balancePass === rowsC.length ? 'PASS' : 'REVIEW', 'Điều chỉnh phải làm giảm |WIP ERP|'),
    cp('10', 'Vật tư đã có quyết định (APPROVE / HOLD / REVIEW)', rowsC.length, decided, decided - rowsC.length, d84, `APPROVE ${approve} · HOLD ${holdN} · REVIEW ${revN} – APPROVE = post | HOLD / REVIEW = không điều chỉnh`),
    cp('11', 'Đã APPROVE nhưng chưa APPLY', 0, rowsC.filter((r) => r.gate === 'APPROVED - AWAIT APPLY').length, '', rowsC.some((r) => r.gate === 'APPROVED - AWAIT APPLY') ? 'RERUN APPLY' : 'PASS', 'Chạy 2 APPLY & SYNC'),
    cp('12', 'Posted PASS / sổ 632', approve, postedOK, postedOK - approve, rowsC.some((r) => r.postCheck === 'POST CHECK') ? 'CHECK' : postedOK === approve ? 'PASS' : 'RERUN APPLY', 'CONTROL cột Post Check'),
    cp('13', 'CONTROL: vế WIP + vế PC = 0', 0, sumZ + sumAB, sumZ + sumAB, Math.abs(sumZ + sumAB) <= TOLA ? 'PASS' : 'CHECK', 'CONTROL Z + AB'),
    cp('14', 'WIP_ALLOCATION = vế WIP CONTROL', sumZ, wf ? wf.approvedAdj : 0, (wf ? wf.approvedAdj : 0) - sumZ, Math.abs((wf ? wf.approvedAdj : 0) - sumZ) <= TOLA ? 'PASS' : 'CHECK', '03_WIP_ALLOCATION cột Direct Adj Amount'),
    cp('15', 'ENGINE → PC = vế PC CONTROL ★', sumABnon632, engPosted, engPosted - sumABnon632, Math.abs(engPosted - sumABnon632) <= TOLA ? 'PASS' : 'BLOCK', 'Số thực sự vào PC-P'),
    cp('16', 'WIP cuối = Closing ERP + điều chỉnh', wf ? wf.erpClosing + wf.approvedAdj : 0, wf ? wf.finalClosing : 0, wf ? wf.bridge : 0, wf && wf.bridgeStatus === 'PASS' ? 'PASS' : 'CHECK', 'Final Closing WIP'),
    cp('17', 'Vật tư WIP âm còn lại', 0, wf ? wf.negFinal : 0, wf ? wf.negFinal : 0, wf && wf.negFinal === 0 ? 'PASS' : 'REVIEW', 'Final closing qty < 0 hoặc giá trị âm'),
    // v1.15.3: STEP 4 not run yet is the next step, not a 3B rerun – INFO; RERUN STEP 4 only when STEP 4 ran with another 3B amount
    (step4Posted === undefined || step4Posted === null)
      ? cp('18', 'STEP 4 nhận = ENGINE posted', engPosted, '', '', 'INFO', 'STEP 4 chưa chạy – STEP 4 sẽ nhận số 3B khi chạy')
      : cp('18', 'STEP 4 nhận = ENGINE posted', engPosted, step4Posted, step4Posted - engPosted, Math.abs(step4Posted - engPosted) <= TOLA ? 'PASS' : 'RERUN STEP 4', 'Snapshot lần chạy STEP 4'),
    cp('19', 'DIRECT_632 chờ ghi sổ', 0, pending632, pending632, pending632 === 0 ? 'PASS' : 'REVIEW', 'Ghi Nợ/Có 632 trên FAST'),
    cp('20', 'Freshness: Build ≥ STEP 3, Apply ≥ Build', step3 ? step3.runAt : '', appliedAt || builtAt, '', fresh, 'Expected = STEP 3 | Actual = lần Apply'),
  ];
  // audit F-13: materials whose current-period movement points at another ERP than the map
  const erpChanged = ((x.erpMap && x.erpMap.rows) || []).filter((r) => String(r.review).startsWith('REVIEW - ERP CHANGED') && !ttxt(r.override)).length;
  // v1.14.24: materials with 0 VND on PC-M and in WIP are split by quantity (0 VND posted) instead of blocking the BUILD
  const zv = (engine && engine.zeroValue) || [];
  if (engine) rows.push(cp('22', 'Vật tư giá trị 0 (PC-M & WIP = 0 VND) chia theo SL', 'INFO', zv.length, '', 'INFO', zv.length ? `Ghi sổ 0 VND: ${zv.map((z) => `${z.key} (${z.erp})`).join(', ')}` : 'Không có'));
  if (x.erpMap) rows.push(cp('21', 'ERP map: vật tư đổi hệ ERP cần xác nhận', 0, erpChanged, erpChanged, erpChanged ? 'REVIEW' : 'PASS', 'Refresh ERP MAP → cột Review = ERP CHANGED → đặt User ERP Override'));
  // v1.16.0 (audit ACC-07): materials held negative for NEG_HOLD_ALERT consecutive periods or more need an explanation
  if (x.negHold) {
    const long = x.negHold.filter((r) => r.streak >= 3);
    const open = long.filter((r) => !String(r.note || r.prevNote || '').trim());
    rows.push(cp('23', 'WIP âm treo từ 3 kỳ liên tiếp chưa giải trình', 0, open.length, open.length, open.length ? 'REVIEW' : 'PASS',
      x.negHoldFrom ? `Treo ≥ 3 kỳ: ${long.length} mã · giải trình ở bảng WIP âm treo` : 'Chưa có số liệu kỳ trước (bắt đầu theo dõi từ kỳ này)'));
  }
  for (const r of rows) r.hint = HINT_3B[r.no] || '';
  const o = overall(rows, '', '');
  // v1.16.0 (audit CTL-01): read checkpoints by number, never by position in the list
  const s = (no) => { const r = rows.find((x) => x.no === no); return r ? r.status : 'PASS'; };
  let next;
  if (s('20') === 'NOT RUN') next = 'Chạy 1 BUILD / REFRESH';
  else if (s('04') !== 'PASS') next = 'Chạy 1 BUILD (tự dựng lại ENGINE)';
  else if (s('01') !== 'PASS' || s('02') !== 'PASS' || s('03') === 'BLOCK') next = 'Sửa INPUT';
  else if (s('05') !== 'PASS' || s('20') === 'RERUN BUILD') next = 'Chạy 1 BUILD / REFRESH';
  else if (['06', '07', '08', '09'].some((n) => s(n) === 'BLOCK')) next = 'Xử lý BLOCK trong CONTROL (sửa nguyên nhân rồi BUILD lại, hoặc HOLD – không điều chỉnh)';
  else if (s('06') !== 'PASS' && s('06') !== 'REVIEW - HOLD') next = 'Chạy 1 BUILD / REFRESH';
  else if (s('10') === 'REVIEW - DECISION MISSING') next = 'Người duyệt: APPROVE / HOLD trong CONTROL';
  else if (s('11') !== 'PASS' || s('12') !== 'PASS' || s('20') === 'RERUN APPLY') next = 'Chạy 2 APPLY & SYNC';
  else if (['13', '14', '15', '16'].some((n) => s(n) !== 'PASS')) next = 'Kiểm tra cầu nối posting (13-16)';
  else if (s('18') !== 'PASS' && s('18') !== 'INFO') next = 'Chạy lại STEP 4 (STEP 4 đang dùng số 3B cũ)';
  else if (s('18') === 'INFO') next = 'Chạy STEP 4';
  else if (s('17') !== 'PASS' || s('19') !== 'PASS') next = approve === 0 ? 'HOLD – không điều chỉnh WIP. Chạy STEP 4' : 'Xem lại WIP âm còn lại / sổ 632';
  else next = 'Chạy STEP 4';
  return { rows, okText: o.okText, status: o.status, next, approve, holdRev };
}

/** v1.16.0 (audit CTL-01): when each STEP 3B checkpoint passes, warns and stops – shown as the checkpoint's tooltip. */
const HINT_3B = {
  '01': 'PASS: INPUT cùng kỳ báo cáo · Chặn: khác kỳ',
  '02': 'PASS: có vật tư WIP âm trong INPUT · Chưa chạy: INPUT trống',
  '03': 'PASS: không dòng INPUT nào BLOCK · Cảnh báo (REVIEW - HOLD): dòng BLOCK đã HOLD · Chặn: dòng BLOCK chưa HOLD',
  '04': 'PASS: ENGINE dựng cho kỳ này · Chạy lại: ENGINE cũ hoặc chưa có',
  '05': 'PASS: có dòng DETAIL · Chạy lại: chưa BUILD',
  '06': 'PASS: không dòng DETAIL nào BLOCK · Cảnh báo (REVIEW - HOLD): BLOCK đã HOLD · Chặn: BLOCK chưa HOLD',
  '07': 'PASS: mọi vật tư INPUT có CONTROL PASS · Cảnh báo: còn vật tư chưa PASS hoặc BLOCK đã HOLD · Chặn: BLOCK chưa HOLD',
  '08': 'PASS: tỷ lệ phân bổ mỗi vật tư = 100% · Cảnh báo (REVIEW - HOLD): lệch nhưng đã HOLD · Chặn: lệch chưa HOLD',
  '09': 'PASS: điều chỉnh làm giảm |WIP ERP| ở mọi vật tư · Cảnh báo: có vật tư điều chỉnh sai chiều',
  '10': 'PASS: mọi vật tư đã có quyết định (APPROVE / HOLD) · Cảnh báo: còn dòng trống hoặc để REVIEW',
  '11': 'PASS: không còn dòng APPROVE chờ APPLY · Chạy lại: bấm 2 APPLY & SYNC',
  '12': 'PASS: số dòng đã post = số APPROVE · Kiểm tra: lệch posting · Chạy lại: chưa APPLY',
  '13': 'PASS: vế WIP + vế PC = 0 · Kiểm tra: lệch',
  '14': 'PASS: WIP_ALLOCATION khớp vế WIP CONTROL · Kiểm tra: lệch',
  '15': 'PASS: số vào PC-P khớp vế PC CONTROL · Chặn: lệch',
  '16': 'PASS: WIP cuối = Closing ERP + điều chỉnh · Kiểm tra: lệch',
  '17': 'PASS: không còn vật tư WIP âm · Cảnh báo: còn WIP âm (ví dụ do HOLD)',
  '18': 'PASS: STEP 4 đã nhận đúng số 3B · Thông tin: STEP 4 chưa chạy · Chạy lại: STEP 4 dùng số 3B cũ',
  '19': 'PASS: không còn dòng DIRECT_632 chờ ghi sổ · Cảnh báo: còn dòng chờ ghi trên FAST',
  '20': 'PASS / CURRENT: BUILD sau STEP 3, APPLY sau BUILD · Chạy lại: BUILD hoặc APPLY cũ',
  '21': 'PASS: không vật tư nào đổi hệ ERP · Cảnh báo: cần xác nhận ERP Override',
  '22': 'Thông tin: vật tư giá trị 0 chia theo SL, ghi sổ 0 VND',
  '23': 'PASS: không mã nào treo WIP âm từ 3 kỳ mà thiếu giải trình · Cảnh báo: có mã cần giải trình (tab WIP âm treo)',
};

/** STEP 4 checkpoints (00_CONTROL_CENTER rows 101-114). */
export function step4Controls(x) {
  const { period, salesImport, pm, gl, s4, fl, freshness, engPosted, registerCarry } = x;
  const stg = salesImport && salesImport.rows ? salesImport.rows.length : 0;
  const saved = salesImport && String(salesImport.status).includes('SAVED');
  const missing = pm ? pm.rows.filter((r) => r.status === 'MISSING PRICE').length : '';
  const glReady = gl && gl.period === period && s4 && !s4.blocked;
  const rec = s4 && s4.recon ? s4.recon.rows : [];
  const r8 = rec[4], r12 = rec[8], r13 = rec[9];
  const t = fl ? fl.totals : null;
  const step4Adj = t ? t.wipAdj : null;
  const carryCA = t ? t.carryIn : 0;
  const build = r8 && t ? r8.result + r12.result + r13.result + t.wipAdj + t.carryIn : null;
  const rows = [
    cp('01', 'Doanh thu đã Validate & Save', 'SAVED', saved ? 'SAVED' : salesImport ? salesImport.status : '', '', saved || stg === 0 ? 'PASS' : 'REVIEW', 'Trạng thái import doanh thu'),
    cp('02', 'Price Master cập nhật', 'CURRENT', pm ? pm.status : '', '', pm && pm.status === 'CURRENT' ? 'PASS' : 'BLOCK', 'Chạy UPDATE PRICE sau khi lưu doanh thu'),
    cp('03', 'Sản phẩm thiếu giá', 0, missing, missing, missing === 0 ? 'PASS' : 'BLOCK', 'Price Master cột Status'),
    cp('04', 'Kỳ FX / GL 622-627', period, gl ? gl.period : '', '', glReady ? 'PASS' : 'BLOCK', 'GL Input READY'),
    cp('05', 'Tổng RM (PC RM + Stock Out)', r8 ? r8.expected : '', r8 ? r8.result : '', r8 ? r8.diff : '', r8 ? r8.status : 'NOT RUN', 'Đối chiếu dòng 8'),
    cp('06', 'Đã phân bổ GL 622', r12 ? r12.expected : '', r12 ? r12.result : '', r12 ? r12.diff : '', r12 ? r12.status : 'NOT RUN', 'Đối chiếu dòng 12'),
    cp('07', 'Đã phân bổ GL 627', r13 ? r13.expected : '', r13 ? r13.result : '', r13 ? r13.diff : '', r13 ? r13.status : 'NOT RUN', 'Đối chiếu dòng 13'),
    cp('08', 'Điều chỉnh STEP 3B vào giá thành', engPosted, step4Adj ?? '', step4Adj === null ? '' : step4Adj - engPosted, step4Adj !== null && Math.abs(step4Adj - engPosted) <= 1 ? 'PASS' : 'RERUN STEP 4', 'ENGINE posted'),
    cp('09', 'Rework hoàn thành chuyển vào (carry-in)', registerCarry, carryCA, carryCA - registerCarry, Math.abs(carryCA - registerCarry) <= 1 ? 'PASS' : 'CHECK', 'Sổ rework ↔ cột AP'),
    cp('10', 'Cấu thành giá: RM+622+627+3B+Rework', build ?? '', t ? t.totalCost : '', build === null ? '' : t.totalCost - build, build !== null && Math.abs(t.totalCost - build) <= 1 ? 'PASS' : s4 ? 'CHECK' : 'NOT RUN', 'Tính lại độc lập'),
    cp('11', 'Tổng giá thành sản xuất', fl ? fl.step5Row.expected : '', fl ? fl.step5Row.result : '', fl ? fl.step5Row.diff : '', fl ? fl.step5Row.status : 'NOT RUN', 'Đối chiếu dòng 17'),
    cp('12', 'Tất cả cầu nối STEP 4', 'All bridges', fl ? fl.overall : '', '', fl ? fl.overall : 'NOT RUN', '04_RECONCILIATION E18'),
    cp('13', 'Freshness (snapshot vs dữ liệu vào)', 'CURRENT', freshness, '', freshness === 'CURRENT' ? 'CURRENT' : freshness === 'NOT RUN' ? 'NOT RUN' : 'RERUN STEP 4', 'Chạy lại STEP 4 khi dữ liệu trước đó thay đổi'),
  ];
  // audit F-15 / F-21: prices that need a person to confirm them
  const flagged = pm && pm.audit ? pm.audit.filter((a) => /^(REVIEW|BLOCK) - (SO AFTER PERIOD|MANUAL OVERLAP|MANUAL NOT APPROVED)/.test(String(a.review))) : [];
  if (pm && pm.audit) {
    const hard = flagged.filter((a) => String(a.review).startsWith('BLOCK')).length;
    rows.push(cp('14', 'Giá bán cần xử lý (SO sau kỳ / manual overlap / chưa duyệt)', 0, flagged.length, flagged.length, hard ? 'BLOCK' : flagged.length ? 'REVIEW' : 'PASS', flagged.length ? flagged.slice(0, 5).map((a) => a.product).join(', ') + (flagged.length > 5 ? '…' : '') : 'Price Master cột Review'));
  }
  const o = overall(rows, '', '');
  const s = (i) => rows[i].status;
  const next = s(0) !== 'PASS' ? 'Validate & lưu doanh thu' : s(1) !== 'PASS' || s(2) !== 'PASS' ? 'Chạy UPDATE PRICE / xử lý giá thiếu' : s(3) !== 'PASS' && !s4 ? 'Nhập FX / GL rồi chạy STEP 4' : s(3) !== 'PASS' ? 'Hoàn tất FX / GL' : s(12) !== 'CURRENT' || s(7) !== 'PASS' ? 'Chạy STEP 4' : o.status.startsWith('PASS') ? 'Chạy STEP 5 – FIFO COGS' : 'Xem lại cầu nối STEP 4';
  return { rows, okText: o.okText, status: o.status, next };
}
