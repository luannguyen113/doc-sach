// Trạng thái dùng chung của app (tách từ app.js, v1.28.0).
import { CONFIG } from './config.js';
import { route } from './app.js';

const app = document.getElementById('app');
// Ảnh bìa từ mạng lỗi thì bỏ đi để hiện chữ thay thế (không dùng onerror nội tuyến vì CSP chặn).
document.addEventListener('error', (e) => { if (e.target?.matches?.('img[data-fallback]')) e.target.remove(); }, true);

const S = {
  smart: { list: [] }, // v1.31.0: kệ thông minh (pref smartShelves, đồng bộ)
  shelfOrder: { mode: 'name', order: [] }, // v1.22.0: thứ tự kệ (đồng bộ giữa các máy qua prefs)
  grpOpen: new Set(), // v1.20.0: nhóm đang mở ở màn Cài đặt (chỉ trong phiên)
  books: [],
  scannedAt: 0,
  libError: null,
  progress: {},
  sessions: [],
  local: new Set(),
  covers: new Map(),
  settings: { rootFolder: CONFIG.defaultRootFolder, allowCellular: false, cellularSeries: [] },
  ask: [],
  dismissUntilWifi: false,
  approved: new Set(),
  needAuth: false,
  scanning: false,
  expanded: new Set(),
  route: '',
  reader: null,
  readingId: null,
  articles: {},
  artTag: '',
  artQuery: '',
  artKind: '', // '' = tất cả · 'post' = bài viết · 'podcast'
  statsPeriod: 'month',
  paper: {},
  highlights: {},
  ratings: {},
  bookmarks: {},
  pendingRate: null, // sách vừa đọc xong, chờ hỏi đánh giá khi rời trình đọc: { target, askLast }
  hlTag: '',
  hlQuery: '',
  jump: null, // mở sách tới đúng chỗ của một highlight: { id, page, flashId, cfi }
};

export { app, S };
