// Persistence: IndexedDB on this device (always) + Firestore cloud sync (when signed in).
// Large objects are gzip-compressed and split into ≤700 KB chunks for Firestore.
import { FIREBASE_CONFIG, ALLOWED_EMAILS, CLOUD_COLLECTION } from './config.js';
import * as AQ from './engine/auditqueue.js';
import { decideApprovalWrite } from './engine/approvals.js';

// ---------------- IndexedDB ----------------
/** ?sandbox=1 → separate local database, cloud disabled (training / testing; never mixed with production data). */
export const SANDBOX = typeof location !== 'undefined' && new URLSearchParams(location.search).has('sandbox');
const DB_NAME = SANDBOX ? 'svl-costing-sandbox' : 'svl-costing', DB_VER = 1;
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('kv', mode); const s = t.objectStore('kv');
    let out; Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
export const localGet = (k) => tx('readonly', (s) => reqP(s.get(k)));
export const localSet = (k, v) => tx('readwrite', (s) => { s.put(v, k); });
export const localDel = (k) => tx('readwrite', (s) => { s.delete(k); });
export const localKeys = () => tx('readonly', (s) => reqP(s.getAllKeys()));
/**
 * Wave 1 / DATA-01: atomically replace ONE period's IndexedDB snapshot.
 * Cloud chunks are fetched/decompressed/hash-checked BEFORE calling this method.
 * Old period keys are deleted and new keys + revision markers committed in ONE
 * IndexedDB transaction. Abort/quota/serialization errors preserve the old snapshot.
 * No network operations, await, or rendering are permitted while the transaction is open.
 */
export async function localReplacePeriod(period, blobMap, meta) {
  if (!/^\d{4}-\d{2}$/.test(String(period || '')) || !meta || !Number.isInteger(meta.rev) || meta.rev < 1)
    throw new Error('Snapshot local không có kỳ/revision Cloud hợp lệ.');
  const entries = Object.entries(blobMap || {}).filter(([, v]) => v !== undefined && v !== null);
  const prefix = `p/${period}/`, stamp = new Date().toISOString();
  const d = await db();
  return new Promise((resolve, reject) => {
    let t;
    try {
      t = d.transaction('kv', 'readwrite');
      const store = t.objectStore('kv');
      // Collect keys first. All destructive operations and replacements remain
      // in the same transaction, so any failure rolls back the entire operation.
      const getKeys = store.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      getKeys.onsuccess = () => {
        try {
          for (const k of getKeys.result) store.delete(k);
          for (const [name, value] of entries) {
            if (!name || name.includes('/')) throw new Error('Tên blob không hợp lệ: ' + name);
            store.put(value, prefix + name);
          }
          store.put(meta.rev, prefix + 'cloudRev');
          store.put(meta.updatedAt || '', prefix + 'cloudAt');
          store.put(stamp, prefix + 'savedAt');
          const periods = store.get('periods');
          periods.onsuccess = () => {
            try {
              const listed = new Set(Array.isArray(periods.result) ? periods.result : []);
              listed.add(period);
              store.put([...listed].sort(), 'periods');
            } catch (e) { try { t.abort(); } catch {} }
          };
        } catch (e) { try { t.abort(); } catch {} }
      };
      t.oncomplete = () => resolve({ period, rev: meta.rev, count: entries.length });
      t.onerror = () => reject(t.error || new Error('Không thể lưu trọn vẹn snapshot trên máy.'));
      t.onabort = () => reject(t.error || new Error('Snapshot mới ghi thất bại; bản local cũ được giữ nguyên.'));
    } catch (e) { if (t) try { t.abort(); } catch {} reject(e); }
  });
}

// ---------------- compression ----------------
async function gzip(str) {
  const cs = new Blob([str]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(cs).arrayBuffer());
}
async function gunzip(bytes) {
  const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(ds).text();
}
function toB64(u8) {
  let s = ''; const step = 0x8000;
  for (let i = 0; i < u8.length; i += step) s += String.fromCharCode.apply(null, u8.subarray(i, i + step));
  return btoa(s);
}
function fromB64(b64) {
  const s = atob(b64); const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
async function sha(str) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(h)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------- Firebase (lazy) ----------------
const V = '10.12.2';
let fb = null; // {app, auth, fs, mod}
export const cloud = { enabled: !SANDBOX && !!(FIREBASE_CONFIG && FIREBASE_CONFIG.apiKey), user: null, ready: false, offline: false, error: '', role: '', isOwner: false };

let keepError = ''; // survives the auth callback that a signOut triggers
export async function initCloud(onUser) {
  if (!cloud.enabled) return;
  try {
    const [appM, authM, fsM] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
      import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`),
    ]);
    const app = appM.initializeApp(FIREBASE_CONFIG, 'svl-costing');
    fb = { app, auth: authM.getAuth(app), fs: fsM.getFirestore(app), A: authM, F: fsM };
    cloud.ready = true;
    authM.getRedirectResult(fb.auth).catch((e) => { keepError = 'Đăng nhập lỗi: ' + (e.code || e.message); cloud.error = keepError; });
    authM.onAuthStateChanged(fb.auth, async (u) => {
      cloud.role = ''; cloud.isOwner = false; cloud.error = keepError; keepError = '';
      if (u && !allowed(u.email)) { cloud.error = `Tài khoản ${u.email} không có quyền truy cập.`; await authM.signOut(fb.auth); return; }
      if (u) {
        try { await loadRole(u); } catch (e) {
          if (e && e.code === 'permission-denied') {
            keepError = `Tài khoản ${u.email} chưa được cấp quyền dùng dữ liệu giá thành. Nhờ quản trị viên thêm email này trong Cài đặt → Người dùng & phân quyền.`;
            await authM.signOut(fb.auth); onUser(null); return;
          }
          // network / offline: stay signed in with the last known role, read-only until the role can be confirmed
          const cached = (() => { try { return localStorage.getItem('svl.role.' + String(u.email).toLowerCase()); } catch { return null; } })();
          cloud.role = 'viewer'; cloud.roleOffline = cached || '';
          cloud.error = `Không kiểm tra được quyền (${e && e.code || e}) – đang chỉ xem dữ liệu trên máy. Kết nối lại rồi tải lại trang để chỉnh sửa.`;
        }
      }
      cloud.user = u || null;
      onUser(cloud.user);
      if (cloud.user) flushAudit();
    });
  } catch (e) { cloud.offline = true; cloud.error = 'Không kết nối được Firebase — chưa xác thực phiên nên chưa hiển thị dữ liệu kế toán trên máy này. Kết nối lại rồi tải lại trang.'; console.warn(e); cloud.ready = false; onUser(null); }
}
const allowed = (email) => !ALLOWED_EMAILS.length || ALLOWED_EMAILS.map((x) => x.toLowerCase()).includes(String(email || '').toLowerCase());
/** Popup first (works on desktop, Android and installed iOS apps); falls back to a full-page redirect where popups are not allowed. */
/** STEP 5R maker–checker receipts of one period (svl_costing_periods/{period}/approvals). */
export async function cloudApprovals(period) {
  if (!cloud.user || !fb) return {};
  const q = await fb.F.getDocs(fb.F.collection(fb.fs, CLOUD_COLLECTION, period, 'approvals'));
  const out = {};
  for (const d of q.docs) out[d.id] = d.data();
  return out;
}
/**
 * Write one receipt in a transaction: op = 'request' | 'approve' | 'delete'. The rules check the identity again on the
 * server; decideApprovalWrite checks the same rules here so the user gets a clear message first.
 */
export async function cloudWriteApproval(period, op, payload) {
  if (!cloud.user || !fb) throw new Error('Cần đăng nhập Google để gửi hoặc duyệt đơn giá nhập tay.');
  const ref = fb.F.doc(fb.fs, CLOUD_COLLECTION, period, 'approvals', payload.id);
  await fb.F.runTransaction(fb.fs, async (t) => {
    const cur = await t.get(ref);
    const data = decideApprovalWrite(cur.exists() ? cur.data() : null, {
      ...payload, op, email: cloud.user.email, uid: cloud.user.uid, isAdmin: isAdmin(), now: new Date().toISOString(),
    });
    if (data === null) return;
    if (data === 'delete') t.delete(ref); else t.set(ref, data);
  });
}
export async function signIn() {
  const provider = new fb.A.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { await fb.A.signInWithPopup(fb.auth, provider); } catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/web-storage-unsupported'].includes(e && e.code)) await fb.A.signInWithRedirect(fb.auth, provider);
    else if (e && e.code === 'auth/popup-closed-by-user') return;
    else throw e;
  }
}
export async function signOut() { await fb.A.signOut(fb.auth); }

// ---------------- users & roles ----------------
// Access list lives in Firestore: svl_costing_config/access = {members: {email: 'admin'|'editor'|'viewer'}, updatedAt, updatedBy}.
// Firestore rules give the owner email(s) permanent admin rights and enforce the roles server-side.
export const ROLES = { admin: 'Quản trị', editor: 'Chỉnh sửa', viewer: 'Chỉ xem' };
const ACCESS_PATH = ['svl_costing_config', 'access'];
const adoc = () => fb.F.doc(fb.fs, ...ACCESS_PATH);
const norm = (e) => String(e || '').trim().toLowerCase();

async function loadRole(u) {
  const snap = await fb.F.getDoc(adoc()); // throws permission-denied when the user is not allowed
  const members = snap.exists() ? snap.data().members || {} : {};
  cloud.hiddenPeriods = snap.exists() && Array.isArray(snap.data().hiddenPeriods) ? snap.data().hiddenPeriods : [];
  const r = members[norm(u.email)];
  // A successful read without a membership entry is only possible for an owner listed in the rules.
  cloud.isOwner = !r;
  cloud.role = r || 'admin';
  try { localStorage.setItem('svl.role.' + norm(u.email), cloud.role); } catch { /* private mode */ }
}
/** With Firebase configured, editing requires a signed-in admin/editor (no anonymous local edits of production data). */
export const canEdit = () => (cloud.enabled ? !!cloud.user && (cloud.role === 'admin' || cloud.role === 'editor') : true);
export const isAdmin = () => (cloud.enabled ? !!cloud.user && cloud.role === 'admin' : true);
/** Firebase configured and reachable, but nobody signed in → production data stays hidden. */
export const needsSignIn = () => cloud.enabled && cloud.ready && !cloud.user;

export async function getAccess() {
  const snap = await fb.F.getDoc(adoc());
  return snap.exists() ? snap.data() : { members: {} };
}
export async function saveAccess(members) {
  const clean = {};
  for (const [e, r] of Object.entries(members)) if (norm(e) && ROLES[r]) clean[norm(e)] = r;
  const cur = await getAccess();
  await fb.F.setDoc(adoc(), { members: clean, hiddenPeriods: Array.isArray(cur.hiddenPeriods) ? cur.hiddenPeriods : [], updatedAt: new Date().toISOString(), updatedBy: cloud.user.email });
  return clean;
}
/**
 * Hidden periods (admin): a period that was ever CLOSED cannot be hard-deleted (accounting retention + firestore.rules),
 * but it can be hidden from the period list. Data and revision history stay on the cloud; it can be shown again any time.
 */
export async function saveHiddenPeriods(list) {
  if (!isAdmin()) throw new Error('Chỉ quản trị viên được ẩn / hiện kỳ.');
  const cur = await getAccess();
  const clean = [...new Set((list || []).filter((p) => /^\d{4}-\d{2}$/.test(p)))].sort();
  await fb.F.setDoc(adoc(), { members: cur.members || {}, hiddenPeriods: clean, updatedAt: new Date().toISOString(), updatedBy: cloud.user.email });
  cloud.hiddenPeriods = clean;
  return clean;
}

const pdoc = (period) => fb.F.doc(fb.fs, CLOUD_COLLECTION, period);
const cdoc = (period, id) => fb.F.doc(fb.fs, CLOUD_COLLECTION, period, 'chunks', id);
const rdoc = (period, id) => fb.F.doc(fb.fs, CLOUD_COLLECTION, period, 'revisions', id);
const CHUNK = 700000;
/** Chunk id of blob `name` part k. New saves use content-addressed keys (name@hash) so a save never overwrites
 *  chunks that the committed manifest still points to; legacy manifests (no key) use name__k. */
const chunkId = (name, m, k) => `${m.key || name}__${k}`;
const neighborPeriod = (p, direction) => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(p || ''));
  if (!m) throw new Error('Kỳ không hợp lệ.');
  const year = Number(m[1]), month = Number(m[2]);
  if (month < 1 || month > 12) throw new Error('Tháng không hợp lệ.');
  const date = new Date(Date.UTC(year, month - 1 + direction, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

export class ConflictError extends Error {
  constructor(meta) {
    super(`Kỳ này trên cloud đã được ${meta && meta.updatedBy ? meta.updatedBy : 'người khác'} cập nhật lúc ${meta && meta.updatedAt ? new Date(meta.updatedAt).toLocaleString('vi-VN') : '?'} (bản ${meta ? meta.rev || 0 : 0}). Không ghi đè – hãy tải bản cloud về rồi làm lại thay đổi.`);
    this.name = 'ConflictError'; this.meta = meta;
  }
}

/**
 * Upload changed blobs with optimistic concurrency.
 * baseRev = cloud revision this device last loaded/saved (null = never synced). The commit is a Firestore transaction that
 * only succeeds while the cloud revision is still baseRev; otherwise ConflictError and nothing becomes visible.
 */
/** opts.keepAllExcept: reuse the cloud manifest for every blob except the listed ones (REOPEN may change only 'closed'). */
// v1.17.0 (audit SYN-01): a commit whose reply was lost may still have landed. Before committing, this device notes the
// revision it is about to write; a later save that finds exactly that revision (same number, same manifest, same user)
// on the cloud knows it is its own write, not another session's, and continues on top of it instead of a conflict.
const pendKey = (period) => `svl.pendingCommit.${period}`;
function pendingCommit(period) { try { return JSON.parse(localStorage.getItem(pendKey(period)) || 'null'); } catch { return null; } }
function setPendingCommit(period, v) { try { if (v) localStorage.setItem(pendKey(period), JSON.stringify(v)); else localStorage.removeItem(pendKey(period)); } catch { /* storage unavailable */ } }
/** true when the cloud head is the revision this device committed without receiving the reply. */
export function isOwnLandedCommit(cur, pend, email) {
  return !!(cur && pend && cur.rev === pend.rev && cur.manifestHash === pend.manifestHash
    && String(cur.updatedBy || '').toLowerCase() === String(email || '').toLowerCase() && pend.by === String(email || '').toLowerCase());
}
/** The live watcher saw this revision: if it is this device's own landed commit (lost reply), forget the note and say so. */
export function claimOwnLandedCommit(period, meta) {
  const pend = pendingCommit(period);
  if (!cloud.user || !isOwnLandedCommit(meta, pend, cloud.user.email)) return false;
  setPendingCommit(period, null);
  return true;
}
export async function cloudSave(period, blobs, summary, onProgress, baseRev, opts = {}) {
  if (!cloud.user) throw new Error('Chưa đăng nhập.');
  const F = fb.F;
  const snap = await F.getDoc(pdoc(period));
  const cur = snap.exists() ? snap.data() : null;
  const curRev = cur ? cur.rev || 0 : 0;
  // baseRev: number (cloud revision last loaded/saved here) or, for devices synced before revisions existed, the cloud updatedAt string
  let baseOK = !cur || (typeof baseRev === 'number' && curRev === baseRev) || (typeof baseRev === 'string' && !cur.rev && cur.updatedAt === baseRev);
  let recoveredRev = null;
  if (!baseOK) {
    const pend = pendingCommit(period);
    if (typeof baseRev === 'number' && pend && pend.baseRev === baseRev && isOwnLandedCommit(cur, pend, cloud.user.email)) { baseOK = true; recoveredRev = curRev; }
  }
  setPendingCommit(period, null);
  if (!baseOK) throw new ConflictError(cur);
  const old = cur ? cur.blobs || {} : {};
  const manifest = {}; const written = [];
  const keepOnly = Array.isArray(opts.keepAllExcept) ? new Set(opts.keepAllExcept) : null;
  if (keepOnly) for (const [name, m] of Object.entries(old)) if (!keepOnly.has(name)) manifest[name] = m;
  const names = Object.keys(blobs).filter((n) => !keepOnly || keepOnly.has(n)); let i = 0;
  for (const name of names) {
    i++;
    const json = JSON.stringify(blobs[name]);
    const hash = await sha(json);
    if (old[name] && old[name].hash === hash) { manifest[name] = old[name]; continue; }
    onProgress && onProgress(`Đang lưu ${name} (${i}/${names.length})…`);
    const b64 = toB64(await gzip(json));
    const n = Math.ceil(b64.length / CHUNK) || 1;
    const m = { key: `${name}@${hash}`, hash, n, size: json.length, savedAt: new Date().toISOString() };
    // v1.18.0 (audit PRF-01): the chunks of a blob are checked / written in parallel (the pointer commits only after all)
    await inParallel(Array.from({ length: n }, (_, k) => k), CHUNK_PARALLEL, async (k) => {
      const id = chunkId(name, m, k), ref = cdoc(period, id);
      // Content-addressed chunks are immutable. Reusing an old hash means reusing the existing chunk, never overwriting it.
      const part = b64.slice(k * CHUNK, (k + 1) * CHUNK);
      const ex = await F.getDoc(ref);
      if (ex.exists()) {
        if (ex.data().d !== part) throw new Error(`Chunk ${id} đã tồn tại nhưng nội dung không khớp content hash – dừng commit để bảo vệ revision history.`);
      } else { await F.setDoc(ref, { d: part }); written.push(id); }
    });
    manifest[name] = m;
  }
  const manifestHash = await sha(JSON.stringify(manifest));
  const safeSummary = { ...(summary || {}) };
  if ((cur && cur.summary && (cur.summary.everClosed || cur.summary.closed)) || safeSummary.closed) safeSummary.everClosed = true;
  const meta = { period, rev: curRev + 1, blobs: manifest, manifestHash, summary: safeSummary, updatedAt: new Date().toISOString(), updatedBy: cloud.user.email };
  // v1.14.89 (audit AUD-10): a CLOSE / REOPEN carries its transition (id, from → to, actor, reason, source revision) in the
  // pointer and in the immutable revision document of the same commit
  if (opts.transition) meta.transition = { ...opts.transition, rev: meta.rev, previousRev: curRev, actor: cloud.user.email.toLowerCase() };
  const revisionId = `${String(meta.rev).padStart(6, '0')}-${manifestHash}`;
  // Never announce a no-op manual sync; every announcement is atomically linked to a committed revision.
  const changed = Object.keys({ ...old, ...manifest }).some((name) => (old[name] && old[name].hash) !== (manifest[name] && manifest[name].hash))
    || JSON.stringify(cur && cur.summary || {}) !== JSON.stringify(safeSummary);
  // v1.14.81 (audit AUD-07): a sync that changes nothing (same manifest, same summary) writes no revision: NO_CHANGE.
  if (cur && !changed && !opts.forceRevision && !opts.transition) return { ...cur, noChange: true };
  const announcement = changed && opts.notice ? {
    ...opts.notice, period, rev: meta.rev, actor: cloud.user.email.toLowerCase(),
    actorUid: cloud.user.uid, clientAt: meta.updatedAt, createdAt: F.serverTimestamp(),
  } : null;
  const commitRevision = (includeNotice) => F.runTransaction(fb.fs, async (t) => {
    const s2 = await t.get(pdoc(period));
    const r2 = s2.exists() ? s2.data().rev || 0 : 0;
    if (s2.exists() !== !!cur || r2 !== curRev) throw new ConflictError(s2.data());
    // DATA-04: read dependent periods IN THE SAME Firestore transaction.
    // If another browser closes the next period or changes the previous period
    // between preflight and commit, Firestore retries the transaction and this
    // invariant is re-evaluated before any document is written.
    if (opts.transition && opts.transition.kind === 'REOPEN') {
      const nextPeriod = neighborPeriod(period, 1);
      const nextSnap = await t.get(pdoc(nextPeriod));
      if (nextSnap.exists() && nextSnap.data().summary && nextSnap.data().summary.closed)
        throw new Error(`Không thể REOPEN kỳ ${period}: kỳ sau ${nextPeriod} đã CLOSED trên Cloud.`);
    }
    if (opts.transition && opts.transition.kind === 'CLOSE') {
      const prevPeriod = neighborPeriod(period, -1);
      const prevSnap = await t.get(pdoc(prevPeriod));
      const actual = prevSnap.exists() ? prevSnap.data().rev || 0 : null;
      if (actual !== opts.transition.sourceRev)
        throw new Error(`Không thể CLOSE kỳ ${period}: kỳ trước ${prevPeriod} đã thay đổi revision trong lúc thực hiện. Vui lòng đối chiếu lại nguồn chuyển kỳ.`);
    }
    t.set(pdoc(period), meta);
    t.set(rdoc(period, revisionId), { period, rev: meta.rev, previousRev: curRev, manifestHash, blobs: manifest, summary: meta.summary, by: cloud.user.email.toLowerCase(), role: cloud.role, at: F.serverTimestamp(), clientAt: meta.updatedAt , ...(meta.transition ? { transition: meta.transition } : {})});
    if (includeNotice) t.set(F.doc(fb.fs, 'svl_costing_notifications', `${period}_${meta.rev}`), announcement);
  });
  setPendingCommit(period, { rev: meta.rev, manifestHash, by: cloud.user.email.toLowerCase(), baseRev: curRev, at: meta.updatedAt });
  try {
    try {
      await commitRevision(announcement && cloud.noticesSupported !== false);
    } catch (firstError) {
      // v1.17.0 (audit SYN-01): the reply was lost but the revision may have landed – check before reporting a failure
      if (firstError && firstError.name !== 'ConflictError' && firstError.code !== 'permission-denied') {
        const landed = await F.getDoc(pdoc(period)).catch(() => null);
        if (landed && landed.exists() && isOwnLandedCommit(landed.data(), { rev: meta.rev, manifestHash, by: cloud.user.email.toLowerCase() }, cloud.user.email)) {
          setPendingCommit(period, null);
          return { ...meta, landedAfterLostReply: true, recoveredRev };
        }
        throw firstError;
      }
      // Safe migration: if the new notification Rules have NOT been deployed yet, do not block
      // accounting saves/CLOSE. Retry the immutable revision WITHOUT a notification and surface a
      // warning; no optimistic event is emitted. A genuine period/rules permission error still fails.
      if (!announcement || firstError.code !== 'permission-denied') throw firstError;
      const check = await F.getDoc(pdoc(period)).catch(() => null);
      if (check && check.exists() && check.data().rev === meta.rev && check.data().manifestHash === manifestHash) {
        // The commit landed; do not retry an already-committed revision.
      } else {
        await commitRevision(false);
        cloud.noticesSupported = false;
        meta.noticeDisabled = true;
        console.warn('Notification rules not active; costing revision committed without notice.');
      }
    }
  } catch (e) {
    // v1.14.81 (audit AUD-05): never delete chunks after a failed commit. Another session may have reused the same
    // content-addressed chunk and committed a revision that references it; an orphan chunk is harmless, a missing one is
    // data loss. Clean-up of orphans belongs to a separate archival process, not to this error path.
    throw e;
  }
  // Do not sweep superseded content-addressed chunks: immutable revision manifests may still reference them.
  // Retention can be managed by a separate archival policy after the accounting retention period.
  if (announcement && cloud.noticesSupported === false) meta.noticeDisabled = true;
  setPendingCommit(period, null);
  return recoveredRev !== null ? { ...meta, recoveredRev } : meta;
}
// DATA-02/03: do not sweep chunks. Immutable revision manifests may reference
// chunks absent from the current period pointer. Purge requires a separate,
// audited offline retention/migration process with complete reference analysis.
export async function cloudRevisions(period, limitN = 100) {
  if (!cloud.user) return [];
  const F = fb.F, col = F.collection(fb.fs, CLOUD_COLLECTION, period, 'revisions');
  const q = await F.getDocs(F.query(col, F.orderBy('rev', 'desc'), F.limit(limitN)));
  return q.docs.map((d) => ({ id: d.id, ...d.data(), at: d.data().at && d.data().at.toDate ? d.data().at.toDate().toISOString() : d.data().clientAt }));
}

export async function cloudMeta(period) {
  if (!cloud.user) return null;
  const s = await fb.F.getDoc(pdoc(period));
  return s.exists() ? s.data() : null;
}

/** names (optional, v1.14.86): load only these blobs – a check of another period needs a few blobs, not its ERP datasets. */
// v1.18.0 (audit PRF-01): chunk reads / writes run CHUNK_PARALLEL at a time instead of one after another.
export const CHUNK_PARALLEL = 6;
/** Run fn over items with at most `limit` calls in flight; results keep the input order; the first error rejects. */
export async function inParallel(items, limit, fn) {
  const out = new Array(items.length); let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
export async function cloudLoad(period, onProgress, names = null) {
  const meta = await cloudMeta(period);
  if (!meta) return null;
  const out = {};
  const want = names ? new Set(names) : null;
  const list = Object.entries(meta.blobs || {}).filter(([name]) => !want || want.has(name));
  // every chunk of every wanted blob, read in parallel; each blob is reassembled in chunk order
  const jobs = list.flatMap(([name, m]) => Array.from({ length: m.n }, (_, k) => ({ name, m, k })));
  let done = 0;
  const parts = await inParallel(jobs, CHUNK_PARALLEL, async ({ name, m, k }) => {
    const s = await fb.F.getDoc(cdoc(period, chunkId(name, m, k)));
    if (!s.exists()) throw new Error(`Thiếu dữ liệu ${name} (phần ${k + 1}/${m.n}) trên cloud.`);
    done++; onProgress && onProgress(`Đang tải ${name}… (${done}/${jobs.length})`);
    return s.data().d;
  });
  let at = 0;
  for (const [name, m] of list) {
    const b64 = parts.slice(at, at + m.n).join(''); at += m.n;
    const json = await gunzip(fromB64(b64));
    if (m.hash && (await sha(json)) !== m.hash) throw new Error(`Dữ liệu ${name} trên cloud không khớp mã kiểm tra.`);
    out[name] = JSON.parse(json);
  }
  return { meta, blobs: out };
}

// ---------------- committed realtime notifications ----------------
// One collection-wide ordered listener keeps ALL periods visible without N listeners or composite indexes.
export function watchNotifications(onRows, onError = () => {}) {
  if (!cloud.user || !fb) return () => {};
  const F = fb.F;
  const q = F.query(F.collection(fb.fs, 'svl_costing_notifications'), F.orderBy('createdAt', 'desc'), F.limit(80));
  return F.onSnapshot(q,
    (snapshot) => onRows(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })), snapshot.metadata),
    onError);
}
/**
 * Compatibility feed for sites whose new notification-specific Firestore rules
 * have not been deployed yet. The costing period collection is already readable
 * by every authorized user. This feed contains REVISION metadata only, not actions
 * or accounting blobs; it cannot claim which Step was edited or approved.
 */
export function watchPeriodActivity(onRows, onError = () => {}) {
  if (!cloud.user || !fb) return () => {};
  const F = fb.F;
  const q = F.query(F.collection(fb.fs, CLOUD_COLLECTION), F.orderBy('updatedAt', 'desc'), F.limit(80));
  return F.onSnapshot(q, (snapshot) => {
    const rows = snapshot.docs.map((doc) => {
      const d = doc.data(), period = doc.id, summary = d.summary || {};
      const closed = !!summary.closed;
      return {
        id: period + '_' + (d.rev || 0), period, rev: d.rev || 0,
        actor: String(d.updatedBy || '').toLowerCase(), actorUid: '',
        createdAt: d.updatedAt,
        kind: closed ? 'warning' : 'info',
        category: 'cloud-revision', view: closed ? 'close' : 'cc',
        title: closed ? 'Kỳ giá thành đã đóng trên Cloud' : 'Kỳ giá thành đã được cập nhật',
        detail: 'Revision #' + (d.rev || 0) + ' đã lưu trên Cloud. Chế độ tương thích không có chi tiết thao tác / Step.',
      };
    });
    onRows(rows, snapshot.metadata);
  }, onError);
}

function readRef() {
  if (!cloud.user) throw new Error('Chưa đăng nhập để xem thông báo.');
  return fb.F.doc(fb.fs, 'svl_costing_notification_reads', cloud.user.uid);
}
export function watchNotificationReads(onState, onError = () => {}) {
  if (!cloud.user || !fb) return () => {};
  return fb.F.onSnapshot(readRef(), (s) => onState(s.exists() ? s.data() : { seen: [] }), onError);
}
export async function markNoticeRead(id) {
  const F = fb.F, ref = readRef();
  await F.runTransaction(fb.fs, async (t) => {
    const s = await t.get(ref), data = s.exists() ? s.data() : {};
    const seen = [...new Set([...(data.seen || []), String(id)])].slice(-180);
    t.set(ref, { uid: cloud.user.uid, seen, updatedAt: F.serverTimestamp(), ...(data.readThrough ? { readThrough: data.readThrough } : {}) });
  });
}
export async function markAllNoticesRead() {
  const F = fb.F;
  await F.setDoc(readRef(), { uid: cloud.user.uid, seen: [], readThrough: F.serverTimestamp(), updatedAt: F.serverTimestamp() }, { merge: true });
}
export function watchPeriodMeta(period, onMeta, onError = () => {}) {
  if (!cloud.user || !fb || !/^\d{4}-\d{2}$/.test(period)) return () => {};
  return fb.F.onSnapshot(pdoc(period), (s) => onMeta(s.exists() ? s.data() : null, s.metadata), onError);
}

export async function cloudPeriods() {
  if (!cloud.user) return [];
  const q = await fb.F.getDocs(fb.F.collection(fb.fs, CLOUD_COLLECTION));
  return q.docs.map((d) => ({ period: d.id, updatedAt: d.data().updatedAt, updatedBy: d.data().updatedBy, summary: d.data().summary || {} }));
}

/**
 * Hard-delete a period that was never CLOSED (admin only). v1.14.35 (audit ENH-04), two phases:
 *  1. one transaction removes the period POINTER, only while it is still the revision we inspected and never closed;
 *  2. then every chunk no longer reachable from a pointer is swept.
 * A failure after phase 1 leaves only unreferenced chunks (never a pointer to missing data); calling again finishes the sweep.
 * Revision documents stay as history.
 */
/**
 * DATA-03: permanent deletion of a Cloud period is deliberately disabled.
 * Every committed period has immutable revision history; removing its chunks
 * leaves history that cannot be restored. Use saveHiddenPeriods() to archive/hide.
 * A draft never written to the Cloud may still be deleted locally after the
 * absence of both a Cloud pointer and revision history is confirmed.
 */
export async function cloudDelete(period) {
  if (!isAdmin()) throw new Error('Chỉ quản trị viên được kiểm tra xoá kỳ.');
  const meta = await cloudMeta(period);
  const revs = await cloudRevisions(period, 1);
  if (meta || revs.length) throw new Error('Kỳ đã có dữ liệu/lịch sử Cloud; không cho phép xoá vĩnh viễn. Dùng “Ẩn kỳ” để lưu trữ an toàn (có thể hiện lại).');
  return { localOnly: true };
}

// ---------------- append-only audit trail (svl_costing_audit) ----------------
// v1.14.35 (audit ENH-08): the actor is captured when the event happens (cloud.user at that moment), never at upload.
// Each event has a stable eventId used as its document id, so a repeated upload cannot create a duplicate.
const AUDIT = 'svl_costing_audit';
let auditQueue = [];
let auditQueueLoaded = false;
function deviceId() {
  try {
    let id = localStorage.getItem('svl.deviceId');
    if (!id) { id = AQ.newEventId(); localStorage.setItem('svl.deviceId', id); }
    return id;
  } catch { return ''; }
}
export function cloudAudit(evt) {
  if (!cloud.enabled) return;
  const actor = cloud.user ? { uid: cloud.user.uid, email: cloud.user.email, role: cloud.role } : null;
  auditQueue.push(AQ.makeAuditEvent({ ...evt, actor, deviceId: deviceId() }));
  localSet('auditQueue', auditQueue).catch(() => {});
  flushAudit();
}
let flushing = false;
export async function flushAudit() {
  if (flushing || !cloud.user || !fb) return;
  flushing = true;
  try {
    if (!auditQueueLoaded) { auditQueue = AQ.normalizeQueue((await localGet('auditQueue')) || []); auditQueueLoaded = true; }
    const me = { uid: cloud.user.uid, email: cloud.user.email, role: cloud.role };
    for (;;) {
      // events of another verified actor stay queued until that person signs in again
      const i = auditQueue.findIndex((e) => AQ.mayUpload(e, me.uid));
      if (i < 0) break;
      const e = auditQueue[i];
      const ref = fb.F.doc(fb.fs, AUDIT, e.eventId);
      const ex = await fb.F.getDoc(ref);
      if (!ex.exists()) await fb.F.setDoc(ref, { ...AQ.toAuditDoc(e, me), serverAt: fb.F.serverTimestamp() });
      auditQueue.splice(i, 1);
      await localSet('auditQueue', auditQueue);
    }
  } catch (e) { console.warn('audit flush', e); } finally { flushing = false; }
}
/**
 * Every audit event of a period (audit F-26): read in pages ordered by document id (no composite index needed),
 * then sorted by server time. Stops at `max` events and says so instead of returning an arbitrary subset.
 */
export async function cloudAuditList(period, { pageSize = 500, max = 20000, onProgress } = {}) {
  if (!cloud.user) return { rows: [], truncated: false };
  const F = fb.F; const col = F.collection(fb.fs, AUDIT);
  const out = []; let last = null; let truncated = false;
  for (;;) {
    const parts = [col, F.where('period', '==', period), F.orderBy(F.documentId()), F.limit(pageSize)];
    if (last) parts.splice(3, 0, F.startAfter(last));
    const q = await F.getDocs(F.query(...parts));
    for (const d of q.docs) { const x = d.data(); out.push({ ...x, id: d.id, serverAt: x.serverAt && x.serverAt.toDate ? x.serverAt.toDate().toISOString() : x.at }); }
    onProgress && onProgress(out.length);
    if (q.docs.length < pageSize) break;
    last = q.docs[q.docs.length - 1];
    if (out.length >= max) { truncated = true; break; }
  }
  out.sort((a, b) => String(b.serverAt).localeCompare(String(a.serverAt)));
  return { rows: out, truncated };
}
