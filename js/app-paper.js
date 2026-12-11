// Sách giấy: thẻ, trang chi tiết, sửa thông tin, ghi lần đọc (tách từ app.js, v1.28.0).
import { db } from './db.js';
import * as auth from './auth.js';
import { netType } from './storage.js';
import { scheduleSync } from './sync.js';
import { esc, icon, toast } from './ui.js';
import { highlightsOf } from './highlights.js';
import { savePaperBook, activePaper, newPaperId, paperTitle, shrinkImage, readCoverText, saveCover, fetchCover } from './paper.js';
import { ratingOf, rKey } from './ratings.js';
import { cover, bar } from './app-library.js';
import { info } from './app-model.js';
import { hlCardHtml } from './app-notes.js';
import { paperTarget, ratePill, rateBadge, seriesRateRow, rateCard, promptPaperFinished } from './app-ratings.js';
import { app, S } from './app-state.js';
import { renderView } from './app.js';

// ---------------- Sách giấy ----------------
const PAPER_STATUS = { reading: 'Đang đọc', done: 'Đã đọc xong', dropped: 'Bỏ dở' };
const paperPct = (b) => (b.totalPages ? Math.min(100, Math.round(((b.page || 0) / b.totalPages) * 100)) : 0);

function paperCover(b, cls) {
  const local = S.covers.get(b.id);
  if (local) return `<img class="${cls}" src="${local}" alt="" loading="lazy">`;
  if (b.coverFileId && !S.coverLoading?.has(b.id)) loadPaperCover(b);
  if (b.cover && netType() !== 'offline') return `<span class="${cls} ph"><img src="${esc(b.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback><span>${icon('book', 18)}</span></span>`;
  return `<span class="${cls} ph"><span>${icon('book', 18)}</span></span>`;
}

// Ảnh bìa chụp trên máy khác: tải từ thư mục ẩn của Drive về một lần rồi lưu lại.
async function loadPaperCover(b) {
  S.coverLoading ||= new Set();
  if (netType() === 'offline' || !(await auth.getToken())) return;
  S.coverLoading.add(b.id);
  try {
    const blob = await fetchCover(b.id, b.coverFileId);
    S.covers.set(b.id, URL.createObjectURL(blob));
    if (!S.reader) renderView();
  } catch { /* để lần sau */ }
}

// Bìa chụp lúc offline: tải lên Drive khi có mạng.
async function uploadPendingCovers() {
  if (netType() === 'offline' || !(await auth.getToken())) return;
  for (const b of activePaper(S.paper)) {
    if (b.coverFileId || !b.hasCover) continue;
    const blob = await db.get('covers', b.id);
    if (!blob) continue;
    const fid = await saveCover(b.id, blob);
    if (fid) S.paper[b.id] = await savePaperBook({ ...S.paper[b.id], coverFileId: fid });
  }
}

function paperSeriesCard(g) {
  const vols = g.papers.slice().sort((a, b) => (a.volume || 0) - (b.volume || 0));
  const done = vols.filter((v) => v.status === 'done').length;
  const key = `paper/${vols[0].genre}/${g.paperSeries}`;
  const open = S.expanded.has(key);
  const cur = vols.filter((v) => v.status === 'reading' && v.page).sort((a, b) => pts(b) - pts(a))[0]
    || vols.find((v) => v.status === 'reading');
  return `<div class="card series">
    <button type="button" class="series-head" data-action="toggle" data-key="${esc(key)}" aria-expanded="${open}">
      <span class="t">${esc(g.paperSeries)}</span>${ratePill(rKey.paperSeries(g.paperSeries))}<span class="pill">Sách giấy</span>
      <span class="muted sm tnum">${done} / ${vols.length} tập xong</span>
      ${icon('chevron', 18)}
    </button>
    <div class="segs" style="grid-template-columns:repeat(${vols.length},minmax(0,1fr))">${vols.map((v) => `<i class="${v.status === 'done' ? 'done' : v.status === 'reading' && v.page ? 'cur' : ''}" title="Tập ${v.volume || '?'}"></i>`).join('')}</div>
    ${!open && cur ? `<div class="row-end"><span class="muted sm">${cur.page ? `Đang đọc: Tập ${cur.volume || '?'} · trang ${cur.page}/${cur.totalPages}` : `Tiếp theo: Tập ${cur.volume || '?'}`}</span><a class="btn ghost sm" href="#/paper/${encodeURIComponent(cur.id)}">Mở</a></div>` : ''}
    ${open ? `<div class="vols">${vols.map((v) => paperRow(v, true)).join('')}</div>${seriesRateRow('paper', vols[0].id, rKey.paperSeries(g.paperSeries))}` : ''}
  </div>`;
}
const pts = (p) => p.lastReadAt || p.updatedAt || 0;

function paperRow(b, inSeries) {
  const pct = paperPct(b);
  const st = b.status === 'reading' ? (b.page ? `Trang ${b.page} / ${b.totalPages} · ${pct}%` : `Chưa đọc · ${b.totalPages} trang`) : PAPER_STATUS[b.status];
  return `<div class="row">
    <a class="row-link" href="#/paper/${encodeURIComponent(b.id)}">
      ${paperCover(b, 'cover sm')}
      <span class="row-text"><span class="t">${esc(inSeries ? `Tập ${b.volume || '?'}` : paperTitle(b))}</span>
      <span class="muted sm tnum">${esc(st)}${b.author && !inSeries ? ` · ${esc(b.author)}` : ''}</span>
      ${b.status === 'reading' && b.page ? bar(pct) : ''}</span>
    </a>
    ${inSeries ? '' : `<span class="badges">${rateBadge('paper', b.id, paperTarget(b).key, b.status === 'done')}<span class="pill">Sách giấy</span></span>`}
  </div>`;
}


const paperLogs = (id) => S.sessions.filter((s) => s.bookId === id && s.kind === 'paper' && !s.deleted).sort((a, b) => b.end - a.end);

// Tốc độ tham chiếu = lần đọc GẦN NHẤT có số phút nhập tay (lần tự tính không làm tham chiếu).
// Cuốn này chưa có thì lấy theo các tập khác cùng bộ (truyện nhiều tập).
const isManualLog = (s) => !s.estMin && s.pages > 0 && s.activeSec > 0;
function paperPace(b) {
  const pick = (logs) => logs.filter(isManualLog).sort((x, y) => y.end - x.end || (y.rev || 0) - (x.rev || 0))[0];
  let ref = pick(paperLogs(b.id));
  let scope = 'book';
  if (!ref && b.series) {
    ref = pick(S.sessions.filter((s) => s.kind === 'paper' && !s.deleted && s.series === b.series && s.bookId !== b.id));
    scope = 'series';
  }
  return ref ? { secPerPage: ref.activeSec / ref.pages, ref, scope } : null;
}
const fmtPace = (secPerPage) => `${(secPerPage / 60).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} phút/trang`;

function toDateInput(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Ngày chọn + giờ hiện tại (để thứ tự các lần đọc trong ngày vẫn đúng).
function fromDateInput(v) {
  const [y, m, d] = v.split('-').map(Number);
  const now = new Date();
  const t = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds());
  return Math.min(+t, Date.now());
}
const fmtDay = (ts) => new Date(ts).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });

function renderPaperDetail(id) {
  const b = S.paper[id];
  if (!b || b.deleted) { location.hash = '#/'; return; }
  const pct = paperPct(b);
  const logs = paperLogs(id);
  const totalMin = Math.round(logs.reduce((a, s) => a + s.activeSec, 0) / 60);
  const quotes = highlightsOf(S.highlights, id).sort((a, b) => (a.page || 0) - (b.page || 0));
  app.innerHTML = `
    <div class="page">
      <header class="top"><div class="top-left"><a class="icon-btn" href="#/" aria-label="Về thư viện">${icon('back')}</a><span class="pill">Sách giấy</span></div>
        <button type="button" class="icon-btn" data-action="paper-edit" data-id="${esc(id)}" aria-label="Sửa thông tin sách">${icon('edit')}</button></header>
      <main class="main">
        <section class="card cont">
          ${paperCover(b, 'cover lg')}
          <div class="cont-body">
            <h1 class="pb-title">${esc(paperTitle(b))}</h1>
            <span class="muted sm">${esc(b.author || 'Chưa có tác giả')} · ${esc(b.genre)} · ${b.totalPages} trang</span>
            ${b.translator || b.publisher ? `<span class="muted xs">${[b.translator ? `${esc(b.translator)} dịch` : '', esc(b.publisher || '')].filter(Boolean).join(' · ')}</span>` : ''}
            <span class="sm"><strong>${PAPER_STATUS[b.status]}</strong> · <span class="tnum">trang ${b.page || 0} / ${b.totalPages} · ${pct}%</span></span>
            ${bar(pct)}
          </div>
        </section>
        ${rateCard(b)}
        <section class="card pb-facts">
          <div><span class="muted xs">Bắt đầu</span><strong class="tnum">${fmtDay(b.startedAt)}</strong></div>
          <div><span class="muted xs">Đọc xong</span><strong class="tnum">${b.finishedAt ? fmtDay(b.finishedAt) : '—'}</strong></div>
          <div><span class="muted xs">Tổng thời gian</span><strong class="tnum">${totalMin >= 60 ? `${(totalMin / 60).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giờ` : `${totalMin} phút`}</strong></div>
          <div><span class="muted xs">Số lần đọc</span><strong class="tnum">${logs.length}</strong></div>
        </section>
        <div class="pb-actions">
          <button type="button" class="btn primary" data-action="paper-log" data-id="${esc(id)}">Ghi lần đọc</button>
          ${ratingOf(S.ratings, paperTarget(b).key)?.score ? '' : `<button type="button" class="btn ghost" data-action="rate" data-src="paper" data-id="${esc(id)}">${b.series ? 'Đánh giá bộ' : 'Đánh giá'}</button>`}
          ${b.series ? `<button type="button" class="btn ghost" data-action="paper-next-vol" data-id="${esc(id)}">${icon('plus', 18)}Thêm tập ${(b.volume || 0) + 1}</button>` : ''}
          ${b.status === 'dropped'
    ? `<button type="button" class="btn ghost" data-action="paper-status" data-id="${esc(id)}" data-status="reading">Đọc tiếp</button>`
    : b.status === 'reading' ? `<button type="button" class="btn ghost" data-action="paper-status" data-id="${esc(id)}" data-status="dropped">Bỏ dở</button>` : ''}
        </div>
        <section class="quotes" aria-label="Đoạn tâm đắc">
          <div class="sec-head"><h2 class="h2">Đoạn tâm đắc</h2>
            <label class="btn ghost sm">${icon('plus', 18)}Thêm từ ảnh<input type="file" accept="image/*" multiple class="visually-hidden" data-quote-photos="${esc(id)}"></label></div>
          ${quotes.length ? quotes.map((h) => hlCardHtml(h, false)).join('') : '<p class="muted sm">Chụp các trang có đoạn anh tâm đắc (chụp nhiều rồi thêm một lần cũng được). App đọc chữ, anh chạm câu đầu – câu cuối để giữ đúng đoạn. Đã gạch chân hoặc tô bút thì app tự lấy phần đó.</p>'}
        </section>
        <section aria-label="Các lần đọc"><h2 class="h2">Các lần đọc</h2>
          ${logs.length ? `<div class="card log-list">${logs.map((s) => `
            <div class="log">
              <div><strong class="tnum">${fmtDay(s.end)}</strong>
                <span class="muted sm tnum">Trang ${s.fromPage || 0} → ${s.toPage} (+${s.pages} trang) · ${s.estMin ? `≈${Math.round(s.activeSec / 60)} phút (tự tính)` : `${Math.round(s.activeSec / 60)} phút`}</span></div>
              <button type="button" class="icon-btn sm" data-action="paper-log-del" data-id="${esc(s.id)}" aria-label="Xoá lần đọc ngày ${fmtDay(s.end)}">${icon('trash', 18)}</button>
            </div>`).join('')}</div>` : '<p class="muted sm">Chưa có lần đọc nào. Đọc xong một buổi thì bấm “Ghi lần đọc”.</p>'}
        </section>
        <button type="button" class="btn ghost danger" data-action="paper-del" data-id="${esc(id)}">Xoá sách này</button>
      </main>
    </div>`;
}

// Tính lại trang hiện tại & trạng thái từ các lần đọc còn lại (sau khi xoá một lần đọc).
async function recomputePaper(id) {
  const b = S.paper[id];
  if (!b) return;
  const logs = paperLogs(id);
  const latest = logs[0];
  b.page = latest ? latest.toPage : 0;
  b.lastReadAt = latest ? latest.end : null;
  if (b.page >= b.totalPages) { b.status = 'done'; b.finishedAt = b.finishedAt || latest.end; }
  else if (b.status === 'done') { b.status = 'reading'; b.finishedAt = null; }
  S.paper[id] = await savePaperBook(b);
}

function allGenres() {
  return [...new Set([...S.books.map((b) => b.genre), ...activePaper(S.paper).map((b) => b.genre)])].filter(Boolean).sort((a, b) => a.localeCompare(b, 'vi'));
}

// rec: sách đang sửa; preset: điền sẵn khi thêm tập mới của một bộ.
function openPaperEditor(rec, preset) {
  const isNew = !rec;
  const b = rec || {
    title: '', series: '', volume: '', author: '', translator: '', publisher: '',
    genre: allGenres()[0] || '', totalPages: '', status: 'reading', page: 0, startedAt: Date.now(), ...(preset || {}),
  };
  const genres = allGenres();
  if (b.genre && !genres.includes(b.genre)) genres.unshift(b.genre);
  let coverBlob = null;
  document.querySelector('dialog.sheet')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet';
  dlg.setAttribute('aria-label', isNew ? 'Thêm sách giấy' : 'Sửa sách giấy');
  const curCover = S.covers.get(b.id || '') || '';
  dlg.innerHTML = `
    <form class="sheet-body" novalidate>
      <h2 class="sheet-title">${isNew ? 'Thêm sách giấy' : 'Sửa thông tin sách'}</h2>
      <div class="cover-pick">
        <span class="cover lg ph pb-prev">${curCover ? `<img src="${curCover}" alt="">` : icon('book', 22)}</span>
        <div class="cover-pick-body">
          <label class="btn ghost" for="pb-photo">${icon('scan', 18)}${curCover ? 'Chụp lại bìa' : 'Chụp / chọn ảnh bìa'}</label>
          <input id="pb-photo" type="file" accept="image/*" class="visually-hidden">
          <p class="muted xs pb-hint" role="status">App đọc tên sách, tác giả, số tập từ ảnh bìa. Số trang anh nhập tay.</p>
        </div>
      </div>
      <label for="pb-title">Tên sách *</label>
      <input id="pb-title" type="text" value="${esc(b.title)}" autocomplete="off">
      <div class="two-col">
        <div><label for="pb-series">Tên bộ (truyện nhiều tập)</label>
          <input id="pb-series" type="text" value="${esc(b.series || '')}" autocomplete="off" list="pb-series-list">
          <datalist id="pb-series-list">${[...new Set(activePaper(S.paper).map((x) => x.series).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
        <div><label for="pb-vol">Tập số</label>
          <input id="pb-vol" type="number" inputmode="numeric" min="1" value="${esc(b.volume || '')}"></div>
      </div>
      <label for="pb-author">Tác giả</label>
      <input id="pb-author" type="text" value="${esc(b.author || '')}" autocomplete="off">
      <div class="two-col">
        <div><label for="pb-trans">Người dịch</label>
          <input id="pb-trans" type="text" value="${esc(b.translator || '')}" autocomplete="off"></div>
        <div><label for="pb-pub">Nhà xuất bản</label>
          <input id="pb-pub" type="text" value="${esc(b.publisher || '')}" autocomplete="off"></div>
      </div>
      <label for="pb-genre">Thể loại *</label>
      <select id="pb-genre">
        ${genres.map((g) => `<option ${g === b.genre ? 'selected' : ''}>${esc(g)}</option>`).join('')}
        <option value="__new" ${genres.length ? '' : 'selected'}>+ Thể loại mới…</option>
      </select>
      <input id="pb-genre-new" type="text" placeholder="Tên thể loại mới" autocomplete="off" ${genres.length ? 'hidden' : ''}>
      <label for="pb-pages">Tổng số trang *</label>
      <input id="pb-pages" type="number" inputmode="numeric" min="1" value="${esc(b.totalPages)}">
      <label for="pb-start">Ngày bắt đầu</label>
      <input id="pb-start" type="date" value="${toDateInput(b.startedAt)}" max="${toDateInput(Date.now())}">
      ${isNew ? '' : `
      <label for="pb-status">Trạng thái</label>
      <select id="pb-status">${Object.entries(PAPER_STATUS).map(([k, v]) => `<option value="${k}" ${k === b.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label for="pb-end">Ngày đọc xong</label>
      <input id="pb-end" type="date" value="${b.finishedAt ? toDateInput(b.finishedAt) : ''}" max="${toDateInput(Date.now())}">`}
      <p class="form-err" role="alert"></p>
      <div class="sheet-actions">
        <button type="button" class="btn ghost" data-x="cancel">Huỷ</button>
        <button type="submit" class="btn primary">Lưu</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const $ = (q) => dlg.querySelector(q);
  const hint = $('.pb-hint');

  // Truyện nhiều tập: lấy sẵn số trang, tác giả, thể loại từ tập gần nhất của cùng bộ.
  const fillFromSeries = () => {
    const name = $('#pb-series').value.trim();
    if (!name) return;
    const prev = activePaper(S.paper).filter((x) => x.series === name && x.id !== b.id).sort((x, y) => (y.volume || 0) - (x.volume || 0))[0];
    if (!prev) return;
    if (!$('#pb-pages').value) $('#pb-pages').value = prev.totalPages;
    if (!$('#pb-author').value) $('#pb-author').value = prev.author || '';
    if (!$('#pb-trans').value) $('#pb-trans').value = prev.translator || '';
    if (!$('#pb-pub').value) $('#pb-pub').value = prev.publisher || '';
    if (!$('#pb-vol').value && prev.volume) $('#pb-vol').value = prev.volume + 1;
    if ([...$('#pb-genre').options].some((o) => o.value === prev.genre)) { $('#pb-genre').value = prev.genre; $('#pb-genre-new').hidden = true; }
  };
  $('#pb-series').addEventListener('change', fillFromSeries);

  $('#pb-photo').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      coverBlob = await shrinkImage(file, 480, 0.8);
      $('.pb-prev').innerHTML = `<img src="${URL.createObjectURL(coverBlob)}" alt="">`;
    } catch { hint.textContent = 'Không đọc được ảnh này, thử ảnh khác.'; return; }
    if (netType() === 'offline') { hint.textContent = 'Đang offline: đã lưu ảnh bìa, anh nhập thông tin bằng tay.'; return; }
    const t0 = Date.now();
    hint.textContent = 'Đang đọc ảnh bìa…';
    const tick = setInterval(() => { hint.textContent = `Đang đọc ảnh bìa… ${Math.round((Date.now() - t0) / 1000)} giây`; }, 1000);
    try {
      const big = await shrinkImage(file, 1024, 0.8);
      const info = await readCoverText(S.settings.geminiKey, big).finally(() => clearInterval(tick));
      const set = (sel, v) => { if (v != null && v !== '') $(sel).value = v; };
      set('#pb-title', info.title);
      set('#pb-series', info.series || (info.volume ? info.title : ''));
      set('#pb-vol', info.volume);
      set('#pb-author', info.author);
      set('#pb-trans', info.translator);
      set('#pb-pub', info.publisher);
      fillFromSeries();
      const secs = Math.round((Date.now() - t0) / 1000);
      hint.textContent = info.title ? `Đã điền từ ảnh bìa sau ${secs} giây. Kiểm tra lại và nhập số trang.` : 'Không đọc được chữ trên bìa, anh nhập tay giúp em.';
      console.info('Đọc bìa bằng', info._model, 'sau', secs, 'giây');
    } catch (err) { clearInterval(tick); hint.textContent = err.message; }
  });
  $('#pb-genre').addEventListener('change', () => { $('#pb-genre-new').hidden = $('#pb-genre').value !== '__new'; });
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-x="cancel"]')) dlg.close(); });
  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.form-err');
    const title = $('#pb-title').value.trim();
    const genre = $('#pb-genre').value === '__new' ? $('#pb-genre-new').value.trim() : $('#pb-genre').value;
    const totalPages = parseInt($('#pb-pages').value, 10);
    const volume = parseInt($('#pb-vol').value, 10) || null;
    const series = $('#pb-series').value.trim() || null;
    if (!title) { err.textContent = 'Nhập tên sách.'; return; }
    if (!genre) { err.textContent = 'Chọn hoặc nhập thể loại.'; return; }
    if (!(totalPages > 0)) { err.textContent = 'Nhập tổng số trang (số lớn hơn 0).'; return; }
    if (series && !volume) { err.textContent = 'Truyện nhiều tập: nhập số tập.'; return; }
    const next = {
      ...b,
      id: b.id || newPaperId(),
      title, series, volume, genre, totalPages,
      author: $('#pb-author').value.trim(),
      translator: $('#pb-trans').value.trim(),
      publisher: $('#pb-pub').value.trim(),
      startedAt: $('#pb-start').value ? fromDateInput($('#pb-start').value) : b.startedAt,
    };
    delete next.isbn;
    const becameDone = !isNew && b.status !== 'done' && $('#pb-status').value === 'done';
    if (!isNew) {
      next.status = $('#pb-status').value;
      const endV = $('#pb-end').value;
      next.finishedAt = next.status === 'done' ? (endV ? fromDateInput(endV) : (b.finishedAt || Date.now())) : null;
      if (next.status === 'done' && (next.page || 0) < totalPages) next.page = totalPages;
    }
    if (coverBlob) {
      next.hasCover = true;
      next.coverFileId = null;
      S.covers.set(next.id, URL.createObjectURL(coverBlob));
    }
    S.paper[next.id] = await savePaperBook(next);
    dlg.close();
    toast(isNew ? 'Đã thêm sách giấy' : 'Đã lưu');
    if (isNew) location.hash = `#/paper/${encodeURIComponent(next.id)}`; else renderView();
    if (becameDone) promptPaperFinished(S.paper[next.id]);
    if (coverBlob) {
      const fid = await saveCover(next.id, coverBlob);
      if (fid) S.paper[next.id] = await savePaperBook({ ...S.paper[next.id], coverFileId: fid });
    }
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

function openLogDialog(id) {
  const b = S.paper[id];
  if (!b) return;
  document.querySelector('dialog.sheet')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet';
  dlg.setAttribute('aria-label', 'Ghi lần đọc');
  const pace = paperPace(b);
  const fromPage = b.page || 0;
  const estimate = (toPage) => (pace && toPage > fromPage ? Math.min(720, Math.max(1, Math.round(((toPage - fromPage) * pace.secPerPage) / 60))) : null);
  dlg.innerHTML = `
    <form class="sheet-body" novalidate>
      <h2 class="sheet-title">Ghi lần đọc</h2>
      <p class="muted sm">${esc(b.title)} · đang ở trang <span class="tnum">${fromPage} / ${b.totalPages}</span></p>
      <label for="lg-page">Đọc đến trang *</label>
      <input id="lg-page" type="number" inputmode="numeric" min="1" max="${b.totalPages}" autocomplete="off">
      <label for="lg-min">Thời gian đọc (phút)${pace ? '' : ' *'}</label>
      <input id="lg-min" type="number" inputmode="numeric" min="1" max="720" autocomplete="off" ${pace ? 'placeholder="Để trống: app tự tính"' : ''}>
      ${pace ? `<p class="muted xs lg-hint tnum" aria-live="polite"></p>` : ''}
      <label for="lg-date">Ngày đọc</label>
      <input id="lg-date" type="date" value="${toDateInput(Date.now())}" max="${toDateInput(Date.now())}">
      <p class="form-err" role="alert"></p>
      <div class="sheet-actions">
        <button type="button" class="btn ghost" data-x="cancel">Huỷ</button>
        <button type="submit" class="btn primary">Lưu</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const $ = (q) => dlg.querySelector(q);
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-x="cancel"]')) dlg.close(); });
  const refText = pace ? `${fmtPace(pace.secPerPage)}, theo lần ghi ${fmtDay(pace.ref.end)}${pace.scope === 'series' ? ` (tập ${pace.ref.vol})` : ''}` : '';
  const updateHint = () => {
    if (!pace) return;
    const est = estimate(parseInt($('#lg-page').value, 10));
    const typed = $('#lg-min').value.trim();
    $('.lg-hint').textContent = typed
      ? 'Số phút anh nhập sẽ thành tốc độ tham chiếu mới.'
      : est ? `Tự tính ≈ ${est} phút · tốc độ ${refText}` : `Tốc độ ${refText}. Nhập trang để app tự tính số phút.`;
  };
  $('#lg-page').addEventListener('input', updateHint);
  $('#lg-min').addEventListener('input', updateHint);
  updateHint();
  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.form-err');
    const toPage = parseInt($('#lg-page').value, 10);
    const typed = $('#lg-min').value.trim();
    if (!(toPage >= 1 && toPage <= b.totalPages)) { err.textContent = `Trang phải từ 1 đến ${b.totalPages}.`; return; }
    let minutes = parseInt(typed, 10);
    let estMin = false;
    if (!typed) {
      minutes = estimate(toPage);
      estMin = true;
      if (!minutes) {
        err.textContent = pace ? 'Trang mới không lớn hơn trang hiện tại nên không tự tính được – nhập số phút.' : 'Lần đầu ghi cuốn này: nhập số phút để app biết tốc độ đọc của anh.';
        return;
      }
    }
    if (!(minutes >= 1 && minutes <= 720)) { err.textContent = 'Nhập số phút đọc (1–720).'; return; }
    const end = $('#lg-date').value ? fromDateInput($('#lg-date').value) : Date.now();
    const rec = {
      id: crypto.randomUUID(), kind: 'paper', bookId: b.id, title: paperTitle(b), genre: b.genre, series: b.series || null, vol: b.volume || null,
      start: end - minutes * 60_000, end, rev: Date.now(), activeSec: minutes * 60,
      pages: Math.max(0, toPage - fromPage), fromPage, toPage, device: 'Sách giấy',
      ...(estMin ? { estMin: true } : {}),
    };
    await db.set('sessions', null, rec);
    S.sessions.push(rec);
    const wasDone = b.status === 'done';
    b.page = toPage;
    b.lastReadAt = Math.max(b.lastReadAt || 0, end);
    if (toPage >= b.totalPages) { b.status = 'done'; b.finishedAt = b.finishedAt || end; }
    else { b.status = 'reading'; b.finishedAt = null; }
    S.paper[id] = await savePaperBook(b);
    scheduleSync(5000);
    dlg.close();
    toast(b.status === 'done' ? 'Đã ghi – đã đọc xong cuốn này' : `Đã ghi +${rec.pages} trang, ${estMin ? `≈${minutes} phút (tự tính)` : `${minutes} phút`}`);
    renderView();
    if (!wasDone && b.status === 'done') promptPaperFinished(b);
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  $('#lg-page').focus();
}

export { PAPER_STATUS, paperPct, paperCover, loadPaperCover, uploadPendingCovers, paperSeriesCard, pts, paperRow, paperLogs, isManualLog, paperPace, fmtPace, toDateInput, fromDateInput, fmtDay, renderPaperDetail, recomputePaper, allGenres, openPaperEditor, openLogDialog };
