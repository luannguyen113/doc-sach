// Bài viết đã đọc (Substack & web): lưu, gắn tag, xoá. Đồng bộ qua sync.js (khoá 'articles' trong kv).
// Xoá = đánh dấu deleted + updatedAt, để máy khác cũng xoá theo khi đồng bộ.
import { db } from './db.js';
import { CONFIG } from './config.js';
import { scheduleSync } from './sync.js';

const TRACKING = /^(utm_|r$|s$|ref$|fbclid$|gclid$|triedRedirect$|publication_id$|post_id$|isFreemail$|token$)/;

export function cleanUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  if (u.hostname.endsWith('substack.com') || u.hostname === 'open.spotify.com') u.search = '';
  // Link chia sẻ trích dẫn của Substack dạng open.substack.com/pub/<tên>/p/<bài> → đổi về <tên>.substack.com/p/<bài>
  // để cùng một bài chỉ có một bản ghi, dù chia sẻ cả bài hay chia sẻ một đoạn.
  const pub = u.hostname === 'open.substack.com' && u.pathname.match(/^\/pub\/([^/]+)\/(p\/[^/]+)/);
  if (pub) { u.hostname = `${pub[1]}.substack.com`; u.pathname = `/${pub[2]}`; }
  if (u.hostname === 'open.spotify.com') u.pathname = u.pathname.replace(/^\/intl-[a-z-]+\//i, '/');
  else for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.hash = '';
  return u.toString().replace(/\/$/, '');
}

// Tìm link đầu tiên trong đoạn chữ được chia sẻ ("Tiêu đề https://...").
export function extractUrl(text) {
  const m = String(text || '').match(/https?:\/\/[^\s<>"']+/);
  return m ? m[0] : null;
}

// Tập podcast trên Spotify (open.spotify.com/episode/…). spotify.link là link rút gọn, phải mở ra mới biết.
export function isPodcastUrl(url) {
  try { const u = new URL(url); return u.hostname === 'open.spotify.com' && /^\/episode\//.test(u.pathname); } catch { return false; }
}

// Mốc thời gian trong link Spotify (?t=95 hoặc ?t=1m35s) → số giây. Không có thì null.
export function linkTime(raw) {
  let t;
  try { t = new URL(String(raw).trim()).searchParams.get('t'); } catch { return null; }
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t) || null;
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return (Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0)) || null;
}

// "12" = phút 12; "12:30" = 12 phút 30 giây; "1:02:03" = giờ:phút:giây → số giây. Trống/sai → null.
export function parseClock(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s) * 60;
  const p = s.split(':');
  if (p.length < 2 || p.length > 3 || p.some((x) => !/^\d+$/.test(x))) return null;
  return p.reduce((acc, x) => acc * 60 + Number(x), 0);
}

export function fmtClock(sec) {
  if (sec == null) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

// Tách nội dung được chia sẻ thành tiêu đề + đoạn trích.
// Substack "Share quote" gửi đoạn đã bôi kèm link; chia sẻ cả bài thì chỉ có tiêu đề + link.
export function splitShared({ title = '', text = '', url = '' } = {}) {
  title = String(title || '').trim();
  let rest = String(text || '');
  if (url) rest = rest.split(url).join(' ');
  rest = rest.replace(/https?:\/\/[^\s<>"']+/g, ' ').replace(/[ \t]+\n/g, '\n').trim();
  const quoted = /^[“"‘'«]/.test(rest);
  const clean = rest.replace(/^[“"‘'«\s]+/, '').replace(/[”"’'»\s]+$/, '').trim();
  if (!clean || clean === title) return { title, quote: '' };
  const looksQuote = quoted || clean.includes('\n') || clean.length >= (title ? 25 : 120);
  if (looksQuote) return { title, quote: clean };
  return { title: title || clean, quote: '' };
}

export function sourceOf(url) {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '');
    return h.endsWith('.substack.com') ? h.replace('.substack.com', '') : h;
  } catch { return ''; }
}

export function titleFromUrl(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    const slug = decodeURIComponent(parts[parts.length - 1] || '');
    const t = slug.replace(/[-_]+/g, ' ').trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : url;
  } catch { return url; }
}

export function normTag(t) {
  return String(t || '').trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
}

export async function loadArticles() {
  return (await db.get('kv', 'articles')) || {};
}

async function saveAll(map) {
  await db.set('kv', 'articles', map);
  scheduleSync(5000);
}

export async function upsertArticle({ url, title, tags, show, minutes, cover, note }) {
  const map = await loadArticles();
  const id = cleanUrl(url);
  if (!id) throw new Error('Link không hợp lệ');
  const prev = map[id];
  const now = Date.now();
  const podcast = isPodcastUrl(id);
  const showName = String(show || '').trim();
  map[id] = {
    id,
    url: id,
    title: (title || '').trim() || prev?.title || titleFromUrl(id),
    source: podcast ? (showName || 'Spotify') : sourceOf(id),
    tags: [...new Set((tags || []).map(normTag).filter(Boolean))],
    readAt: prev && !prev.deleted ? prev.readAt : now,
    updatedAt: now,
  };
  // Đoạn hay (nhiều đoạn mỗi bài) giữ nguyên khi sửa thông tin bài.
  if (prev && !prev.deleted && prev.quotes?.length) map[id].quotes = prev.quotes;
  // Điều tâm đắc (không chấm điểm). Không truyền thì giữ ghi chú cũ.
  const n = String(note ?? (prev && !prev.deleted ? prev.note : '') ?? '').trim();
  if (n) map[id].note = n;
  // Podcast: dùng chung danh sách Bài viết, thêm loại, tên chương trình (= nguồn), số phút, ảnh bìa (link Spotify).
  if (podcast) {
    map[id].kind = 'podcast';
    const m = Math.round(Number(minutes));
    if (m > 0) map[id].minutes = m;
    if (cover || prev?.cover) map[id].cover = cover || prev.cover;
  }
  await saveAll(map);
  return { rec: map[id], existed: Boolean(prev && !prev.deleted) };
}

// ---------------- Đoạn hay của bài viết / tập podcast ----------------
// Lưu trong bản ghi bài: quotes = [{ id, text, note, sec (mốc giây, chỉ podcast), createdAt }].
// Mỗi lần thêm/sửa/xoá đổi updatedAt của bài nên đồng bộ theo bài như cũ.
const newId = () => `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function cleanQuote(q) {
  const out = { id: q.id || newId(), text: String(q.text || '').trim(), createdAt: q.createdAt || Date.now() };
  const n = String(q.note || '').trim();
  if (n) out.note = n;
  const sec = Number(q.sec);
  if (q.sec != null && q.sec !== '' && Number.isFinite(sec) && sec >= 0) out.sec = Math.round(sec);
  return out;
}

// Thêm mới (q không có id) hoặc sửa (có id). Trả bản ghi bài sau khi lưu.
export async function saveQuote(articleId, q) {
  const map = await loadArticles();
  const a = map[articleId];
  if (!a || a.deleted) throw new Error('Bài này không còn trong danh sách');
  const text = String(q.text || '').trim();
  if (!text) throw new Error('Chưa có nội dung đoạn hay');
  const list = [...(a.quotes || [])];
  const i = q.id ? list.findIndex((x) => x.id === q.id) : -1;
  if (i >= 0) list[i] = cleanQuote({ ...list[i], ...q, text });
  else list.push(cleanQuote({ ...q, id: null, createdAt: null, text }));
  map[articleId] = { ...a, quotes: list, updatedAt: Date.now() };
  await saveAll(map);
  return map[articleId];
}

// Xoá một đoạn; trả { quote, index } để Hoàn tác.
export async function deleteQuote(articleId, quoteId) {
  const map = await loadArticles();
  const a = map[articleId];
  if (!a || a.deleted) return null;
  const index = (a.quotes || []).findIndex((x) => x.id === quoteId);
  if (index < 0) return null;
  const quote = a.quotes[index];
  const quotes = a.quotes.filter((x) => x.id !== quoteId);
  map[articleId] = { ...a, updatedAt: Date.now() };
  if (quotes.length) map[articleId].quotes = quotes; else delete map[articleId].quotes;
  await saveAll(map);
  return { quote, index };
}

export async function restoreQuote(articleId, { quote, index }) {
  const map = await loadArticles();
  const a = map[articleId];
  if (!a || a.deleted) return;
  const quotes = [...(a.quotes || [])].filter((x) => x.id !== quote.id);
  quotes.splice(Math.min(index, quotes.length), 0, quote);
  map[articleId] = { ...a, quotes, updatedAt: Date.now() };
  await saveAll(map);
}

// Mọi đoạn hay kèm bài gốc, mới nhất trước (dùng cho tab Highlight).
export function allQuotes(list) {
  const out = [];
  for (const a of list) for (const q of a.quotes || []) out.push({ ...q, article: a });
  return out.sort((x, y) => y.createdAt - x.createdAt);
}

export async function deleteArticle(id) {
  const map = await loadArticles();
  if (!map[id]) return null;
  const before = { ...map[id] };
  map[id] = { id, deleted: true, updatedAt: Date.now() };
  await saveAll(map);
  return before;
}

export async function restoreArticle(rec) {
  const map = await loadArticles();
  map[rec.id] = { ...rec, updatedAt: Date.now() };
  await saveAll(map);
}

export function activeList(map) {
  return Object.values(map).filter((a) => !a.deleted).sort((a, b) => b.readAt - a.readAt);
}

// v1.34.0: phiên ảo cho bài Substack (không lưu, không đồng bộ, sinh lại mỗi lần tính).
// Mỗi bài (không phải podcast) = 1 phiên articleMin phút ở ngày lưu bài; mỗi đoạn hay = 1 phiên quoteMin phút ở ngày lưu đoạn.
export function articleSessions(map) {
  const out = [];
  const mk = (id, a, t, min, sub) => ({
    id, kind: 'article', sub, bookId: `art:${a.id}`, title: a.title || a.url || '', genre: 'Bài viết',
    start: t, end: t + min * 60e3, activeSec: min * 60, pages: 0, device: 'Substack', virtual: true,
  });
  for (const a of Object.values(map || {})) {
    if (!a || a.deleted || a.kind === 'podcast' || !a.readAt) continue;
    out.push(mk(`art:${a.id}`, a, a.readAt, CONFIG.articleMin, 'article'));
    for (const q of a.quotes || []) if (q.createdAt) out.push(mk(`artq:${a.id}:${q.id}`, a, q.createdAt, CONFIG.quoteMin, 'quote'));
  }
  return out;
}
export const withArticles = (sessions, articles) => [...sessions, ...articleSessions(articles)];

export const isPodcast = (a) => a?.kind === 'podcast';

// Tên chương trình đã dùng, để gợi ý khi nhập tay.
export function showNames(list) {
  return [...new Set(list.filter(isPodcast).map((a) => a.source).filter((s) => s && s !== 'Spotify'))];
}

export function tagCounts(list) {
  const m = new Map();
  for (const a of list) for (const t of a.tags || []) m.set(t, (m.get(t) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'));
}

// Chia sẻ ra app chat (v1.35.0): đoạn hay đã chọn + tiêu đề + nguồn + link sạch, gộp hết vào một khối chữ
// (không tách link ra riêng vì vài app chat chỉ giữ link). Không gửi ghi chú và điều tâm đắc.
export function shareText(a, quoteIds = []) {
  const pick = new Set(quoteIds);
  const lines = (a.quotes || []).filter((q) => pick.has(q.id))
    .map((q) => `❝ ${String(q.text || '').trim()}${q.sec != null ? ` (phút ${fmtClock(q.sec)})` : ''}`);
  const pod = isPodcast(a);
  const src = pod ? `🎧 ${a.source || ''}`.trim() : [a.source, /substack\.com/i.test(a.url || '') ? 'Substack' : ''].filter(Boolean).join(' · ');
  const foot = [`— ${a.title || ''}`, src ? `(${src})` : '', cleanUrl(a.url) || a.url].filter(Boolean).join('\n');
  return [...lines, foot].join('\n\n');
}
