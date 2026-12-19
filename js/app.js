// Điều phối: thư viện, quy tắc tải offline theo mạng, phiên đọc, cài đặt, điều hướng.
import { CONFIG } from './config.js';
import { db } from './db.js';
import * as auth from './auth.js';
import { scanLibrary, AuthError } from './drive.js';
import { netType, onNetChange, localIds, removeLocal, removeAllLocal, requestPersist, downloads, onDownloads, enqueue, cancelDownload } from './storage.js';
import { syncNow, scheduleSync, onSynced, getPref, setPref } from './sync.js';
import { dayKey, toast, markThemeSeg } from './ui.js';
import { loadArticles, deleteArticle, restoreArticle, isPodcast, withArticles } from './articles.js';
import { loadHighlights } from './highlights.js';
import { loadPaper, savePaperBook, deletePaperBook, pickGeminiModels } from './paper.js';
import { loadRatings } from './ratings.js';
import { loadBookmarks } from './bookmarks.js';
import { loadWall, setWall, clearWall, setWallLevel } from './wallpaper.js';
import { ttsSupported, getVoices, speakSample } from './tts.js';
import { FONTS, fontPref, setFont } from './fonts.js';
import { synth as cloudSynth, listVoices, monthKey } from './cloudtts.js';
import { bar, renderLibrary, level, normShelfOrder, openShelfSort, libView } from './app-library.js';
import { bookById, info, runPolicy, onDownloadsChanged, onNet } from './app-model.js';
import { openQuoteEditor, openShareSheet, removeQuote, toggleQuotes, readShareParams, renderArticles, artListHtml, addFromInput, openArticleEditor, renderHighlights, hlListHtml, openHighlightFromList, removeHighlight, openHighlightEditor, openQuoteBatch } from './app-notes.js';
import { openBook, cleanCovers, closeReader } from './app-open.js';
import { uploadPendingCovers, renderPaperDetail, recomputePaper, openPaperEditor, openLogDialog } from './app-paper.js';
import { pdfTarget, paperTarget, openRatingDialog } from './app-ratings.js';
import { renderStats, refreshUiSummary, renderSettings, fillCloudSettings, fillReadlog, saveSettings, cloudConfig, addCloudUsage } from './app-settings.js';
import { app, S } from './app-state.js';
import { normSmart } from './smart.js';
import { scheduleExport, exportLog, currentLog, setAuto, ScopeError } from './readlog.js';

// ---------------- Khởi động ----------------
async function boot() {
  // Vừa quay về từ trang đăng nhập Google (iPhone/iPad): lấy token và trả lại địa chỉ cũ trước khi dựng màn.
  window.__bootStep = 'nhận kết quả đăng nhập Google';
  const authBack = await auth.handleRedirect().catch(() => ({ ok: false, message: 'Đăng nhập không thành công' }));
  window.__bootStep = 'đọc dữ liệu trên máy';
  loadWall();
  if ('serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    // updateViaCache 'none': luôn hỏi GitHub bản sw.js mới nhất, không dùng bản trình duyệt giữ tạm (~10 phút).
    const regP = navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => null);
    // Mở lại app (từ nền) cũng kiểm tra bản mới.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') regP.then((r) => r?.update()).catch(() => {});
    });
    // Có bản app mới: báo kèm nút "Tải lại" (không tự tải lại, không cắt ngang lúc đang đọc).
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      S.pendingReload = true;
      if (!S.reader) notifyUpdate();
    });
  }
  const [settings, lib, progressEntries, sessions, local, articles] = await Promise.all([
    db.get('kv', 'settings'), db.get('kv', 'library'), db.entries('progress'), db.all('sessions'), localIds(), loadArticles(),
  ]);
  S.articles = articles;
  S.paper = await loadPaper();
  S.highlights = await loadHighlights();
  S.ratings = await loadRatings();
  S.bookmarks = await loadBookmarks();
  // v1.19.0: font chữ dùng chung cho app và trang sách. Lần đầu: lấy theo font đọc EPUB đã chọn trước đây.
  if (!fontPref()) {
    const rf = (await getPref('reflow'))?.font;
    setFont(FONTS[rf] ? rf : 'serif');
  }
  S.shelfOrder = normShelfOrder(await getPref('shelfOrder'));
  S.smart = normSmart(await getPref('smartShelves'));
  const gk = await getPref('geminiKey');
  if (gk != null && !S.settings.geminiKey) S.settings.geminiKey = gk;
  if (settings) S.settings = { ...S.settings, ...settings };
  if (lib) { S.books = lib.books || []; S.scannedAt = lib.scannedAt || 0; }
  S.progress = Object.fromEntries(progressEntries);
  S.sessions = sessions;
  S.local = local;
  for (const [id, blob] of await db.entries('covers')) S.covers.set(id, URL.createObjectURL(blob));

  onDownloads(onDownloadsChanged);
  onSynced(reloadFromDb);
  onSynced(() => scheduleExport());
  onNetChange(onNet);
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { sessFlush(false); syncNow().catch(() => {}); }
  });
  app.addEventListener('click', onClick);
  app.addEventListener('change', onChange);
  app.addEventListener('input', onInput);
  app.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'art-url') { e.preventDefault(); addFromInput(); }
  });

  const shared = readShareParams();
  window.__bootStep = 'dựng màn hình';
  route();
  window.__booted = true;
  if (shared) openArticleEditor(shared);
  if (authBack) toast(authBack.ok ? 'Đã kết nối Google Drive' : authBack.message);
  await refresh();
}

// Báo có bản mới (mỗi lần mở app chỉ báo một lần); bỏ qua thì lần mở app sau tự dùng bản mới.
function notifyUpdate() {
  if (S.updateNotified) return;
  S.updateNotified = true;
  toast('Đã có bản mới của app', { label: 'Tải lại', fn: () => location.reload() });
}

async function refresh({ force = false } = {}) {
  if (netType() === 'offline') { runPolicy(); return; }
  const token = await auth.getToken();
  if (!token) {
    S.needAuth = await auth.everSignedIn();
    renderView();
    return;
  }
  S.needAuth = false;
  requestPersist();
  syncNow().catch(handleErr);
  if (force || Date.now() - S.scannedAt > 60_000 || !S.books.length) {
    S.scanning = true;
    renderView();
    try {
      const res = await scanLibrary(S.settings.rootFolder);
      if (res.error === 'noroot') { S.libError = 'noroot'; }
      else {
        S.libError = null;
        S.books = res.books;
        S.scannedAt = res.scannedAt;
        await db.set('kv', 'library', { books: S.books, scannedAt: S.scannedAt });
        cleanCovers().catch(() => {});
      }
    } catch (e) { handleErr(e); }
    S.scanning = false;
  }
  runPolicy();
  renderView();
  uploadPendingCovers().catch(() => {});
}

function handleErr(e) {
  if (e instanceof AuthError) { S.needAuth = true; renderView(); return; }
  if (e?.name !== 'AbortError') console.warn(e);
}

async function reloadFromDb() {
  const [p, s, a] = await Promise.all([db.entries('progress'), db.all('sessions'), loadArticles()]);
  S.progress = Object.fromEntries(p);
  S.sessions = s;
  S.articles = a;
  S.paper = await loadPaper();
  S.highlights = await loadHighlights();
  S.ratings = await loadRatings();
  S.bookmarks = await loadBookmarks();
  S.reader?.refreshHighlights();
  S.reader?.refreshBookmarks?.();
  S.shelfOrder = normShelfOrder(await getPref('shelfOrder'));
  S.smart = normSmart(await getPref('smartShelves'));
  const gk = await getPref('geminiKey');
  if (gk != null) S.settings.geminiKey = gk;
  runPolicy();
  if (!S.reader) renderView();
}

async function signIn() {
  try {
    await auth.signIn();
    S.needAuth = false;
    toast('Đã kết nối Google Drive');
    await refresh({ force: true });
    // Tải tiếp những bản đang dở do hết phiên đăng nhập
    for (const [id, st] of downloads) if (st.status === 'auth') { const b = bookById(id); if (b) { downloads.delete(id); enqueue(b, { cellularOk: st.cellularOk }); } }
  } catch (e) { toast(e.message); }
}

// ---------------- Phiên đọc ----------------
const T = { s: null, timer: null, lastActive: 0, lastSave: 0, lastTick: 0, wake: null, listening: false, listenEngine: 'device' };

function sessStart() {
  const b = bookById(S.readingId);
  if (!b) return;
  const x = info(b);
  T.s = {
    id: crypto.randomUUID(), bookId: b.id, title: x.title, genre: b.genre, series: x.series, vol: x.vol,
    start: Date.now(), end: Date.now(), activeSec: 0, listenSec: 0, pages: [], device: deviceName(),
  };
  T.lastActive = Date.now();
  T.lastTick = Date.now();
  clearInterval(T.timer);
  T.timer = setInterval(sessTick, 5000);
}

function sessTick() {
  if (!T.s) return;
  const now = Date.now();
  // Tính theo đồng hồ thật: khi tắt màn hình trình duyệt gọi hàm này thưa hơn 5 giây.
  const dt = Math.min(Math.max(0, Math.round((now - (T.lastTick || now)) / 1000)), 70);
  T.lastTick = now;
  if (now - T.lastActive >= CONFIG.idleMs) { sessFlush(true); releaseWake(); return; }
  // Nghe bằng giọng Google khi tắt màn hình vẫn tính là đọc.
  const bgListen = T.listening && T.listenEngine === 'cloud';
  if (document.visibilityState === 'visible' || bgListen) {
    T.s.activeSec += dt;
    if (T.listening) T.s.listenSec = (T.s.listenSec || 0) + dt; // nghe sách: vẫn là giờ đọc, ghi thêm phần nghe
    T.s.end = now;
  }
  if (now - T.lastSave > 30_000) sessFlush(false);
}

function sessActivity() {
  T.lastActive = Date.now();
  if (S.readingId && !T.s) sessStart();
  if (!(T.listening && T.listenEngine === 'cloud')) requestWake();
}

// Nghe sách bật/tắt: giữ phiên đọc chạy (mỗi câu đọc xong cũng báo hoạt động) và đếm riêng giờ nghe.
// Giọng Google không cần giữ màn hình sáng (để máy tự tắt màn hình cho đỡ hao pin); giọng của máy thì cần.
function sessListen(on, engine = 'device') {
  T.listening = on;
  T.listenEngine = engine;
  if (on && engine === 'cloud') { releaseWake(); T.lastActive = Date.now(); if (S.readingId && !T.s) sessStart(); }
  else if (on) sessActivity();
}

function sessPage(n) {
  if (T.s && !T.s.pages.includes(n)) T.s.pages.push(n);
}

async function sessFlush(end) {
  const s = T.s;
  if (!s) return;
  T.lastSave = Date.now();
  if (end) { T.s = null; clearInterval(T.timer); }
  if (s.activeSec < CONFIG.minSessionSec) return;
  const rec = { ...s, pages: s.pages.length };
  await db.set('sessions', null, rec);
  const i = S.sessions.findIndex((x) => x.id === rec.id);
  if (i >= 0) S.sessions[i] = rec; else S.sessions.push(rec);
  scheduleSync(10_000);
}

async function requestWake() {
  try { if (!T.wake && navigator.wakeLock && document.visibilityState === 'visible') { T.wake = await navigator.wakeLock.request('screen'); T.wake.addEventListener('release', () => { T.wake = null; }); } } catch { /* bỏ qua */ }
}
function releaseWake() { try { T.wake?.release(); } catch { /* bỏ qua */ } T.wake = null; }

function deviceName() {
  const ua = navigator.userAgent;
  const m = ua.match(/;\s*(SM-[A-Z0-9]+)/);
  if (m) return m[1];
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac/.test(ua)) return 'Mac';
  return 'Thiết bị khác';
}

// Phút đọc theo ngày & streak. v1.34.0: gồm cả phút Substack (bài 3′, đoạn hay 1′); streak cần ≥ 5 phút/ngày.
function dailyMinutes() {
  const m = new Map();
  for (const s of withArticles(S.sessions, S.articles)) {
    if (s.deleted || (s.activeSec || 0) < CONFIG.minSessionSec) continue;
    const k = dayKey(s.start);
    m.set(k, (m.get(k) || 0) + s.activeSec / 60);
  }
  return m;
}

function streakInfo() {
  const m = dailyMinutes();
  const ok = (k) => (m.get(k) || 0) >= CONFIG.streakMin;
  const today = new Date();
  let streak = 0;
  const d = new Date(today);
  if (!ok(dayKey(d))) d.setDate(d.getDate() - 1); // hôm nay chưa đủ 5 phút thì tính đến hôm qua
  while (ok(dayKey(d))) { streak += 1; d.setDate(d.getDate() - 1); }
  const days = [];
  for (let i = 13; i >= 0; i -= 1) {
    const x = new Date(today);
    x.setDate(x.getDate() - i);
    days.push({ key: dayKey(x), min: Math.round(m.get(dayKey(x)) || 0) });
  }
  return { streak, today: Math.round(m.get(dayKey(today)) || 0), days };
}

// ---------------- Điều hướng ----------------
function route() {
  const h = location.hash || '#/';
  const m = h.match(/^#\/read\/(.+)$/);
  const pm = h.match(/^#\/paper\/(.+)$/);
  if (pm) { if (S.reader) closeReader(); S.route = h; renderPaperDetail(decodeURIComponent(pm[1])); return; }
  if (S.reader && !m) closeReader();
  if (m) { openBook(decodeURIComponent(m[1])); return; }
  S.route = h;
  renderView();
}

function renderView() {
  if (S.reader) return;
  const h = S.route || '#/';
  if (h.startsWith('#/settings')) return renderSettings();
  if (h.startsWith('#/articles')) return renderArticles();
  const pm = h.match(/^#\/paper\/(.+)$/);
  if (pm) return renderPaperDetail(decodeURIComponent(pm[1]));
  if (h.startsWith('#/stats')) return renderStats();
  if (h.startsWith('#/hl')) return renderHighlights();
  return renderLibrary();
}

// ---------------- Sự kiện ----------------
async function onClick(e) {
  const ts = !S.reader && e.target.closest('[data-theme-set]');
  if (ts) { window.setTheme?.(ts.dataset.themeSet); markThemeSeg(app); refreshUiSummary(); return; }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  const id = el.dataset.id;
  if (a === 'signin') return signIn();
  if (a === 'shelf-sort') return openShelfSort();
  if (a === 'smart-ghost') { toast(`“${el.dataset.t}” đã dọn khỏi Drive. Chép file lại vào thư mục thể loại để đọc lại.`); return; }
  if (a === 'lib-view') { try { localStorage.setItem('libView', el.dataset.v); } catch { /* bỏ qua */ } return renderLibrary(); }
  if (a === 'lib-jump') {
    if (el.dataset.g === 'top') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const sec = document.getElementById(`g-${el.dataset.g}`);
    if (sec) window.scrollTo({ top: sec.getBoundingClientRect().top + window.scrollY - (app.querySelector('.lib-bar')?.offsetHeight || 0) - 12, behavior: 'smooth' });
    return;
  }
  if (a === 'lib-seeall') {
    try { localStorage.setItem('libView', 'list'); } catch { /* bỏ qua */ }
    renderLibrary();
    const sec = document.getElementById(`g-${el.dataset.g}`);
    if (sec) window.scrollTo({ top: sec.getBoundingClientRect().top + window.scrollY - (app.querySelector('.lib-bar')?.offsetHeight || 0) - 12 });
    return;
  }
  if (a === 'accent-set') { window.setAccent?.(el.dataset.v); app.querySelectorAll('[data-action="accent-set"]').forEach((b) => b.setAttribute('aria-checked', String(b === el))); refreshUiSummary(); return; }
  if (a === 'font-set') { setFont(el.dataset.v); app.querySelectorAll('[data-action="font-set"]').forEach((b) => b.setAttribute('aria-checked', String(b === el))); refreshUiSummary(); return; }
  if (a === 'art-add') return addFromInput();
  if (a === 'paper-new') return openPaperEditor(null);
  if (a === 'paper-edit') return openPaperEditor(S.paper[id]);
  if (a === 'paper-next-vol') {
    const p = S.paper[id];
    if (p) openPaperEditor(null, { title: p.title, series: p.series, volume: (p.volume || 0) + 1, author: p.author, translator: p.translator, publisher: p.publisher, genre: p.genre, totalPages: p.totalPages });
    return;
  }
  if (a === 'art-quotes') return toggleQuotes(el);
  if (a === 'q-add') return openQuoteEditor(id, {});
  if (a === 'art-share') return openShareSheet(id);
  if (a === 'q-edit') { const q = S.articles[id]?.quotes?.find((x) => x.id === el.dataset.q); if (q) openQuoteEditor(id, q); return; }
  if (a === 'q-del') return removeQuote(id, el.dataset.q);
  if (a === 'art-note') { el.setAttribute('aria-expanded', String(el.getAttribute('aria-expanded') !== 'true')); return; }
  if (a === 'paper-log') return openLogDialog(id);
  if (a === 'rate') {
    const t = el.dataset.src === 'paper' ? (S.paper[id] && paperTarget(S.paper[id])) : (bookById(id) && pdfTarget(bookById(id)));
    if (t) openRatingDialog(t);
    return;
  }
  if (a === 'paper-status') {
    const b = S.paper[id];
    if (b) { b.status = el.dataset.status; S.paper[id] = await savePaperBook(b); toast(b.status === 'dropped' ? 'Đã chuyển sang Bỏ dở' : 'Đã chuyển sang Đang đọc'); renderView(); }
    return;
  }
  if (a === 'paper-log-del') {
    const s = S.sessions.find((x) => x.id === id);
    if (!s) return;
    const before = { ...s };
    Object.assign(s, { deleted: true, activeSec: 0, rev: Date.now() });
    await db.set('sessions', null, s);
    await recomputePaper(s.bookId);
    scheduleSync(5000);
    renderView();
    toast('Đã xoá lần đọc', { label: 'Hoàn tác', fn: async () => {
      delete s.deleted;
      Object.assign(s, before, { rev: Date.now() });
      await db.set('sessions', null, s);
      await recomputePaper(s.bookId);
      scheduleSync(5000);
      renderView();
    } });
    return;
  }
  if (a === 'paper-del') {
    const before = await deletePaperBook(id);
    S.paper = await loadPaper();
    location.hash = '#/';
    if (before) toast('Đã xoá sách', { label: 'Hoàn tác', fn: async () => { S.paper[id] = await savePaperBook(before); renderView(); } });
    return;
  }
  if (a === 'stats-period') { S.statsPeriod = el.dataset.period; return renderStats(); }
  if (a === 'hl-tag') { S.hlTag = S.hlTag === el.dataset.tag ? '' : el.dataset.tag; return renderHighlights(); }
  if (a === 'hl-open') return openHighlightFromList(id);
  if (a === 'hl-edit') return openHighlightEditor(S.highlights[id]);
  if (a === 'hl-del') return removeHighlight(id);
  if (a === 'art-tag') { S.artTag = S.artTag === el.dataset.tag ? '' : el.dataset.tag; return renderArticles(); }
  if (a === 'art-kind') { S.artKind = el.dataset.kind || ''; return renderArticles(); }
  if (a === 'art-edit') { const r = S.articles[id]; if (r) openArticleEditor({ url: r.url, title: r.title }); return; }
  if (a === 'art-del') {
    const before = await deleteArticle(id);
    S.articles = await loadArticles();
    renderArticles();
    if (before) {
      toast(isPodcast(before) ? 'Đã xoá tập' : 'Đã xoá bài', { label: 'Hoàn tác', fn: async () => { await restoreArticle(before); S.articles = await loadArticles(); if ((S.route || '').startsWith('#/articles')) renderArticles(); } });
    }
    return;
  }
  if (a === 'refresh') return refresh({ force: true });
  if (a === 'dl') {
    const b = bookById(id);
    if (!b) return;
    downloads.delete(id);
    enqueue(b, { cellularOk: true }); // bấm tay = đồng ý tải kể cả khi đang dùng 4G
    return renderView();
  }
  if (a === 'cancel') { cancelDownload(id); return renderView(); }
  if (a === 'remove') { await removeLocal(id); S.local.delete(id); toast('Đã xoá bản offline'); return renderView(); }
  if (a === 'toggle') {
    const k = el.dataset.key;
    if (S.expanded.has(k)) S.expanded.delete(k); else S.expanded.add(k);
    return renderView();
  }
  if (a === 'ask-yes') { S.ask.forEach((b) => S.approved.add(b.id)); return runPolicy(); }
  if (a === 'ask-wifi') { S.dismissUntilWifi = true; S.ask = []; return renderView(); }
  if (a === 'ask-always') {
    const series = [...new Set(S.ask.map((b) => info(b).series).filter(Boolean))];
    S.ask.forEach((b) => S.approved.add(b.id));
    S.settings.cellularSeries = [...new Set([...S.settings.cellularSeries, ...series])];
    await saveSettings();
    if (series.length) toast(`Luôn tải bằng 4G: ${series.join(', ')}`);
    return runPolicy();
  }
  if (a === 'save-root') {
    const v = app.querySelector('#root').value.trim();
    if (!v) return;
    S.settings.rootFolder = v;
    await saveSettings();
    location.hash = '#/';
    return refresh({ force: true });
  }
  if (a === 'wall-clear') { await clearWall(); return renderSettings(); }
  if (a === 'wall-level') { setWallLevel(el.dataset.v); app.querySelectorAll('[data-action="wall-level"]').forEach((b) => b.setAttribute('aria-pressed', String(b === el))); return; }
  if (a === 'save-gem') {
    const v = app.querySelector('#gem-key').value.trim();
    S.settings.geminiKey = v;
    await saveSettings();
    await setPref('geminiKey', v);
    if (!v) { toast('Đã xoá Gemini API key'); return; }
    try {
      const models = await pickGeminiModels(v, { force: true });
      toast(`Key dùng được – sẽ thử ${models.length} model: ${models.join(', ')}`);
    } catch (err) { toast(err.message); }
    return;
  }
  if (a === 'unallow') {
    S.settings.cellularSeries = S.settings.cellularSeries.filter((s) => s !== el.dataset.series);
    await saveSettings();
    return renderSettings();
  }
  if (a === 'clear-local') {
    await removeAllLocal();
    S.local = new Set();
    toast('Đã xoá tất cả bản offline');
    return renderSettings();
  }
  if (a === 'tts-engine') {
    await setPref('ttsEngine', el.dataset.v);
    return fillCloudSettings();
  }
  if (a === 'save-tts-key') {
    const v = app.querySelector('#tts-key').value.trim();
    await setPref('ttsKey', v);
    if (!v) { toast('Đã xoá API key giọng Google'); return fillCloudSettings(); }
    try {
      await listVoices(v, 'vi');
      toast('Key dùng được');
    } catch (err) {
      toast(err.kind === 'auth' ? `Google từ chối key: ${err.message}` : `Chưa thử được key: ${err.message}`);
    }
    return fillCloudSettings();
  }
  if (a === 'gtts-test') {
    const cfg = await cloudConfig();
    if (!cfg) { toast('Chưa có API key giọng Google'); return; }
    const lang = el.dataset.lang;
    try {
      const c = await cloudSynth({ key: cfg.key, voice: cfg.voices[lang], lang, texts: [lang === 'en' ? 'This is how your books will sound.' : 'Đây là giọng Google đọc sách cho anh. Tắt màn hình vẫn nghe được.'] });
      await addCloudUsage(c.chars);
      const au = new Audio(c.url);
      au.playbackRate = (await getPref('ttsRate')) || 1;
      au.onended = () => URL.revokeObjectURL(c.url);
      au.play();
      fillCloudSettings({ reloadVoices: false });
    } catch (err) { toast(err.message); }
    return;
  }
  if (a === 'tts-over') {
    await setPref('ttsAllowOver', el.checked ? monthKey() : '');
    toast(el.checked ? 'Tháng này dùng tiếp giọng Google (có tính phí)' : 'Đã tắt dùng vượt mức miễn phí');
    return fillCloudSettings({ reloadVoices: false });
  }
  if (a === 'tts-test') {
    if (!ttsSupported()) { toast('Trình duyệt này không hỗ trợ đọc to'); return; }
    await getVoices();
    speakSample(el.dataset.lang, (await getPref('ttsRate')) || 1);
    return;
  }
  if (a === 'sync') {
    try { const ok = await syncNow(); toast(ok ? 'Đã đồng bộ' : 'Chưa đồng bộ được (offline hoặc chưa đăng nhập)'); } catch (err) { handleErr(err); toast('Đồng bộ lỗi'); }
    return renderSettings();
  }
  // Nhật ký đọc cho Claude Duet (v1.30.0)
  if (a === 'readlog-now') {
    try {
      const r = await exportLog({ force: true });
      toast(r.written ? 'Đã ghi nhật ký lên Drive' : 'Nhật ký không có gì mới');
    } catch (err) {
      toast(err instanceof ScopeError ? 'Cần cấp thêm quyền ghi file nhật ký: bấm “Cấp quyền”' : 'Chưa ghi được nhật ký (kiểm tra mạng / đăng nhập)');
    }
    return fillReadlog();
  }
  if (a === 'readlog-copy') {
    try { await navigator.clipboard.writeText(await currentLog()); toast('Đã copy nhật ký, dán vào Claude Duet'); } catch { toast('Máy không cho copy, dùng file trên Drive'); }
    return;
  }
  if (a === 'readlog-grant') {
    await signIn();
    try { await exportLog({ force: true }); toast('Đã ghi nhật ký lên Drive'); } catch { /* trạng thái hiện ở Cài đặt */ }
    return fillReadlog();
  }
  if (a === 'signout') {
    await auth.signOut();
    S.needAuth = false;
    S.books = [];
    S.scannedAt = 0;
    await db.del('kv', 'library');
    toast('Đã đăng xuất');
    location.hash = '#/';
    return renderView();
  }
}

function onInput(e) {
  if (e.target.id === 'hl-q') {
    S.hlQuery = e.target.value;
    const list = app.querySelector('#hl-list');
    if (list) list.innerHTML = hlListHtml();
  }
  if (e.target.id === 'art-q') {
    S.artQuery = e.target.value;
    const list = app.querySelector('#art-list');
    if (list) list.innerHTML = artListHtml();
  }
}

async function onChange(e) {
  if (e.target.matches?.('[data-wall-file]')) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try { await setWall(f); renderSettings(); toast('Đã đặt hình nền'); } catch { toast('Không đọc được ảnh này'); }
    return;
  }
  const qp = e.target.closest?.('[data-quote-photos]');
  if (qp) {
    const files = [...(qp.files || [])];
    qp.value = '';
    if (files.length) openQuoteBatch(qp.dataset.quotePhotos, files);
    return;
  }
  if (e.target.matches?.('[data-action="readlog-auto"]')) {
    await setAuto(e.target.checked);
    toast(e.target.checked ? 'Đã bật tự ghi nhật ký' : 'Đã tắt tự ghi nhật ký');
    if (e.target.checked) scheduleExport(500);
    return;
  }
  const el = e.target.closest('[data-setting]');
  if (!el) return;
  S.settings[el.dataset.setting] = el.checked;
  await saveSettings();
  runPolicy();
}

boot().catch((e) => { console.error(e); window.__bootFail?.(e?.message || String(e)); });

export { boot, notifyUpdate, refresh, handleErr, reloadFromDb, signIn, T, sessStart, sessTick, sessActivity, sessListen, sessPage, sessFlush, requestWake, releaseWake, deviceName, dailyMinutes, streakInfo, route, renderView, onClick, onInput, onChange };
