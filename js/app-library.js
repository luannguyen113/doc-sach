// Màn Thư viện: kệ sách, danh sách, sắp xếp kệ, thẻ sách (tách từ app.js, v1.28.0).
import { CONFIG } from './config.js';
import * as auth from './auth.js';
import { netType, downloads } from './storage.js';
import { setPref } from './sync.js';
import { esc, icon, fmtMB, fmtTime, toast } from './ui.js';
import { activePaper, paperTitle } from './paper.js';
import { ratingOf, rKey } from './ratings.js';
import { BUILTIN, KINDS, STATUSES, buildSmartShelves, shelfName, rulesText, normRules, newShelfId } from './smart.js';
import { bookById, info, displayTitle, nextVolume, isFinished, fmtOf, pctOf, dlSignature, patchDownloadBadges } from './app-model.js';
import { paperPct, paperCover, paperSeriesCard, pts, paperRow } from './app-paper.js';
import { pdfTarget, paperTarget, ratePill, rateBadge, seriesRateRow } from './app-ratings.js';
import { app, S } from './app-state.js';
import { refresh, streakInfo } from './app.js';

// ---------------- Màn Thư viện ----------------
function dlState(b) {
  if (S.local.has(b.id)) return { kind: 'local' };
  const st = downloads.get(b.id);
  if (!st) return { kind: 'none' };
  return { kind: st.status, pct: b.size ? Math.floor(((st.received || 0) / b.size) * 100) : 0 };
}

// Khung bọc huy hiệu tải offline (để cập nhật % tại chỗ, xem patchDownloadBadges).
const dlBadge = (b, compact) => `<span class="dl-slot" data-dl="${esc(b.id)}" data-compact="${compact ? 1 : 0}">${offlineBadge(b, compact)}</span>`;

function offlineBadge(b, compact) {
  const d = dlState(b);
  const size = fmtMB(b.size);
  if (d.kind === 'local') {
    return `<span class="st ok">${icon('check', 14)}Đã tải</span>${compact ? '' : `<button type="button" class="icon-btn sm" data-action="remove" data-id="${b.id}" aria-label="Xoá bản offline">${icon('trash', 18)}</button>`}`;
  }
  if (d.kind === 'downloading') return `<span class="st">Đang tải ${d.pct}%</span><button type="button" class="btn ghost sm" data-action="cancel" data-id="${b.id}">Dừng</button>`;
  if (d.kind === 'queued') return `<span class="st">Chờ tải…</span>`;
  if (d.kind === 'waiting-wifi') return `<span class="st warn">Chờ Wi-Fi</span><button type="button" class="btn ghost sm" data-action="dl" data-id="${b.id}">Tải bằng 4G (${size})</button>`;
  if (d.kind === 'error') return `<span class="st warn">Tải lỗi</span><button type="button" class="btn ghost sm" data-action="dl" data-id="${b.id}">Thử lại</button>`;
  if (d.kind === 'auth') return `<span class="st warn">Cần đăng nhập lại</span>`;
  if (d.kind === 'paused') return `<span class="st warn">Tạm dừng ${d.pct}%</span><button type="button" class="btn ghost sm" data-action="dl" data-id="${b.id}">Tiếp tục</button>`;
  if (netType() === 'offline') return `<span class="st muted">Chưa tải</span>`;
  return `<button type="button" class="btn ghost sm" data-action="dl" data-id="${b.id}">Tải (${size})</button>`;
}

function cover(b, cls = 'cover') {
  const url = S.covers.get(b.id);
  const x = info(b);
  const label = x.vol ? `V${x.vol}` : x.title.slice(0, 2);
  if (url) return `<img class="${cls}" src="${url}" alt="" loading="lazy">`;
  if (b.thumb && netType() !== 'offline') return `<span class="${cls} ph"><img src="${esc(b.thumb)}" alt="" referrerpolicy="no-referrer" loading="lazy" data-fallback><span>${esc(label)}</span></span>`;
  return `<span class="${cls} ph"><span>${esc(label)}</span></span>`;
}

function progressText(b) {
  const p = S.progress[b.id];
  if (!p) return 'Chưa đọc';
  if (p.finished) return 'Đã đọc xong';
  return `Trang ${p.page} / ${p.total} · ${pctOf(p)}%`;
}

// Ly tiến độ (v1.19.0): mực nước = đã đọc bao nhiêu. Bộ nhiều tập: (số tập xong + phần tập đang đọc) / tổng số tập có trong thư viện.
function seriesPct(b) {
  const x = info(b);
  if (!x.series) return null;
  const vols = S.books.map(info).filter((v) => v.series === x.series && v.genre === b.genre);
  if (vols.length < 2) return null;
  const sum = vols.reduce((a, v) => { const p = S.progress[v.id]; return a + (isFinished(v.id) ? 1 : p ? pctOf(p) / 100 : 0); }, 0);
  return Math.round((sum / vols.length) * 100);
}

function vesselPct(pct, series) {
  return `<span class="vessel-pct tnum" aria-hidden="true">${pct}%${series ? '<small>cả bộ</small>' : ''}</span>`;
}

function bar(pct) {
  return `<div class="bar" role="img" aria-label="Tiến độ ${pct}%"><i style="width:${pct}%"></i></div>`;
}

function continueBook() {
  const withP = S.books.filter((b) => S.progress[b.id]).sort((a, b) => S.progress[b.id].updatedAt - S.progress[a.id].updatedAt);
  for (const b of withP) {
    if (!isFinished(b.id)) return b;
    const n = nextVolume(b);
    if (n && !isFinished(n.id)) return bookById(n.id);
  }
  return null;
}

function renderLibrary() {
  const nt = netType();
  const st = streakInfo();
  const signedOutNoData = !S.books.length && !S.needAuth && !S.scanning && !S.libError;
  if (signedOutNoData && !S.scannedAt) return renderWelcome();

  const banners = [];
  if (nt === 'offline') banners.push(`<div class="banner">Đang offline – chỉ mở được sách đã tải về máy.</div>`);
  if (S.needAuth && nt !== 'offline') banners.push(`<div class="banner warn"><span>Phiên Google đã hết hạn.</span><button type="button" class="btn sm" data-action="signin">Kết nối lại</button></div>`);
  if (S.libError === 'noroot') banners.push(`<div class="banner warn"><span>Không thấy thư mục “${esc(S.settings.rootFolder)}” trên Drive.</span><a class="btn sm" href="#/settings">Đổi thư mục</a></div>`);
  if (S.ask.length) {
    const total = S.ask.reduce((a, b) => a + b.size, 0);
    const what = S.ask.length === 1 ? esc(displayTitle(S.ask[0])) : `${S.ask.length} tập`;
    banners.push(`<div class="ask card">
      <p><strong>Tải ${what} (${fmtMB(total)}) bằng 4G?</strong><br><span class="muted">Đang dùng dữ liệu di động. Tải trước để đọc offline.</span></p>
      <div class="ask-actions">
        <button type="button" class="btn" data-action="ask-yes">Tải</button>
        <button type="button" class="btn ghost" data-action="ask-wifi">Để khi có Wi-Fi</button>
        <button type="button" class="btn ghost" data-action="ask-always">Luôn cho phép với bộ này</button>
      </div></div>`);
  }

  const contPdf = continueBook();
  const contPaper = activePaper(S.paper).filter((b) => b.status === 'reading' && b.lastReadAt).sort((a, b) => (b.lastReadAt || b.updatedAt) - (a.lastReadAt || a.updatedAt))[0];
  const pdfTs = contPdf ? (S.progress[contPdf.id]?.updatedAt || 0) : 0;
  const usePaper = contPaper && (contPaper.lastReadAt || contPaper.updatedAt) > pdfTs;
  const cont = usePaper ? null : contPdf;
  const contHtml = usePaper ? paperContinueCard(contPaper) : cont ? (() => {
    const p = S.progress[cont.id];
    const pct = p ? pctOf(p) : 0;
    const sp = seriesPct(cont); // v1.19.0: bộ nhiều tập thì mực nước tính theo cả bộ
    const lv = sp ?? pct;
    return `<section aria-label="Đọc tiếp"><h2 class="h2">Đọc tiếp</h2>
      <div class="card cont vessel" style="--p:${lv}%">${vesselPct(lv, sp != null)}
        <a href="#/read/${encodeURIComponent(cont.id)}" class="cont-link" aria-label="Đọc tiếp ${esc(displayTitle(cont))}">${cover(cont, 'cover lg')}</a>
        <div class="cont-body">
          <strong class="t">${esc(displayTitle(cont))}</strong>
          <span class="muted sm tnum">${esc(progressText(cont))} · ${esc(cont.genre)}</span>
          ${bar(pct)}
          <div class="row-end"><span class="badges">${dlBadge(cont, true)}</span><a class="btn primary" href="#/read/${encodeURIComponent(cont.id)}">Đọc tiếp</a></div>
        </div></div></section>`;
  })() : '';

  // Nhóm theo thể loại -> bộ / sách lẻ
  const genres = new Map();
  for (const b of S.books) {
    const x = info(b);
    if (!genres.has(b.genre)) genres.set(b.genre, new Map());
    const g = genres.get(b.genre);
    const k = x.series ? `s:${x.series}` : `b:${b.id}`;
    if (!g.has(k)) g.set(k, { series: x.series, items: [] });
    g.get(k).items.push({ ...b, ...x });
  }
  for (const pb of activePaper(S.paper)) {
    if (!genres.has(pb.genre)) genres.set(pb.genre, new Map());
    const gm = genres.get(pb.genre);
    if (pb.series) {
      const k = `ps:${pb.series}`;
      if (!gm.has(k)) gm.set(k, { paperSeries: pb.series, papers: [], items: [] });
      gm.get(k).papers.push(pb);
    } else gm.set(pb.id, { paper: pb, items: [] });
  }
  const pts = (p) => p.lastReadAt || p.updatedAt || 0;
  const recency = (items, g) => (g?.paper ? pts(g.paper) : g?.papers ? Math.max(...g.papers.map(pts)) : Math.max(0, ...items.map((i) => S.progress[i.id]?.updatedAt || 0)));
  const genreList = sortShelves([...genres.entries()]
    .map(([genre, groups]) => [genre, [...groups.values()]
      .sort((a, b) => recency(b.items, b) - recency(a.items, a) || groupName(a).localeCompare(groupName(b), 'vi'))]), (gs) => Math.max(0, ...gs.map((g) => recency(g.items, g))));
  // v1.21.0: Kệ sách (mặc định) hoặc Danh sách như trước; thanh thể loại ở đầu để nhảy nhanh tới đúng kệ.
  const view = libView();
  const genreHtml = genreList.map(([genre, groups], gi) => (view === 'shelf'
    ? `<section class="shelf-sec" id="g-${gi}" aria-label="${esc(genre)}"><div class="shelf-head"><h2>${esc(genre)} <span class="muted sm">· ${groups.length}</span></h2><button type="button" class="linkish" data-action="lib-seeall" data-g="${gi}">Xem hết</button></div><div class="shelf">${groups.map(shelfItem).join('')}</div></section>`
    : `<section id="g-${gi}" aria-label="${esc(genre)}"><h2 class="h2">${esc(genre)}</h2><div class="list">${groups.map((g) => (g.paper ? paperRow(g.paper) : g.papers ? paperSeriesCard(g) : g.series && g.items.length > 1 ? seriesCard(g) : bookRow(g.items[0]))).join('')}</div></section>`)).join('');
  // v1.31.0: Kệ thông minh (chỉ ở kiểu Kệ sách), nằm trên các kệ thể loại.
  const smart = view === 'shelf' ? buildSmartShelves(S.smart, smartUnits(genreList)) : [];
  const smartHtml = smart.map((sh, si) => `<section class="shelf-sec smart" id="g-s${si}" aria-label="${esc(sh.name)}"><div class="shelf-head"><h2><span class="smart-mark" aria-hidden="true">✦</span> ${esc(sh.name)} <span class="muted sm">· ${sh.items.length}</span></h2></div><div class="shelf">${sh.items.map((u) => (u.ghost ? ghostItem(u) : shelfItem(u.g))).join('')}</div></section>`).join('');
  const total = genreList.reduce((a, [, gs]) => a + gs.length, 0);
  const libBar = genreList.length ? `<div class="lib-bar">
      <div class="seg-tabs lib-view" role="tablist" aria-label="Kiểu xem">${[['shelf', 'Kệ sách'], ['list', 'Danh sách']].map(([v, l]) => `<button type="button" role="tab" data-action="lib-view" data-v="${v}" aria-selected="${view === v}" class="${view === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <button type="button" class="icon-btn sort-btn" data-action="shelf-sort" aria-label="Sắp xếp kệ" title="Sắp xếp kệ">${icon('sort', 20)}</button>
      <nav class="gchips" aria-label="Thể loại"><button type="button" data-action="lib-jump" data-g="top">Tất cả <span>${total}</span></button>${smart.map((sh, si) => `<button type="button" class="smart-chip" data-action="lib-jump" data-g="s${si}" data-smart="${esc(sh.id)}">✦ ${esc(sh.name)} <span>${sh.items.length}</span></button>`).join('')}${genreList.map(([genre, gs], gi) => `<button type="button" data-action="lib-jump" data-g="${gi}" data-name="${esc(genre)}">${esc(genre)} <span>${gs.length}</span></button>`).join('')}</nav>
    </div>` : '';

  const empty = !S.books.length && !activePaper(S.paper).length && !S.scanning && !S.libError && !S.needAuth
    ? `<div class="card empty"><p>Chưa có sách. Hãy chép file PDF, EPUB, MOBI hoặc PRC vào <strong>${esc(S.settings.rootFolder)}/&lt;Thể loại&gt;/</strong> trên Google Drive rồi kéo xuống để làm mới.</p><button type="button" class="btn" data-action="refresh">Quét lại</button></div>` : '';

  S.dlSig = dlSignature();
  app.innerHTML = `
    <div class="page">
      <header class="top">
        <div><h1>Thư viện</h1><span class="muted sm">${S.scanning ? 'Đang quét Google Drive…' : syncLine()}</span></div>
        <div class="top-actions">
          <button type="button" class="btn ghost" data-action="paper-new" aria-label="Thêm sách giấy">${icon('plus', 18)}<span>Sách giấy</span></button>
          <button type="button" class="icon-btn" data-action="refresh" aria-label="Làm mới">${icon('refresh')}</button>
          <a class="icon-btn" href="#/settings" aria-label="Cài đặt">${icon('gear')}</a>
        </div>
      </header>
      <main class="main">
        ${banners.join('')}
        <section class="card streak" aria-label="Streak đọc">
          <div class="streak-head">
            <div><span class="big tnum">${st.streak}</span> <span class="muted sm">ngày đọc liên tiếp</span></div>
            <span class="muted sm tnum">Hôm nay ${st.today} phút</span>
          </div>
          <div class="cells">${st.days.map((d) => `<i class="lv${level(d.min)}" style="--h:${tubeH(d.min)}%" title="${d.key}: ${d.min} phút"></i>`).join('')}</div>
          <div class="cells-foot muted xs"><span>14 ngày trước</span><span>Hôm nay</span></div>
        </section>
        ${contHtml}
        ${libBar}
        ${smartHtml}
        ${genreHtml}
        ${empty}
      </main>
      ${nav('lib')}
    </div>`;
}

const level = (min) => (min <= 0 ? 0 : min < 20 ? 1 : min < 40 ? 2 : 3);
// Ống streak: mức nước theo số phút (đầy ống ở 90 phút), có đọc thì luôn thấy ít nhất một vạch.
const tubeH = (min) => (min > 0 ? Math.max(12, Math.min(100, Math.round((min / 90) * 100))) : 0);

function syncLine() {
  const parts = [];
  if (S.scannedAt) parts.push(`Quét Drive ${fmtTime(S.scannedAt)}`);
  return parts.join(' · ') || 'Google Drive';
}

const groupName = (g) => (g.paper ? g.paper.title : g.paperSeries || g.series || g.items[0].title);

// ---------- Thứ tự kệ (v1.22.0) ----------
// 3 chế độ: Tự sắp xếp (theo danh sách tên thể loại anh xếp), Đọc gần đây (kệ có sách mới đọc lên đầu), Theo tên (như trước).
// Tự sắp xếp: thể loại chưa có trong danh sách (mới, hoặc thư mục vừa đổi tên) nằm cuối, theo tên; app báo một lần.
const SHELF_MODES = [['manual', 'Tự sắp xếp', 'Kéo hoặc bấm ↑↓ để xếp thứ tự'], ['recent', 'Đọc gần đây', 'Kệ có sách mới đọc tự lên đầu'], ['name', 'Theo tên', 'A → Z như trước']];
function normShelfOrder(v) {
  const mode = SHELF_MODES.some(([m]) => m === v?.mode) ? v.mode : 'name';
  return { mode, order: Array.isArray(v?.order) ? v.order.filter((x) => typeof x === 'string') : [] };
}
const byName = (a, b) => (a === 'Khác') - (b === 'Khác') || a.localeCompare(b, 'vi');
function sortShelves(list, recencyOf) {
  const { mode, order } = S.shelfOrder;
  if (mode === 'recent') return list.sort((a, b) => recencyOf(b[1]) - recencyOf(a[1]) || byName(a[0], b[0]));
  if (mode !== 'manual') return list.sort((a, b) => byName(a[0], b[0]));
  const pos = new Map(order.map((g, i) => [g, i]));
  const fresh = list.map(([g]) => g).filter((g) => !pos.has(g)).sort(byName);
  if (fresh.length && order.length && !S.scanning) {
    S.shelfOrder = { mode, order: [...order, ...fresh] };
    setPref('shelfOrder', S.shelfOrder).catch(() => {});
    setTimeout(() => toast(`Có kệ mới: ${fresh.join(', ')} – đang nằm cuối. Bấm ⇅ để xếp lại.`), 400);
  }
  const rank = (g) => (pos.has(g) ? pos.get(g) : order.length + fresh.indexOf(g));
  return list.sort((a, b) => rank(a[0]) - rank(b[0]));
}

function openShelfSort() {
  const names = [...new Set([...S.books.map((b) => b.genre), ...activePaper(S.paper).map((p) => p.genre)].filter(Boolean))];
  // Thứ tự đang hiện trên màn (dù đang ở chế độ nào) làm điểm xuất phát khi chuyển sang Tự sắp xếp.
  const shown = [...app.querySelectorAll('.gchips [data-g]:not([data-g="top"])')].map((b) => b.dataset.name).filter((n) => names.includes(n));
  let mode = S.shelfOrder.mode;
  let list = [...shown, ...names.filter((n) => !shown.includes(n)).sort(byName)];
  // v1.31.0: kệ thông minh — bật/tắt, xếp thứ tự, tạo/sửa kệ tự tạo; lưu cùng nút Lưu.
  const smartList = S.smart.list.map((x) => ({ ...x }));
  const drawSmart = () => {
    dlg.querySelector('.sm-list').innerHTML = smartList.map((x, i) => {
      const b = BUILTIN.find((o) => o.id === x.id);
      const sub = b ? b.desc : rulesText(x.rules || {});
      return `<li data-i="${i}"><label class="sm-on"><input type="checkbox" data-sm-on="${i}"${x.on ? ' checked' : ''} aria-label="Hiện kệ ${esc(shelfName(x))}"></label>
        <span class="sm-txt"><span class="ss-name">✦ ${esc(shelfName(x))}</span><span class="muted xs">${esc(sub)}</span></span>
        ${b ? '' : `<button type="button" class="icon-btn sm" data-sm-edit="${i}" aria-label="Sửa kệ ${esc(x.name)}">${icon('edit', 18)}</button>`}
        <button type="button" class="icon-btn sm" data-smv="-1" data-i="${i}" aria-label="Đưa ${esc(shelfName(x))} lên"${i === 0 ? ' disabled' : ''}>${icon('up', 18)}</button>
        <button type="button" class="icon-btn sm" data-smv="1" data-i="${i}" aria-label="Đưa ${esc(shelfName(x))} xuống"${i === smartList.length - 1 ? ' disabled' : ''}>${icon('down', 18)}</button></li>`;
    }).join('');
  };
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet shelf-sort';
  dlg.setAttribute('aria-label', 'Sắp xếp kệ');
  const draw = () => {
    dlg.querySelector('.ss-modes').innerHTML = SHELF_MODES.map(([m, l, d]) => `<button type="button" role="radio" class="opt ss-mode" data-m="${m}" aria-checked="${mode === m}"><strong>${l}</strong><span class="muted xs">${d}</span></button>`).join('');
    const ul = dlg.querySelector('.ss-list:not(.sm-list)');
    ul.hidden = mode !== 'manual';
    ul.innerHTML = list.map((g, i) => `<li data-i="${i}"><span class="ss-grip" aria-hidden="true">${icon('grip', 20)}</span><span class="ss-name">${esc(g)}</span>
      <button type="button" class="icon-btn sm" data-mv="-1" data-i="${i}" aria-label="Đưa ${esc(g)} lên"${i === 0 ? ' disabled' : ''}>${icon('up', 18)}</button>
      <button type="button" class="icon-btn sm" data-mv="1" data-i="${i}" aria-label="Đưa ${esc(g)} xuống"${i === list.length - 1 ? ' disabled' : ''}>${icon('down', 18)}</button></li>`).join('');
  };
  dlg.innerHTML = `<form class="sheet-body" method="dialog">
      <h2 class="sheet-title">Sắp xếp kệ</h2>
      <h3 class="ss-h">Kệ thông minh <span class="muted xs">· luôn nằm trên, kệ trống tự ẩn</span></h3>
      <ul class="ss-list sm-list" aria-label="Kệ thông minh"></ul>
      <button type="button" class="btn ghost sm-add" data-sm-add>${icon('plus', 18)}Tạo kệ thông minh</button>
      <h3 class="ss-h">Kệ thể loại</h3>
      <div class="opt-list ss-modes" role="radiogroup" aria-label="Cách xếp kệ"></div>
      <ul class="ss-list gl-list" aria-label="Thứ tự kệ"></ul>
      <p class="muted xs">Thứ tự dùng chung cho Kệ sách, Danh sách và thanh thể loại, đồng bộ giữa các máy. Thư mục đổi tên trên Drive được coi là kệ mới, nằm cuối.</p>
      <div class="sheet-actions"><button type="button" class="btn ghost" data-close>Huỷ</button><button type="button" class="btn primary" data-save>Lưu</button></div>
    </form>`;
  draw();
  drawSmart();
  dlg.addEventListener('change', (e) => {
    const on = e.target.closest('[data-sm-on]');
    if (on) smartList[Number(on.dataset.smOn)].on = on.checked;
  });
  dlg.addEventListener('click', async (e) => {
    const smv = e.target.closest('[data-smv]');
    if (smv) {
      const i = Number(smv.dataset.i); const j = i + Number(smv.dataset.smv);
      if (j < 0 || j >= smartList.length) return;
      [smartList[i], smartList[j]] = [smartList[j], smartList[i]];
      drawSmart();
      dlg.querySelector(`[data-smv="${smv.dataset.smv}"][data-i="${j}"]`)?.focus();
      return;
    }
    const ed = e.target.closest('[data-sm-edit]');
    if (ed) {
      const i = Number(ed.dataset.smEdit);
      openSmartEditor(smartList[i], (d) => { if (d) smartList[i] = d; else smartList.splice(i, 1); drawSmart(); });
      return;
    }
    if (e.target.closest('[data-sm-add]')) {
      openSmartEditor(null, (d) => { if (d) { smartList.push(d); drawSmart(); } });
      return;
    }
    const m = e.target.closest('.ss-mode');
    if (m) { mode = m.dataset.m; draw(); return; }
    const mv = e.target.closest('[data-mv]');
    if (mv) {
      const i = Number(mv.dataset.i); const j = i + Number(mv.dataset.mv);
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      draw();
      dlg.querySelector(`[data-mv="${mv.dataset.mv}"][data-i="${j}"]`)?.focus();
      return;
    }
    if (e.target.closest('[data-close]')) { dlg.close(); return; }
    if (e.target.closest('[data-save]')) {
      S.shelfOrder = { mode, order: mode === 'manual' ? list : S.shelfOrder.order };
      await setPref('shelfOrder', S.shelfOrder);
      S.smart = { list: smartList };
      await setPref('smartShelves', S.smart);
      dlg.close();
      renderLibrary();
      toast('Đã lưu thứ tự kệ');
    }
  });
  // Kéo thả bằng tay nắm (bổ sung cho nút ↑↓, không phải cách duy nhất).
  let drag = null;
  dlg.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.ss-grip');
    if (!grip) return;
    const li = grip.closest('li');
    drag = { from: Number(li.dataset.i), li };
    li.classList.add('dragging');
    grip.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  dlg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const items = [...dlg.querySelectorAll('.ss-list:not(.sm-list) li')];
    const over = items.find((x) => { const r = x.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; });
    if (!over || over === drag.li) return;
    const to = Number(over.dataset.i);
    const [g] = list.splice(drag.from, 1);
    list.splice(to, 0, g);
    draw();
    drag.from = to;
    drag.li = dlg.querySelector(`.ss-list:not(.sm-list) li[data-i="${to}"]`);
    drag.li.classList.add('dragging');
  });
  const end = () => { if (drag) { drag.li?.classList.remove('dragging'); drag = null; } };
  dlg.addEventListener('pointerup', end);
  dlg.addEventListener('pointercancel', end);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

// ---------- Kệ sách (v1.21.0) ----------
function libView() {
  try { return localStorage.getItem('libView') === 'list' ? 'list' : 'shelf'; } catch { return 'shelf'; }
}

// Một ô trên kệ: bìa to + vạch mực tiến độ + tên + một dòng trạng thái. Bộ nhiều tập: bìa xếp chồng, mực tính cả bộ.
function shelfItem(g) {
  const cell = (href, coverHtml, title, meta, pct, stack, attrs = '') => `<a class="shelf-item${stack ? ' stack' : ''}" href="${href}"${attrs}>
      <span class="shelf-cover">${coverHtml}</span>
      <span class="shelf-bar" style="--p:${pct}%" aria-hidden="true"></span>
      <span class="shelf-t">${esc(title)}</span><span class="shelf-m muted tnum">${meta}</span></a>`;
  const score = (key) => { const r = ratingOf(S.ratings, key); return r?.score ? ` · ${r.score}/10` : ''; };
  if (g.paper) {
    const b = g.paper; const pct = paperPct(b);
    const meta = b.status === 'done' ? `Xong${score(rKey.paperBook(b.id))}` : b.status === 'dropped' ? 'Bỏ dở' : b.page ? `Sách giấy · ${pct}%` : 'Sách giấy · chưa đọc';
    return cell(`#/paper/${encodeURIComponent(b.id)}`, paperCover(b, 'cover shelf-img'), paperTitle(b), meta, pct, false);
  }
  if (g.papers) {
    const vols = g.papers.slice().sort((a, b) => (a.volume || 0) - (b.volume || 0));
    const done = vols.filter((v) => v.status === 'done').length;
    const pct = Math.round(vols.reduce((a, v) => a + (v.status === 'done' ? 100 : paperPct(v)), 0) / vols.length);
    const cur = vols.find((v) => v.status === 'reading') || vols[vols.length - 1];
    return cell(`#/paper/${encodeURIComponent(cur.id)}`, paperCover(cur, 'cover shelf-img'), g.paperSeries, `Sách giấy · ${done}/${vols.length} tập`, pct, true);
  }
  if (g.series && g.items.length > 1) {
    const items = g.items.slice().sort((a, b) => a.vol - b.vol);
    const done = items.filter((i) => isFinished(i.id)).length;
    const pct = seriesPct(items[0]) ?? 0;
    const cur = items.find((i) => S.progress[i.id] && !isFinished(i.id)) || items.find((i) => !isFinished(i.id)) || items[0];
    const meta = done === items.length ? `Xong · ${items.length} tập${score(pdfTarget(items[0]).key)}` : `${pct}% cả bộ · ${done}/${items.length} tập`;
    return cell(`#/read/${encodeURIComponent(cur.id)}`, cover(cur, 'cover shelf-img'), g.series, meta, pct, true);
  }
  const b = g.items[0]; const p = S.progress[b.id];
  const pct = p ? (p.finished ? 100 : pctOf(p)) : 0;
  const meta = p?.finished ? `Xong${score(pdfTarget(b).key)}` : p ? `${pct}%` : 'Chưa đọc';
  return cell(`#/read/${encodeURIComponent(b.id)}`, cover(b, 'cover shelf-img'), displayTitle(b), meta, pct, false);
}

// ---------- Kệ thông minh (v1.31.0) ----------
const KIND_OF = (b) => { const f = fmtOf(b); return f === 'pdf' ? 'pdf' : f === 'cbz' ? 'cbz' : 'ebook'; };
const paperTs = (p) => p.lastReadAt || (p.page ? p.updatedAt : 0) || 0;
const paperStatus = (p) => (p.status === 'done' ? 'done' : p.status === 'dropped' ? 'dropped' : p.page ? 'reading' : 'unread');

// Đổi các nhóm đang hiện trên kệ thể loại thành "mục" cho bộ lọc, thêm sách đã chấm từ 9 điểm mà không còn trong thư viện (ghost).
function smartUnits(genreList) {
  const units = [];
  const rate = (key) => { const r = ratingOf(S.ratings, key); return { score: r?.score || 0, pending: Boolean(r?.pending && !r?.score) }; };
  for (const [genre, groups] of genreList) {
    for (const g of groups) {
      let u;
      if (g.paper) {
        const p = g.paper; const t = paperTarget(p);
        u = { key: t.key, title: t.title, kind: 'paper', status: paperStatus(p), lastTs: paperTs(p) };
      } else if (g.papers) {
        const vols = g.papers; const t = paperTarget(vols[0]);
        const st = vols.every((v) => v.status === 'done') ? 'done' : vols.some((v) => paperStatus(v) === 'reading') ? 'reading'
          : vols.every((v) => v.status === 'dropped') ? 'dropped' : vols.some((v) => v.status === 'done' || v.page) ? 'reading' : 'unread';
        u = { key: t.key, title: t.title, kind: 'paper', status: st, lastTs: Math.max(0, ...vols.map(paperTs)) };
      } else {
        const items = g.items; const t = pdfTarget(items[0]);
        const done = items.every((i) => isFinished(i.id));
        const any = items.some((i) => S.progress[i.id]);
        u = { key: t.key, title: t.title, kind: KIND_OF(items[0]), status: done ? 'done' : any ? 'reading' : 'unread',
          lastTs: Math.max(0, ...items.map((i) => S.progress[i.id]?.updatedAt || 0)) };
      }
      units.push({ ...u, ...rate(u.key), genre, g });
    }
  }
  const present = new Set(units.map((u) => u.key));
  for (const r of Object.values(S.ratings || {})) {
    if (!r || r.deleted || !r.score || present.has(r.key)) continue;
    units.push({ key: r.key, title: r.title || '(Không tên)', kind: r.source === 'paper' ? 'paper' : 'pdf', status: 'done', lastTs: r.ratedAt || 0, score: r.score, ghost: true, genre: '' });
  }
  return units;
}

// Sách đã dọn khỏi Drive: bìa mờ, không mở được; chạm thì nhắc cách đọc lại.
function ghostItem(u) {
  const label = u.title.split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
  return `<button type="button" class="shelf-item ghost" data-action="smart-ghost" data-t="${esc(u.title)}">
      <span class="shelf-cover"><span class="cover shelf-img ph"><span>${esc(label)}</span></span></span>
      <span class="shelf-bar" style="--p:100%" aria-hidden="true"></span>
      <span class="shelf-t">${esc(u.title)}</span><span class="shelf-m muted tnum">${u.score}/10 · đã dọn</span></button>`;
}

// Bảng tạo / sửa kệ tự tạo. onDone(def | null) — null = đã xoá.
function openSmartEditor(def, onDone) {
  const genres = [...new Set([...S.books.map((b) => b.genre), ...activePaper(S.paper).map((p) => p.genre)].filter(Boolean))].sort(byName);
  const r = def?.rules || {};
  const opt = (arr, cur) => arr.map(([v, l]) => `<option value="${esc(v)}"${(cur || '') === v ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet smart-edit';
  dlg.setAttribute('aria-label', def ? 'Sửa kệ thông minh' : 'Tạo kệ thông minh');
  dlg.innerHTML = `<form class="sheet-body" method="dialog">
      <h2 class="sheet-title">${def ? 'Sửa kệ thông minh' : 'Tạo kệ thông minh'}</h2>
      <label for="sm-name">Tên kệ</label><input id="sm-name" maxlength="40" required value="${esc(def?.name || '')}" placeholder="Ví dụ: Kiếm hiệp đọc dở">
      <p class="muted xs">Sách phải thoả <strong>tất cả</strong> điều kiện đã chọn.</p>
      <label for="sm-genre">Thể loại</label><select id="sm-genre">${opt([['', 'Mọi thể loại'], ...genres.map((g) => [g, g])], r.genre)}</select>
      <label for="sm-kind">Loại sách</label><select id="sm-kind">${opt(KINDS, r.kind)}</select>
      <label for="sm-status">Trạng thái</label><select id="sm-status">${opt(STATUSES, r.status)}</select>
      <label for="sm-score">Điểm tối thiểu</label><select id="sm-score">${opt([['', 'Không lọc theo điểm'], ...[10, 9, 8, 7, 6, 5].map((n) => [String(n), `Từ ${n} điểm`])], r.minScore ? String(r.minScore) : '')}</select>
      <label for="sm-idle">Lâu chưa mở</label><select id="sm-idle">${opt([['', 'Không lọc'], ...[7, 14, 30, 60, 90, 180].map((n) => [String(n), `Hơn ${n} ngày chưa mở`])], r.idleDays ? String(r.idleDays) : '')}</select>
      <div class="sheet-actions">${def ? '<button type="button" class="btn ghost danger" data-del>Xoá kệ</button><span style="flex:1"></span>' : ''}<button type="button" class="btn ghost" data-close>Huỷ</button><button type="button" class="btn primary" data-ok>${def ? 'Lưu' : 'Tạo'}</button></div>
    </form>`;
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { dlg.close(); return; }
    if (e.target.closest('[data-del]')) { dlg.close(); onDone(null); return; }
    if (e.target.closest('[data-ok]')) {
      const name = dlg.querySelector('#sm-name').value.trim();
      if (!name) { dlg.querySelector('#sm-name').focus(); toast('Hãy đặt tên kệ'); return; }
      const v = (id) => dlg.querySelector(id).value;
      const rules = normRules({ genre: v('#sm-genre'), kind: v('#sm-kind'), status: v('#sm-status'), minScore: v('#sm-score'), idleDays: v('#sm-idle') });
      dlg.close();
      onDone({ id: def?.id || newShelfId(), on: def ? def.on : true, name: name.slice(0, 40), rules });
    }
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function paperContinueCard(b) {
  const pct = paperPct(b);
  return `<section aria-label="Đọc tiếp"><h2 class="h2">Đọc tiếp</h2>
    <div class="card cont vessel flat" style="--p:${pct}%">${vesselPct(pct, false)}
      <a href="#/paper/${encodeURIComponent(b.id)}" class="cont-link" aria-label="${esc(paperTitle(b))}">${paperCover(b, 'cover lg')}</a>
      <div class="cont-body">
        <strong class="t">${esc(paperTitle(b))}</strong>
        <span class="muted sm tnum">Trang ${b.page || 0} / ${b.totalPages} · ${pct}% · ${esc(b.genre)}</span>
        ${bar(pct)}
        <div class="row-end"><span class="pill">Sách giấy</span><button type="button" class="btn primary" data-action="paper-log" data-id="${esc(b.id)}">Ghi lần đọc</button></div>
      </div></div></section>`;
}
function seriesCard(g) {
  const items = g.items.sort((a, b) => a.vol - b.vol);
  const done = items.filter((i) => isFinished(i.id)).length;
  const key = `${items[0].genre}/${g.series}`;
  const open = S.expanded.has(key);
  const segs = items.map((i) => {
    const p = S.progress[i.id];
    const cls = p?.finished ? 'done' : p ? 'cur' : '';
    return `<i class="${cls}" title="Tập ${i.vol}"></i>`;
  }).join('');
  const current = items.find((i) => S.progress[i.id] && !isFinished(i.id)) || items.find((i) => !isFinished(i.id));
  return `<div class="card series">
    <button type="button" class="series-head" data-action="toggle" data-key="${esc(key)}" aria-expanded="${open}">
      <span class="t">${esc(g.series)}</span>${ratePill(pdfTarget(items[0]).key)}
      <span class="muted sm tnum">${done} / ${items.length} tập xong · ${seriesPct(items[0]) ?? 0}% cả bộ</span>
      ${icon('chevron', 18)}
    </button>
    <div class="segs" style="grid-template-columns:repeat(${items.length},minmax(0,1fr))">${segs}</div>
    ${current && !open ? `<div class="row-end"><span class="muted sm">Tiếp theo: Tập ${current.vol}</span><span class="badges">${dlBadge(current, false)}</span><a class="btn ghost sm" href="#/read/${encodeURIComponent(current.id)}">Đọc</a></div>` : ''}
    ${open ? `<div class="vols">${items.map((i) => bookRow(i, true)).join('')}</div>${seriesRateRow('pdf', items[0].id, pdfTarget(items[0]).key)}` : ''}
  </div>`;
}

function bookRow(b, inSeries) {
  const p = S.progress[b.id];
  const pct = p ? pctOf(p) : 0;
  return `<div class="row">
    <a class="row-link" href="#/read/${encodeURIComponent(b.id)}">
      ${cover(b, 'cover sm')}
      <span class="row-text"><span class="t">${esc(inSeries ? `Tập ${b.vol}` : b.title)}</span>
      <span class="muted sm tnum">${esc(progressText(b))} · ${fmtMB(b.size)}${fmtOf(b) !== 'pdf' ? ` · ${fmtOf(b).toUpperCase()}` : ''}</span>
      ${p && !p.finished ? bar(pct) : ''}</span>
    </a>
    <span class="badges">${inSeries ? '' : rateBadge('pdf', b.id, pdfTarget(b).key, Boolean(p?.finished))}${dlBadge(b, false)}</span>
  </div>`;
}

function nav(active) {
  const item = (key, href, ic, label) => `<a href="${href}" class="${active === key ? 'on' : ''}" ${active === key ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`;
  const notesHref = S.notesSeg === 'hl' ? '#/hl' : '#/articles';
  return `<nav class="nav" aria-label="Điều hướng chính">${item('lib', '#/', 'library', 'Thư viện')}${item('art', notesHref, 'article', 'Ghi chép')}${item('stats', '#/stats', 'stats', 'Thống kê')}</nav>`;
}

function renderWelcome() {
  app.innerHTML = `
    <div class="page welcome">
      <main class="main center">
        <h1>Đọc sách</h1>
        <p class="muted">Đọc PDF, EPUB, MOBI, PRC từ Google Drive, đọc được offline, theo dõi thói quen đọc.</p>
        <button type="button" class="btn primary lg" data-action="signin">Đăng nhập Google</button>
        <p class="muted xs">Lần đầu, Google có thể báo “Google chưa xác minh ứng dụng này”. Bấm <strong>Nâng cao → Tiếp tục</strong>, vì đây là app riêng của bạn.</p>
        ${netType() === 'offline' ? '<p class="banner">Đang offline – cần mạng để đăng nhập lần đầu.</p>' : ''}
      </main>
    </div>`;
}

function renderPlaceholder(which) {
  const sessions = S.sessions.filter((s) => s.activeSec >= CONFIG.minSessionSec).length;
  const body = `<h1>Thống kê</h1><div class="card"><p><strong>Thống kê chi tiết sẽ có ở giai đoạn P2</strong> (heatmap, phút đọc theo thể loại và theo bộ).</p><p class="muted">App đã bắt đầu ghi phiên đọc từ bây giờ, hiện có <span class="tnum">${sessions}</span> phiên hợp lệ, nên khi lên P2 sẽ có sẵn dữ liệu.</p></div>`;
  app.innerHTML = `<div class="page"><main class="main">${body}</main>${nav(which)}</div>`;
}

export { dlState, dlBadge, offlineBadge, cover, progressText, seriesPct, vesselPct, bar, continueBook, renderLibrary, level, tubeH, syncLine, groupName, SHELF_MODES, normShelfOrder, byName, sortShelves, openShelfSort, libView, shelfItem, paperContinueCard, seriesCard, bookRow, nav, renderWelcome, renderPlaceholder };
