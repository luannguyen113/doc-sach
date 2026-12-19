// IndexedDB tối giản: kv (cài đặt, bộ nhớ đệm thư viện, token), progress, sessions, covers, files (dự phòng khi không có OPFS).
const DB_NAME = 'docsach';
const VERSION = 1;
const STORES = ['kv', 'progress', 'covers', 'files'];
let dbPromise;

// v1.35.1: Safari/iPadOS có lúc treo lệnh mở IndexedDB (không báo xong, không báo lỗi), hay gặp khi app màn hình chính
// vừa quay về từ trang đăng nhập Google → màn trắng. Cách xử lý: "đánh thức" IndexedDB bằng indexedDB.databases() trước,
// mỗi lần mở chỉ chờ tối đa 4 giây rồi thử lại (tối đa 3 lần); vẫn không được thì báo lỗi để app hiện nút Tải lại.
const OPEN_WAIT_MS = 4000;

function openOnce() {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('idb-timeout')); } }, OPEN_WAIT_MS);
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
      if (!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      if (done) { try { req.result.close(); } catch { /* bỏ qua */ } return; }
      done = true; clearTimeout(timer);
      const d = req.result;
      // Kết nối bị trình duyệt đóng ngang (iOS khi app vào nền lâu): lần dùng sau mở lại.
      d.onclose = () => { dbPromise = null; };
      d.onversionchange = () => { try { d.close(); } catch { /* bỏ qua */ } dbPromise = null; };
      resolve(d);
    };
    req.onerror = () => { if (!done) { done = true; clearTimeout(timer); reject(req.error); } };
  });
}

async function wake() {
  if (!indexedDB.databases) return;
  try { await Promise.race([indexedDB.databases(), new Promise((r) => setTimeout(r, 500))]); } catch { /* bỏ qua */ }
}

function open() {
  if (!dbPromise) {
    dbPromise = (async () => {
      let err;
      for (let i = 0; i < 3; i += 1) {
        await wake();
        try { return await openOnce(); } catch (e) { err = e; }
      }
      throw err;
    })();
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

async function run(store, mode, fn) {
  let d = await open();
  let t0;
  try { t0 = d.transaction(store, mode); } catch {
    // Kết nối cũ đã bị đóng: mở lại một lần.
    dbPromise = null;
    d = await open();
    t0 = d.transaction(store, mode);
  }
  return new Promise((resolve, reject) => {
    const t = t0;
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const db = {
  get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
  set: (store, key, value) => run(store, 'readwrite', (s) => (store === 'sessions' ? s.put(value) : s.put(value, key))),
  del: (store, key) => run(store, 'readwrite', (s) => s.delete(key)),
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
  keys: (store) => run(store, 'readonly', (s) => s.getAllKeys()),
  clear: (store) => run(store, 'readwrite', (s) => s.clear()),
  async entries(store) {
    const [keys, values] = await Promise.all([this.keys(store), this.all(store)]);
    return keys.map((k, i) => [k, values[i]]);
  },
};
