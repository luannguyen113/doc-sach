// Kệ thông minh (v1.31.0): kệ tự lọc theo quy tắc, nằm trên các kệ thể loại.
// Phần này thuần (không đụng DOM, không đụng dữ liệu app) để kiểm thử được.
// Một "mục" (unit) là đúng thứ đang hiện trên kệ: một cuốn lẻ, một bộ nhiều tập, một sách giấy hoặc một bộ sách giấy.
// unit = { key, title, genre, kind: 'pdf'|'ebook'|'cbz'|'paper', status: 'unread'|'reading'|'done'|'dropped', lastTs, score, pending, ghost }

export const DAY = 864e5;

// 5 kệ có sẵn (K2). Ngưỡng ngày ghi rõ ở đây để sửa một chỗ.
export const BUILTIN = [
  { id: 'reading', name: 'Đang đọc dở', desc: 'Đã mở trong 14 ngày qua, chưa xong' },
  { id: 'forgotten', name: 'Bỏ quên', desc: 'Đã bắt đầu, hơn 30 ngày chưa mở' },
  { id: 'unread', name: 'Chưa mở', desc: 'Chưa đọc trang nào' },
  { id: 'pending', name: 'Chờ đánh giá', desc: 'Đã xong, đã bấm "Để sau"' },
  { id: 'reread', name: 'Đáng đọc lại', desc: 'Từ 9 điểm, kể cả sách đã dọn khỏi Drive' },
];
export const RECENT_DAYS = 14;
export const FORGOT_DAYS = 30;
export const REREAD_MIN = 9;

export const KINDS = [['', 'Mọi loại'], ['pdf', 'PDF'], ['ebook', 'EPUB/MOBI'], ['cbz', 'CBZ'], ['paper', 'Sách giấy']];
export const STATUSES = [['', 'Mọi trạng thái'], ['unread', 'Chưa đọc'], ['reading', 'Đang đọc'], ['done', 'Đã xong'], ['dropped', 'Bỏ dở']];

// Dữ liệu lưu (pref 'smartShelves', đồng bộ giữa các máy): { list: [{ id, on, name?, rules? }] }
// Kệ có sẵn chỉ lưu id + on; kệ tự tạo có thêm name + rules. Thứ tự trong list = thứ tự hiện.
export function normSmart(v) {
  const list = [];
  const seen = new Set();
  for (const x of Array.isArray(v?.list) ? v.list : []) {
    if (!x || typeof x.id !== 'string' || seen.has(x.id)) continue;
    const isB = BUILTIN.some((b) => b.id === x.id);
    if (!isB && !(x.id.startsWith('c_') && typeof x.name === 'string' && x.name.trim())) continue;
    seen.add(x.id);
    list.push(isB ? { id: x.id, on: x.on !== false } : { id: x.id, on: x.on !== false, name: x.name.trim().slice(0, 40), rules: normRules(x.rules) });
  }
  for (const b of BUILTIN) if (!seen.has(b.id)) list.push({ id: b.id, on: true });
  return { list };
}

export function normRules(r) {
  const out = {};
  if (typeof r?.genre === 'string' && r.genre) out.genre = r.genre;
  if (STATUSES.some(([k]) => k && k === r?.status)) out.status = r.status;
  if (KINDS.some(([k]) => k && k === r?.kind)) out.kind = r.kind;
  const ms = Math.round(Number(r?.minScore));
  if (ms >= 1 && ms <= 10) out.minScore = ms;
  const d = Math.round(Number(r?.idleDays));
  if (d >= 1 && d <= 3650) out.idleDays = d;
  return out;
}

export const shelfName = (s) => (BUILTIN.find((b) => b.id === s.id)?.name || s.name || '');

// Mô tả quy tắc một dòng cho kệ tự tạo (hiện trong bảng quản lý).
export function rulesText(r) {
  const p = [];
  if (r.genre) p.push(r.genre);
  if (r.kind) p.push(KINDS.find(([k]) => k === r.kind)[1]);
  if (r.status) p.push(STATUSES.find(([k]) => k === r.status)[1]);
  if (r.minScore) p.push(`từ ${r.minScore} điểm`);
  if (r.idleDays) p.push(`hơn ${r.idleDays} ngày chưa mở`);
  return p.join(' · ') || 'Mọi sách';
}

export function matchUnit(u, s, now = Date.now()) {
  if (u.ghost) return s.id === 'reread' && (u.score || 0) >= REREAD_MIN;
  switch (s.id) {
    case 'reading': return u.status === 'reading' && u.lastTs >= now - RECENT_DAYS * DAY;
    case 'forgotten': return u.status === 'reading' && u.lastTs > 0 && u.lastTs < now - FORGOT_DAYS * DAY;
    case 'unread': return u.status === 'unread';
    case 'pending': return Boolean(u.pending) && !u.score;
    case 'reread': return (u.score || 0) >= REREAD_MIN;
    default: break;
  }
  const r = s.rules || {};
  if (r.genre && u.genre !== r.genre) return false;
  if (r.kind && u.kind !== r.kind) return false;
  if (r.status && u.status !== r.status) return false;
  if (r.minScore && !((u.score || 0) >= r.minScore)) return false;
  if (r.idleDays && !(u.lastTs > 0 && u.lastTs < now - r.idleDays * DAY)) return false;
  return true;
}

// Thứ tự trong kệ: Đáng đọc lại theo điểm cao trước; Chưa mở theo tên; còn lại mới đọc trước.
function sortUnits(id, arr) {
  const byTitle = (a, b) => a.title.localeCompare(b.title, 'vi');
  if (id === 'reread') return arr.sort((a, b) => (b.score || 0) - (a.score || 0) || (a.ghost - b.ghost) || byTitle(a, b));
  if (id === 'unread') return arr.sort(byTitle);
  return arr.sort((a, b) => b.lastTs - a.lastTs || byTitle(a, b));
}

// Trả về các kệ đang bật và có ít nhất một mục (K1: kệ trống tự ẩn), theo đúng thứ tự đã lưu.
export function buildSmartShelves(cfg, units, now = Date.now()) {
  const out = [];
  for (const s of cfg.list) {
    if (!s.on) continue;
    const items = sortUnits(s.id, units.filter((u) => matchUnit(u, s, now)));
    if (items.length) out.push({ id: s.id, name: shelfName(s), items });
  }
  return out;
}

export const newShelfId = () => `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
