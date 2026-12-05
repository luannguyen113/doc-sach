// Đồng bộ tiến độ, phiên đọc và tuỳ chọn từng bộ qua file ẩn trong Google Drive (appDataFolder).
// Gồm cả bài viết, sách giấy, highlight, đánh giá và dấu trang. Quy tắc gộp: tiến độ & tuỳ chọn lấy bản mới hơn theo updatedAt; phiên đọc gộp theo id.
import { db } from './db.js';
import { readAppState, writeAppState } from './drive.js';
import { getToken } from './auth.js';

let timer = null;
let inFlight = null;
const listeners = new Set();
export const onSynced = (fn) => listeners.add(fn);

export function scheduleSync(ms = 8000) {
  clearTimeout(timer);
  timer = setTimeout(() => { syncNow().catch(() => {}); }, ms);
}

function mergeMap(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (!out[k] || (v?.updatedAt || 0) > (out[k]?.updatedAt || 0)) out[k] = v;
  }
  return out;
}

// Số bản ghi từng loại: chỉ tăng (xoá là gắn cờ deleted), dùng để biết dữ liệu trên máy có bị mất không.
function countsOf(x) {
  return {
    progress: Object.keys(x.progress || {}).length, prefs: Object.keys(x.prefs || {}).length,
    articles: Object.keys(x.articles || {}).length, paper: Object.keys(x.paper || {}).length,
    highlights: Object.keys(x.highlights || {}).length, ratings: Object.keys(x.ratings || {}).length,
    bookmarks: Object.keys(x.bookmarks || {}).length, sessions: (x.sessions || []).length,
  };
}
async function hashOf(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sortKeys(o) {
  return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
}

export async function syncNow() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    if (!navigator.onLine || !(await getToken())) return false;
    const [localProgress, localSessions, localPrefs, localArticles, meta] = await Promise.all([
      db.entries('progress'), db.all('sessions'), db.get('kv', 'prefs'), db.get('kv', 'articles'), db.get('kv', 'syncMeta'),
    ]);
    const localPaper = await db.get('kv', 'paper');
    const localHl = await db.get('kv', 'highlights');
    const localRt = await db.get('kv', 'ratings');
    const localBm = await db.get('kv', 'bookmarks');
    // File trên Drive không đổi kể từ lần đồng bộ trước -> không tải về; dữ liệu trên máy đã chứa toàn bộ nội dung đó.
    // Chốt an toàn: nếu số bản ghi trên máy ít hơn lần trước (dữ liệu máy bị xoá) thì vẫn tải đủ để không ghi đè mất dữ liệu.
    const localCounts = countsOf({
      progress: Object.fromEntries(localProgress), prefs: localPrefs, articles: localArticles, paper: localPaper,
      highlights: localHl, ratings: localRt, bookmarks: localBm, sessions: localSessions,
    });
    const prevCounts = meta?.counts;
    const intact = prevCounts && meta?.hash && Object.keys(prevCounts).every((k) => (localCounts[k] || 0) >= (prevCounts[k] || 0));
    let remote = await readAppState(intact ? meta?.remoteModified : null);
    const r = remote.data || {};
    const progress = mergeMap(Object.fromEntries(localProgress), r.progress);
    const prefs = mergeMap(localPrefs || {}, r.prefs);
    const articles = mergeMap(localArticles || {}, r.articles);
    const paper = mergeMap(localPaper || {}, r.paper);
    const highlights = mergeMap(localHl || {}, r.highlights);
    const ratings = mergeMap(localRt || {}, r.ratings);
    const bookmarks = mergeMap(localBm || {}, r.bookmarks);
    const sessMap = new Map((r.sessions || []).map((s) => [s.id, s]));
    for (const s of localSessions) {
      const o = sessMap.get(s.id);
      if (!o || (s.rev || s.end || 0) > (o.rev || o.end || 0)) sessMap.set(s.id, s);
    }
    const sessions = [...sessMap.values()].sort((a, b) => a.start - b.start);

    // Ghi lại về máy
    for (const [k, v] of Object.entries(progress)) {
      const cur = localProgress.find(([id]) => id === k)?.[1];
      if (!cur || cur.updatedAt < v.updatedAt) await db.set('progress', k, v);
    }
    const localById = new Map(localSessions.map((s) => [s.id, s]));
    for (const s of sessions) {
      const l = localById.get(s.id);
      if (!l || (s.rev || s.end || 0) > (l.rev || l.end || 0)) await db.set('sessions', null, s);
    }
    // Gộp lại lần nữa với bản trên máy, phòng khi anh vừa sửa trong lúc đang đồng bộ.
    Object.assign(prefs, mergeMap(prefs, await db.get('kv', 'prefs')));
    Object.assign(articles, mergeMap(articles, await db.get('kv', 'articles')));
    Object.assign(paper, mergeMap(paper, await db.get('kv', 'paper')));
    Object.assign(highlights, mergeMap(highlights, await db.get('kv', 'highlights')));
    Object.assign(ratings, mergeMap(ratings, await db.get('kv', 'ratings')));
    Object.assign(bookmarks, mergeMap(bookmarks, await db.get('kv', 'bookmarks')));
    await db.set('kv', 'highlights', highlights);
    await db.set('kv', 'ratings', ratings);
    await db.set('kv', 'bookmarks', bookmarks);
    await db.set('kv', 'paper', paper);
    await db.set('kv', 'prefs', prefs);
    await db.set('kv', 'articles', articles);

    // Ghi lên Drive nếu có thay đổi
    const payload = { v: 1, progress: sortKeys(progress), prefs: sortKeys(prefs), articles: sortKeys(articles), paper: sortKeys(paper), highlights: sortKeys(highlights), ratings: sortKeys(ratings), bookmarks: sortKeys(bookmarks), sessions };
    const remoteNorm = {
      v: 1,
      progress: sortKeys(r.progress || {}),
      prefs: sortKeys(r.prefs || {}),
      articles: sortKeys(r.articles || {}),
      paper: sortKeys(r.paper || {}),
      highlights: sortKeys(r.highlights || {}),
      ratings: sortKeys(r.ratings || {}),
      bookmarks: sortKeys(r.bookmarks || {}),
      sessions: [...(r.sessions || [])].sort((a, b) => a.start - b.start),
    };
    let fileId = remote.fileId;
    let modifiedTime = remote.modifiedTime || null;
    const json = JSON.stringify(payload);
    const hash = await hashOf(json);
    const changed = remote.unchanged ? hash !== meta.hash : (!r.v || json !== JSON.stringify(remoteNorm));
    if (changed) {
      const w = await writeAppState(remote.fileId, payload);
      fileId = w.id;
      modifiedTime = w.modifiedTime;
    }
    await db.set('kv', 'syncMeta', { ...(meta || {}), fileId, at: Date.now(), remoteModified: modifiedTime, hash, counts: countsOf(payload) });
    listeners.forEach((fn) => fn());
    return true;
  })();
  try { return await inFlight; } finally { inFlight = null; }
}

export async function lastSyncAt() {
  return (await db.get('kv', 'syncMeta'))?.at || 0;
}

// Tuỳ chọn theo bộ/cuốn (hướng lật, bố cục, chế độ đọc, lệch trang bìa)
export async function getPref(key) {
  const prefs = (await db.get('kv', 'prefs')) || {};
  return prefs[key]?.value;
}
export async function setPref(key, value) {
  const prefs = (await db.get('kv', 'prefs')) || {};
  prefs[key] = { value, updatedAt: Date.now() };
  await db.set('kv', 'prefs', prefs);
  scheduleSync();
}
