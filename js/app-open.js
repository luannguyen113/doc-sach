// Mở sách (PDF/CBZ/EPUB), lưu vị trí, Về chỗ đang đọc (tách từ app.js, v1.28.0).
import { CONFIG } from './config.js';
import { db } from './db.js';
import * as auth from './auth.js';
import { readRange, fetchMedia, AuthError } from './drive.js';
import { netType, localFile, enqueue, saveLocal } from './storage.js';
import { syncNow, scheduleSync, getPref, setPref } from './sync.js';
import { ReturnPoint, retLabel, mountPill, unmountPill } from './resume.js';
import { fmtMB, toast } from './ui.js';
import { highlightsOf } from './highlights.js';
import { shrinkImage } from './paper.js';
import { dlState } from './app-library.js';
import { bookById, isMangaGenre, info, displayTitle, nextVolume, fmtOf, isReflow, runPolicy } from './app-model.js';
import { onReaderSelection, openHighlightEditor } from './app-notes.js';
import { queuePdfFinished, showPendingRate } from './app-ratings.js';
import { bookmarkHooks, listenHooks } from './app-settings.js';
import { app, S } from './app-state.js';
import { openRecap, maybeSuggestRecap } from './app-recap.js';
import { notifyUpdate, signIn, T, sessActivity, sessPage, sessFlush, releaseWake } from './app.js';

// ---------------- Mở sách ----------------
async function openBook(id) {
  if (S.reader && S.readingId === id) return;
  if (S.reader) closeReader();
  const b = bookById(id);
  if (!b) { location.hash = '#/'; toast('Không tìm thấy sách'); return; }
  S.readingId = id;
  if (isReflow(b)) { openEbook(b); return; }
  const x = info(b);
  const kind = (await getPref(`kind:${x.key}`)) || (isMangaGenre(b.genre) ? 'manga' : 'text');
  const dir = (await getPref(`dir:${x.key}`)) || (kind === 'manga' ? 'rtl' : 'ltr');
  const coverAlone = (await getPref(`coverAlone:${x.key}`)) ?? true;
  const crop = (await getPref(`crop:${x.key}`)) ?? true; // v1.28.0: cắt lề trắng, mặc định bật, nhớ theo cuốn/bộ
  const p = S.progress[id];
  const jump = S.jump && S.jump.id === id ? S.jump : null;
  S.jump = null;
  app.innerHTML = '<div class="reader-host"></div>';
  const host = app.querySelector('.reader-host');
  // v1.28.0: bộ đọc PDF (~470 KB) chỉ nạp khi mở sách PDF/CBZ lần đầu, để mở app nhanh hơn.
  const { Reader } = await import('./reader.js');
  if (S.readingId !== id || !host.isConnected) return;
  const reader = new Reader(host, {
    title: displayTitle(b),
    subtitle: b.genre,
    kind, dir, coverAlone, crop, cropKey: id, // số trang (1/2) theo chế độ riêng của máy, xem spread.js
    startPage: jump ? jump.page : (p && !p.finished ? p.page : 1),
    flashId: jump?.flashId || null,
    onPosition: (pos) => savePosition(b, pos),
    onJump: () => startReturn(b, S.progress[id]),
    onActivity: sessActivity,
    onPrefChange: (k, v) => setPref(`${k}:${x.key}`, v),
    highlightsFor: (page) => highlightsOf(S.highlights, id, page),
    onSelection: (action, sel) => onReaderSelection(b, action, sel),
    onHighlightTap: (hid) => openHighlightEditor(S.highlights[hid]),
    onEnd: () => onReachEnd(b),
    onRecap: () => openRecap(b),
    ...bookmarkHooks(id),
    ...(await listenHooks()),
  });
  S.reader = reader;
  sessActivity();
  if (jump) startReturn(b, p);

  const file = await localFile(id);
  let src;
  if (file) {
    src = { length: file.size, read: (s, e) => file.slice(s, e).arrayBuffer(), chunk: CONFIG.localChunk, format: fmtOf(b) };
  } else if (netType() === 'offline') {
    reader.showMsg('Sách này chưa tải về máy và đang offline.', 'Về thư viện', () => { location.hash = '#/'; });
    return;
  } else if (!(await auth.getToken())) {
    reader.showMsg('Cần kết nối lại Google Drive để mở sách chưa tải.', 'Kết nối lại', async () => { await signIn(); closeReader(); openBook(id); });
    return;
  } else {
    // Khi bản offline tải xong thì chuyển sang đọc từ máy, không gọi mạng nữa.
    let localF = null;
    src = {
      length: b.size,
      chunk: CONFIG.remoteChunk,
      format: fmtOf(b),
      read: async (s, e) => {
        if (!localF && S.local.has(id)) localF = await localFile(id);
        return localF ? localF.slice(s, e).arrayBuffer() : readRange(b.id, s, e);
      },
    };
    // Wi-Fi: đọc ngay và tải trọn file ngầm. 4G: chỉ lấy các trang đang đọc.
    const nt = netType();
    const series = x.series;
    const cellOk = S.settings.allowCellular || (series && S.settings.cellularSeries.includes(series)) || S.approved.has(id);
    if (nt === 'wifi' || cellOk) enqueue(b, { cellularOk: nt !== 'wifi' && cellOk });
  }
  updateReaderStatus();
  try {
    await reader.open(src);
    if (reader.pdf && !S.covers.has(id)) makeCover(reader.pdf, id);
    maybeSuggestRecap(b, p, kind);
  } catch (e) {
    if (S.reader !== reader) return;
    if (e instanceof AuthError) reader.showMsg('Phiên Google đã hết hạn.', 'Kết nối lại', async () => { await signIn(); closeReader(); openBook(id); });
    else if (e?.name === 'PasswordException') reader.showMsg('File PDF này có mật khẩu, app chưa hỗ trợ.', 'Về thư viện', () => { location.hash = '#/'; });
    else if (e?.name === 'CbzError') reader.showMsg(`${e.message}.`, 'Về thư viện', () => { location.hash = '#/'; });
    else reader.showMsg('Không mở được sách. Kiểm tra mạng rồi thử lại.', 'Thử lại', () => { closeReader(); openBook(id); });
  }
}

// Mở sách dàn chữ (EPUB, MOBI, PRC, AZW3). File nhỏ nên luôn tải trọn rồi mới mở; tải xong thì giữ luôn bản offline
// (số byte đã tải như nhau nên không tốn thêm dữ liệu 4G).
async function openEbook(b) {
  const id = b.id;
  const p = S.progress[id];
  const jump = S.jump && S.jump.id === id && S.jump.cfi ? S.jump : null;
  S.jump = null;
  app.innerHTML = '<div class="reader-host"></div>';
  const host = app.querySelector('.reader-host');
  let mod;
  try { mod = await import('./ebook.js'); } catch {
    host.innerHTML = '<div class="card empty"><p>Không tải được trình đọc EPUB. Kiểm tra mạng rồi mở lại.</p><a class="btn" href="#/">Về thư viện</a></div>';
    return;
  }
  if (S.readingId !== id) return;
  const style = (await getPref('reflow')) || null;
  const reader = new mod.EbookReader(host, {
    title: displayTitle(b),
    subtitle: b.genre,
    style,
    startCfi: jump ? jump.cfi : (p && !p.finished ? p.cfi || null : null),
    startFraction: p && !p.finished && !p.cfi && p.total ? (p.page - 1) / p.total : 0,
    onPosition: (pos) => savePosition(b, pos),
    onJump: () => startReturn(b, S.progress[id]),
    onActivity: sessActivity,
    onStyleChange: (st) => setPref('reflow', st),
    onEnd: () => onReachEnd(b),
    onRecap: () => openRecap(b),
    highlights: () => highlightsOf(S.highlights, id),
    onSelection: (action, sel) => onReaderSelection(b, action, sel),
    onHighlightTap: (hid) => openHighlightEditor(S.highlights[hid]),
    ...bookmarkHooks(id),
    ...(await listenHooks()),
  });
  S.reader = reader;
  sessActivity();
  if (jump) startReturn(b, p);
  const retry = () => { closeReader(); openBook(id); };
  let file = await localFile(id);
  if (!file) {
    if (netType() === 'offline') { reader.showMsg('Sách này chưa tải về máy và đang offline.', 'Về thư viện', () => { location.hash = '#/'; }); return; }
    if (!(await auth.getToken())) { reader.showMsg('Cần kết nối lại Google Drive để mở sách chưa tải.', 'Kết nối lại', async () => { await signIn(); retry(); }); return; }
    reader.showMsg(`Đang tải sách (${fmtMB(b.size)})…`);
    try {
      file = await (await fetchMedia(id, 0)).blob();
    } catch (e) {
      if (S.reader !== reader) return;
      if (e instanceof AuthError) reader.showMsg('Phiên Google đã hết hạn.', 'Kết nối lại', async () => { await signIn(); retry(); });
      else reader.showMsg('Không tải được sách. Kiểm tra mạng rồi thử lại.', 'Thử lại', retry);
      return;
    }
    if (S.reader !== reader) return;
    saveLocal(id, file).then((ok) => { if (ok) { S.local.add(id); updateReaderStatus(); } });
  }
  updateReaderStatus();
  try {
    await reader.open(new File([file], b.name, { type: file.type || '' }));
    if (S.reader === reader && !S.covers.has(id)) makeEbookCover(reader, id);
    if (S.reader === reader) maybeSuggestRecap(b, p, 'text');
  } catch (e) {
    if (S.reader !== reader) return;
    reader.showMsg('Không mở được sách này. File có thể bị khoá bản quyền (DRM, thường gặp với sách mua trên Kindle) hoặc bị hỏng.', 'Về thư viện', () => { location.hash = '#/'; });
  }
}

// Dọn ảnh bìa của sách không còn trong thư viện Drive (giữ bìa sách giấy). Chỉ chạy sau khi quét Drive thành công.
async function cleanCovers() {
  if (!S.books.length) return;
  const keep = new Set([...S.books.map((b) => b.id), ...Object.keys(S.paper || {})]);
  for (const id of await db.keys('covers')) {
    if (keep.has(id)) continue;
    await db.del('covers', id);
    const url = S.covers.get(id);
    if (url) { URL.revokeObjectURL(url); S.covers.delete(id); }
  }
}

async function makeEbookCover(reader, id) {
  try {
    const blob = await reader.getCover();
    if (!blob) return;
    const small = await shrinkImage(blob, 240, 0.8);
    await db.set('covers', id, small);
    S.covers.set(id, URL.createObjectURL(small));
  } catch { /* bỏ qua */ }
}

// Ở trang cuối mà vẫn lật tiếp: truyện tranh có tập sau → mở tập sau; vừa đọc xong → hỏi đánh giá;
// truyện tranh hết bộ → báo kết thúc.
function onReachEnd(b) {
  if (!S.reader || S.readingId !== b.id) return;
  const manga = S.reader.o.kind === 'manga';
  const n = manga ? nextVolume(b) : null;
  if (!n) {
    if (S.pendingRate) showPendingRate();
    else if (manga) toast('Đã kết thúc, vui lòng đọc cuốn khác');
    return;
  }
  toast(`Đang mở Tập ${n.vol}…`);
  location.replace(`#/read/${encodeURIComponent(n.id)}`); // thay chỗ trong lịch sử: nút Back vẫn về thư viện
}

function updateReaderStatus() {
  if (!S.reader || !S.readingId) return;
  const b = bookById(S.readingId);
  if (!b) return;
  const d = dlState(b);
  let st;
  if (d.kind === 'local') st = 'Đã tải offline';
  else if (d.kind === 'downloading') st = `Đang tải offline ${d.pct}%`;
  else if (netType() === 'offline') st = 'Offline';
  else if (netType() === 'cellular') st = isReflow(b) ? '4G' : '4G · chỉ tải trang đang đọc';
  else st = 'Đọc trực tuyến';
  S.reader.setStatus(`${b.genre} · ${st}`);
}

// ---------------- Về chỗ đang đọc (v1.24.0) ----------------
// Nhảy xa thì nhớ chỗ đang đọc dở, không ghi đè chỗ đó; nút nổi để quay về hoặc "Đọc tiếp từ đây".
const RET = new ReturnPoint();
function startReturn(b, anchor) {
  if (!RET.start(b.id, anchor)) return;
  showReturnPill();
}
function showReturnPill() {
  const root = S.reader?.root;
  if (!root || !RET.active) return;
  mountPill(root, retLabel(RET.anchor), {
    onBack: () => {
      const r = RET.clear();
      unmountPill(root);
      if (r) S.reader?.goToSaved?.(r.anchor);
    },
    onKeep: () => {
      const r = RET.clear();
      unmountPill(root);
      const b = r && bookById(r.id);
      if (b && r.last) savePosition(b, r.last);
      toast('Đã lấy chỗ này làm chỗ đang đọc');
    },
  });
}

async function savePosition(b, pos) {
  for (let n = pos.page; n <= pos.last && n - pos.page < 20; n += 1) sessPage(n);
  const ret = RET.decide(b.id, pos);
  if (ret.cleared) unmountPill(S.reader?.root);
  if (!ret.save) return; // đang xem lại chỗ khác: giữ nguyên chỗ đang đọc
  const prev = S.progress[b.id];
  if (pos.finished && !prev?.finished) queuePdfFinished(b);
  const finished = pos.finished || Boolean(prev?.finished); // đã đọc xong thì giữ trạng thái xong
  const now = Date.now();
  const finishedAt = finished ? (prev?.finishedAt || (prev?.finished ? prev.updatedAt : now)) : null;
  const rec = { page: pos.page, last: pos.last, total: pos.total, finished, finishedAt, updatedAt: now, name: b.name, genre: b.genre };
  if (pos.cfi) { rec.cfi = pos.cfi; rec.fraction = pos.fraction; if (pos.chapter) rec.chapter = pos.chapter; } // sách dàn chữ: nhớ đúng đoạn đang đọc
  S.progress[b.id] = rec;
  await db.set('progress', b.id, rec);
  scheduleSync(8000);
}

async function makeCover(pdf, id) {
  try {
    const pg = await pdf.getPage(1);
    const v1 = pg.getViewport({ scale: 1 });
    const scale = 240 / v1.width;
    const vp = pg.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    await pg.render({ canvas: c, viewport: vp }).promise;
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
    if (!blob) return;
    await db.set('covers', id, blob);
    S.covers.set(id, URL.createObjectURL(blob));
  } catch { /* bỏ qua */ }
}

function closeReader() {
  RET.clear();
  T.listening = false;
  sessFlush(true);
  releaseWake();
  S.reader?.close();
  S.reader = null;
  S.readingId = null;
  syncNow().catch(() => {});
  runPolicy();
  if (S.pendingRate) setTimeout(showPendingRate, 250); // về thư viện rồi mới hỏi đánh giá
  else if (S.pendingReload) setTimeout(notifyUpdate, 300);
}

export { openBook, openEbook, cleanCovers, makeEbookCover, onReachEnd, updateReaderStatus, RET, startReturn, showReturnPill, savePosition, makeCover, closeReader };
