// Mô hình thư viện và quy tắc tải offline theo mạng (tách từ app.js, v1.28.0).
import { CONFIG } from './config.js';
import * as auth from './auth.js';
import { netType, removeLocal, downloads, enqueue, onNetworkChanged } from './storage.js';
import { syncNow } from './sync.js';
import { parseName } from './ui.js';
import { dlState, offlineBadge } from './app-library.js';
import { updateReaderStatus } from './app-open.js';
import { app, S } from './app-state.js';
import { handleErr, route, renderView } from './app.js';

// ---------------- Mô hình thư viện ----------------
const bookById = (id) => S.books.find((b) => b.id === id);
const isMangaGenre = (g) => /truy[eệ]n|manga|comic|tranh/i.test(g || '');

function info(b) {
  const p = parseName(b.name);
  return { ...b, series: p.series, vol: p.vol, title: p.title, key: p.series ? `s:${b.genre}/${p.series}` : `b:${b.id}` };
}

function displayTitle(b) {
  const x = info(b);
  return x.series ? `${x.series} · Tập ${x.vol}` : x.title;
}

function nextVolume(b) {
  const x = info(b);
  if (!x.series) return null;
  return S.books.map(info)
    .filter((o) => o.series === x.series && o.genre === x.genre && o.vol > x.vol)
    .sort((a, c) => a.vol - c.vol)[0] || null;
}

const isFinished = (id) => Boolean(S.progress[id]?.finished);
// Sách dàn chữ (EPUB, MOBI, PRC, AZW3) mở bằng trình đọc riêng; thư viện cũ chưa có `format` thì coi là PDF.
const ACCENTS = [['aqua', 'Aqua Splash', 'Màu của năm 2027 (Pantone)'], ['blue', 'Xanh dương', 'Màu cũ của app'], ['indigo', 'Chàm', 'Sâu, hợp đọc đêm'], ['graphite', 'Than chì', 'Tối giản nhất']];
const REFLOW = ['epub', 'mobi', 'prc', 'azw3', 'azw'];
const fmtOf = (b) => b?.format || 'pdf';
const isReflow = (b) => REFLOW.includes(fmtOf(b));
const pctOf = (p) => (typeof p.fraction === 'number' ? Math.round(p.fraction * 100) : Math.round((p.last / p.total) * 100));

// Danh sách cần có offline: sách đang đọc gần đây (chưa xong) + tập kế tiếp của bộ.
function offlineTargets() {
  const cutoff = Date.now() - CONFIG.recentDays * 864e5;
  const recent = S.books
    .filter((b) => S.progress[b.id] && S.progress[b.id].updatedAt > cutoff)
    .sort((a, b) => S.progress[b.id].updatedAt - S.progress[a.id].updatedAt)
    .slice(0, CONFIG.maxReading);
  const out = new Map();
  for (const b of recent) {
    if (!isFinished(b.id)) out.set(b.id, b);
    const n = nextVolume(b);
    if (n && !isFinished(n.id)) out.set(n.id, bookById(n.id));
  }
  return [...out.values()];
}

async function runPolicy() {
  const nt = netType();
  if (nt === 'wifi') S.dismissUntilWifi = false;
  const targets = offlineTargets();
  const ask = [];
  for (const b of targets) {
    if (S.local.has(b.id)) continue;
    const st = downloads.get(b.id);
    if (st && (st.status === 'queued' || st.status === 'downloading' || st.status === 'done')) continue;
    if (nt === 'offline' || st?.status === 'auth') continue;
    const series = info(b).series;
    const cellOk = S.settings.allowCellular || (series && S.settings.cellularSeries.includes(series)) || S.approved.has(b.id);
    if (nt === 'wifi' || cellOk) enqueue(b, { cellularOk: nt !== 'wifi' && cellOk });
    else if (!S.dismissUntilWifi) ask.push(b);
  }
  S.ask = ask;
  // Tập đã đọc xong: xoá bản offline (file trên Drive giữ nguyên).
  const keep = new Set(targets.map((b) => b.id));
  for (const id of [...S.local]) {
    if (isFinished(id) && id !== S.readingId && !keep.has(id)) {
      await removeLocal(id);
      S.local.delete(id);
    }
  }
  if (!S.reader) renderView();
}

async function onDownloadsChanged() {
  for (const [id, st] of downloads) {
    if (st.status === 'done' && !S.local.has(id)) { S.local.add(id); downloads.delete(id); }
    if (st.status === 'auth') S.needAuth = true;
  }
  if (S.reader) updateReaderStatus();
  else if (!patchDownloadBadges()) renderView();
}

// Đang tải offline: chỉ thay chữ "Đang tải x%" trên các thẻ sách thay vì vẽ lại cả màn (đỡ giật, không mất cú chạm).
// Trạng thái đổi hẳn (xong, lỗi, chờ Wi-Fi…) thì trả về false để vẽ lại cả màn.
function dlSignature() {
  return S.books.map((b) => `${b.id}:${dlState(b).kind}`).join('|') + (S.needAuth ? '|auth' : '');
}
function patchDownloadBadges() {
  const r = S.route || '#/';
  if (!(r === '#/' || r === '#' || r === '')) return false;
  const els = app.querySelectorAll('[data-dl]');
  if (!els.length || S.dlSig !== dlSignature()) return false;
  els.forEach((el) => {
    const b = bookById(el.dataset.dl);
    if (!b) return;
    const html = offlineBadge(b, el.dataset.compact === '1');
    if (el.innerHTML === html) return;
    // Chỉ đổi dòng chữ trạng thái, giữ nguyên nút "Dừng" để cú chạm đang bấm không bị mất.
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const ns = tpl.content.querySelector('.st');
    const os = el.querySelector('.st');
    if (ns && os && el.children.length === tpl.content.children.length) { if (os.textContent !== ns.textContent) os.textContent = ns.textContent; }
    else el.innerHTML = html;
  });
  return true;
}

function onNet() {
  onNetworkChanged();
  const nt = netType();
  if (nt !== 'offline') {
    // Nối lại các bản tải đang chờ khi mạng phù hợp
    for (const [id, st] of [...downloads]) {
      if (st.status === 'paused' || st.status === 'error' || (st.status === 'waiting-wifi' && nt === 'wifi')) {
        downloads.delete(id);
        const b = bookById(id);
        if (b) enqueue(b, { cellularOk: st.cellularOk });
      }
    }
    syncNow().catch(handleErr);
  }
  runPolicy();
  if (S.reader) updateReaderStatus(); else renderView();
}

export { bookById, isMangaGenre, info, displayTitle, nextVolume, isFinished, ACCENTS, REFLOW, fmtOf, isReflow, pctOf, offlineTargets, runPolicy, onDownloadsChanged, dlSignature, patchDownloadBadges, onNet };
