// Nhật ký đọc cho Claude Duet (v1.30.0): app tự ghi file Markdown "Nhật ký đọc/nhat-ky-doc.md" trên Google Drive
// (file thấy được, không nằm trong thư mục ẩn) để Claude Duet đọc mỗi sáng và gợi ý bài Substack sát gu hơn.
// Gồm: hồ sơ gu đọc 30 ngày, bài đọc 14 ngày kèm đoạn hay, và toàn bộ link đã đọc (để không gợi ý lại).
// Ghi bằng quyền drive.file (chỉ chạm file do app tạo). Mọi máy cùng ghi vào một file (tìm theo appProperties).
import { db } from './db.js';
import { authFetch } from './drive.js';
import { activeList, isPodcast, fmtClock } from './articles.js';
import { getPref, setPref } from './sync.js';
import { CONFIG } from './config.js';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const LOG_NAME = 'nhat-ky-doc.md';
export const FOLDER_NAME = 'Nhật ký đọc';
const PROFILE_DAYS = 30;
const DETAIL_DAYS = 14;
const TOP_N = 8;
const QUOTE_MAX = 1200;
const DAY = 86400000;

export class ScopeError extends Error {
  constructor() { super('Cần cấp thêm quyền ghi file nhật ký lên Drive'); this.name = 'ScopeError'; }
}

// ---------------- Dựng nội dung (hàm thuần, kiểm thử được) ----------------
const TZ = 'Asia/Ho_Chi_Minh';
const fmtDate = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
const fmtStamp = (t) => `${fmtDate(t)} ${new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(t)}`;
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const kindLabel = (a) => (isPodcast(a) ? 'Podcast' : /substack\.com/.test(a.url) ? 'Substack' : 'Web');
const lastActivity = (a) => Math.max(a.readAt || 0, ...(a.quotes || []).map((q) => q.createdAt || 0));

function topList(map, n = TOP_N) {
  return [...map.entries()].sort((x, y) => y[1].score - x[1].score || y[1].n - x[1].n || x[0].localeCompare(y[0], 'vi')).slice(0, n);
}
function bump(map, key, n, q) {
  const o = map.get(key) || { n: 0, q: 0, score: 0 };
  o.n += n; o.q += q; o.score = o.n + o.q; // một bài = 1 điểm, mỗi đoạn hay = thêm 1 điểm
  map.set(key, o);
}

// articles: map lấy từ kv 'articles' (gồm cả bản ghi đã xoá). Trả chuỗi Markdown.
export function buildLog(articles, now = Date.now()) {
  const list = activeList(articles || {});
  const p0 = now - PROFILE_DAYS * DAY;
  const d0 = now - DETAIL_DAYS * DAY;
  const out = [];
  out.push('# Nhật ký đọc – app Đọc sách');
  out.push('');
  out.push(`Cập nhật: ${fmtStamp(now)} (giờ Việt Nam) · bản app ${CONFIG.version}`);
  out.push('');
  out.push('> File do app Đọc sách tự ghi, sửa tay sẽ bị ghi đè. Dùng cho Claude Duet gợi ý bài Substack mỗi sáng.');
  out.push('> Cách đọc tín hiệu: bài có càng nhiều **đoạn hay** thì càng hợp gu; **Điều tâm đắc** là nhận xét của chủ app; không gợi ý lại link ở mục 3.');
  out.push('');

  // ---- 1. Hồ sơ gu đọc ----
  const inP = list.filter((a) => (a.readAt || 0) >= p0);
  const quotesP = list.flatMap((a) => (a.quotes || []).filter((q) => (q.createdAt || 0) >= p0).map((q) => ({ q, a })));
  const tags = new Map(); const srcs = new Map();
  for (const a of list) {
    const n = (a.readAt || 0) >= p0 ? 1 : 0;
    const q = (a.quotes || []).filter((x) => (x.createdAt || 0) >= p0).length;
    if (!n && !q) continue;
    for (const t of a.tags || []) bump(tags, t, n, q);
    bump(srcs, `${a.source || '?'}${isPodcast(a) ? ' (podcast)' : ''}`, n, q);
  }
  const byKind = (k) => inP.filter((a) => kindLabel(a) === k).length;
  out.push(`## 1. Hồ sơ gu đọc (${PROFILE_DAYS} ngày gần nhất)`);
  out.push('');
  if (!inP.length && !quotesP.length) {
    out.push(`- Chưa có bài nào trong ${PROFILE_DAYS} ngày qua.`);
  } else {
    out.push(`- Đã đọc/nghe: ${inP.length} (Substack ${byKind('Substack')}, web ${byKind('Web')}, podcast ${byKind('Podcast')}) · đoạn hay đã lưu: ${quotesP.length}`);
    const fmt = (arr) => arr.map(([k, o]) => `${k} (${o.n} bài${o.q ? `, ${o.q} đoạn hay` : ''})`).join(' · ');
    if (tags.size) out.push(`- Tag nổi bật: ${fmt(topList(tags))}`);
    out.push(`- Nguồn nổi bật: ${fmt(topList(srcs))}`);
    const best = list.filter((a) => (a.quotes || []).some((q) => (q.createdAt || 0) >= p0))
      .sort((x, y) => (y.quotes.length - x.quotes.length) || (lastActivity(y) - lastActivity(x))).slice(0, 5);
    if (best.length) out.push(`- Bài có nhiều đoạn hay nhất: ${best.map((a) => `“${oneLine(a.title)}” (${a.quotes.length})`).join(' · ')}`);
  }
  out.push('');

  // ---- 2. Bài đọc gần đây kèm đoạn hay ----
  const recent = list.filter((a) => lastActivity(a) >= d0).sort((x, y) => lastActivity(y) - lastActivity(x));
  out.push(`## 2. Bài đọc ${DETAIL_DAYS} ngày gần nhất (mới nhất trước)`);
  out.push('');
  if (!recent.length) { out.push(`- Chưa có bài nào trong ${DETAIL_DAYS} ngày qua.`); out.push(''); }
  for (const a of recent) {
    out.push(`### ${fmtDate(a.readAt || lastActivity(a))} · ${oneLine(a.title)}`);
    out.push(`- Link: ${a.url}`);
    out.push(`- Loại: ${kindLabel(a)} · Nguồn: ${a.source || '?'}${a.tags?.length ? ` · Tag: ${a.tags.join(', ')}` : ''}${a.minutes ? ` · ${a.minutes} phút` : ''}`);
    if (a.note) out.push(`- Điều tâm đắc: ${oneLine(a.note)}`);
    const qs = a.quotes || [];
    out.push(`- Đoạn hay: ${qs.length}`);
    for (const q of qs) {
      const t = oneLine(q.text);
      out.push(`  > ${t.length > QUOTE_MAX ? `${t.slice(0, QUOTE_MAX)}…` : t}${q.sec != null ? ` [${fmtClock(q.sec)}]` : ''}`);
      if (q.note) out.push(`  > — ghi chú: ${oneLine(q.note)}`);
    }
    out.push('');
  }

  // ---- 3. Toàn bộ link đã đọc ----
  out.push(`## 3. Toàn bộ link đã đọc (${list.length}) – không gợi ý lại`);
  out.push('');
  for (const a of list) out.push(`- ${fmtDate(a.readAt || 0)} · ${a.url}${(a.quotes || []).length ? ` · ${a.quotes.length} đoạn hay` : ''}`);
  out.push('');
  return out.join('\n');
}

// Dòng "Cập nhật:" đổi mỗi lần dựng nên không tính khi so nội dung.
export function bodyOf(md) {
  return String(md).replace(/^Cập nhật:.*$/m, '');
}
async function hashOf(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------- Ghi lên Drive ----------------
async function call(url, opts) {
  try { return await authFetch(url, opts); } catch (err) {
    if (err.status === 403) throw new ScopeError();
    throw err;
  }
}

async function findByTag(value) {
  const u = new URL(`${API}/files`);
  u.searchParams.set('q', `appProperties has { key='docsach' and value='${value}' } and trashed=false`);
  u.searchParams.set('fields', 'files(id,modifiedTime,webViewLink)');
  u.searchParams.set('orderBy', 'modifiedTime desc');
  u.searchParams.set('spaces', 'drive');
  const j = await (await call(u)).json();
  return (j.files || [])[0] || null;
}

async function createMeta(meta, content) {
  const boundary = 'docsach' + Math.random().toString(36).slice(2);
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`;
  const res = await call(`${UPLOAD}/files?uploadType=multipart&fields=id,webViewLink`, {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  });
  return res.json();
}

async function ensureFolder() {
  const f = await findByTag('readlog-folder');
  if (f) return f.id;
  const res = await call(`${API}/files?fields=id`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', appProperties: { docsach: 'readlog-folder' } }),
  });
  return (await res.json()).id;
}

// Ghi nội dung; trả { id, link }.
async function writeLog(md, knownId) {
  let file = knownId ? { id: knownId } : await findByTag('readlog');
  if (file) {
    try {
      const res = await call(`${UPLOAD}/files/${file.id}?uploadType=media&fields=id,webViewLink`, {
        method: 'PATCH', headers: { 'Content-Type': 'text/markdown; charset=UTF-8' }, body: md,
      });
      const j = await res.json();
      return { id: j.id || file.id, link: j.webViewLink || file.webViewLink || null };
    } catch (err) {
      // File cũ đã bị xoá khỏi Drive (404): tìm lại / tạo mới.
      if (!knownId || err instanceof ScopeError || err.status !== 404) throw err;
      return writeLog(md, null);
    }
  }
  const folder = await ensureFolder();
  const j = await createMeta({ name: LOG_NAME, parents: [folder], mimeType: 'text/markdown', appProperties: { docsach: 'readlog' } }, md);
  return { id: j.id, link: j.webViewLink || null };
}

// ---------------- Điều phối ----------------
export async function readlogMeta() { return (await db.get('kv', 'readlogMeta')) || {}; }
// Tự ghi: mặc định bật, đồng bộ giữa các máy.
export async function autoOn() { return (await getPref('readlogAuto')) !== false; }
export async function setAuto(v) { await setPref('readlogAuto', Boolean(v)); }

export async function currentLog() {
  return buildLog((await db.get('kv', 'articles')) || {});
}

let running = null;
// force: ghi kể cả khi nội dung không đổi. Trả { written, link } hoặc ném lỗi (ScopeError khi thiếu quyền).
export async function exportLog({ force = false } = {}) {
  if (running) return running;
  running = (async () => {
    const md = await currentLog();
    const hash = await hashOf(bodyOf(md));
    const meta = await readlogMeta();
    if (!force && meta.hash === hash && meta.fileId) return { written: false, link: meta.link || null };
    try {
      const w = await writeLog(md, meta.fileId);
      await db.set('kv', 'readlogMeta', { fileId: w.id, link: w.link || meta.link || null, hash, at: Date.now(), error: null });
      return { written: true, link: w.link };
    } catch (err) {
      await db.set('kv', 'readlogMeta', { ...meta, error: err instanceof ScopeError ? 'scope' : 'other', errorAt: Date.now() });
      throw err;
    }
  })();
  try { return await running; } finally { running = null; }
}

// Gọi sau mỗi lần đồng bộ: im lặng, chỉ ghi khi bật tự ghi và nội dung đổi.
let timer = null;
export function scheduleExport(ms = 3000) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try { if (navigator.onLine && (await autoOn())) await exportLog(); } catch { /* lỗi đã ghi vào readlogMeta, hiện ở Cài đặt */ }
  }, ms);
}
