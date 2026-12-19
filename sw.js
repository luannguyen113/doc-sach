// Service worker: lưu vỏ app để mở được khi offline. Sách lưu riêng trong bộ nhớ của app (OPFS), không qua đây.
const VERSION = 'v1.35.1';
const SHELL = `shell-${VERSION}`;
const VENDOR = 'vendor-pdfjs-6.5.438-foliate-78914ae-p2'; // -p2: paginator.js có bản vá [doc-sach] (v1.27.0: column-count)

const SHELL_FILES = [
  './', './index.html', './manifest.webmanifest', './css/app.css', './css/fonts.css',
  './js/app.js', './js/boot-guard.js', './js/config.js', './js/db.js', './js/auth.js', './js/drive.js',
  './js/storage.js', './js/sync.js', './js/reader.js', './js/ui.js', './js/articles.js', './js/stats.js', './js/paper.js', './js/highlights.js', './js/podcast.js', './js/ratings.js', './js/ebook.js', './js/theme.js', './js/bookmarks.js', './js/tts.js', './js/cloudtts.js', './js/wallpaper.js', './js/fonts.js', './js/resume.js', './js/cbz.js', './js/spread.js', './js/crop.js', './js/readlog.js', './js/smart.js', './js/dna.js', './js/recap.js', './js/app-recap.js',
  './js/app-state.js', './js/app-model.js', './js/app-library.js', './js/app-paper.js', './js/app-ratings.js', './js/app-notes.js', './js/app-settings.js', './js/app-open.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];
const FOLIATE = ['view.js', 'epubcfi.js', 'progress.js', 'overlayer.js', 'text-walker.js', 'paginator.js', 'fixed-layout.js',
  'epub.js', 'mobi.js', 'fb2.js', 'comic-book.js', 'vendor/zip.js', 'vendor/fflate.js'].map((f) => `./vendor/foliate/${f}`);
// Font đóng gói (v1.19.0): lưu sẵn để đổi font khi offline vẫn hiện đúng.
const FONT_FILES = ['literata', 'be-vietnam-pro', 'bitter'].flatMap((f) => ['latin', 'vietnamese'].flatMap((s) =>
  ['400-normal', '700-normal', '400-italic'].map((w) => `./fonts/${f}-${s}-${w}.woff2`)));
const VENDOR_FILES = ['./vendor/pdfjs/pdf.min.mjs', './vendor/pdfjs/pdf.worker.min.mjs', ...FOLIATE];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    await (await caches.open(SHELL)).addAll([...SHELL_FILES, ...FONT_FILES].map((u) => new Request(u, { cache: 'reload' })));
    await (await caches.open(VENDOR)).addAll(VENDOR_FILES.map((u) => new Request(u, { cache: 'reload' })));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL && k !== VENDOR) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Google API & đăng nhập đi thẳng ra mạng

  if (url.pathname.includes('/vendor/')) {
    // Thư viện pdf.js, foliate-js: lấy từ bộ nhớ đệm trước, chưa có thì tải rồi lưu lại.
    e.respondWith((async () => {
      const cache = await caches.open(VENDOR);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
    return;
  }

  // Vỏ app: trả bản đã lưu ngay (mở nhanh), đồng thời lấy bản mới ở nền cho lần mở sau.
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
    const fresh = fetch(req).then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    });
    if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
    return fresh;
  })());
});
