// Dấu trang (bookmark) cho sách PDF và sách dàn chữ. Đồng bộ qua sync.js (khoá 'bookmarks' trong kv).
// PDF: nhớ số trang. Sách dàn chữ: nhớ CFI (đúng đoạn) + trang quy đổi để so với vị trí đang đọc.
// Xoá = đánh dấu deleted + updatedAt, để máy khác cũng xoá theo khi đồng bộ.
import { db } from './db.js';
import { scheduleSync } from './sync.js';

export async function loadBookmarks() {
  return (await db.get('kv', 'bookmarks')) || {};
}

async function saveAll(map) {
  await db.set('kv', 'bookmarks', map);
  scheduleSync(5000);
}

const newId = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

// rec: { bookId, page, cfi?, fraction?, label?, excerpt? }
export async function addBookmark(rec) {
  const map = await loadBookmarks();
  const now = Date.now();
  const id = newId();
  map[id] = {
    id,
    bookId: rec.bookId,
    page: rec.page || 1,
    cfi: rec.cfi || null,
    fraction: typeof rec.fraction === 'number' ? rec.fraction : null,
    label: String(rec.label || '').trim(),
    excerpt: String(rec.excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 140),
    createdAt: now,
    updatedAt: now,
  };
  await saveAll(map);
  return map[id];
}

export async function deleteBookmarks(ids) {
  const map = await loadBookmarks();
  const now = Date.now();
  for (const id of ids) if (map[id] && !map[id].deleted) map[id] = { id, deleted: true, updatedAt: now };
  await saveAll(map);
}

// Dấu trang của một cuốn, xếp theo vị trí trong sách.
export function bookmarksOf(map, bookId) {
  return Object.values(map || {})
    .filter((b) => !b.deleted && b.bookId === bookId)
    .sort((a, b) => (a.fraction ?? 0) - (b.fraction ?? 0) || a.page - b.page);
}
