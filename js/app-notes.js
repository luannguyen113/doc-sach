// Màn Ghi chép: Bài viết, Podcast, Highlight, Đoạn tâm đắc sách giấy (tách từ app.js, v1.28.0).
import { netType } from './storage.js';
import { scheduleSync } from './sync.js';
import { esc, icon, toast } from './ui.js';
import { loadArticles, upsertArticle, activeList, tagCounts, extractUrl, cleanUrl, titleFromUrl, normTag, isPodcastUrl, isPodcast, showNames, splitShared, linkTime, parseClock, fmtClock, saveQuote, deleteQuote, restoreQuote, allQuotes, shareText } from './articles.js';
import { spotifyOembed, readPodcastPage } from './podcast.js';
import { loadHighlights, saveHighlight, deleteHighlight, restoreHighlight, activeHighlights, groupByBook } from './highlights.js';
import { paperTitle, shrinkImage, readPageText, splitSentences } from './paper.js';
import { cover, nav } from './app-library.js';
import { bookById, info, displayTitle } from './app-model.js';
import { app, S } from './app-state.js';
import { route, renderView } from './app.js';

// ---------------- Màn Bài viết ----------------
// Nhận link được chia sẻ từ app khác (Web Share Target): ./?title=…&text=…&url=…
function readShareParams() {
  const q = new URLSearchParams(location.search);
  if (!q.has('url') && !q.has('text') && !q.has('title')) return null;
  const raw = q.get('url') || extractUrl(q.get('text')) || extractUrl(q.get('title'));
  history.replaceState(null, '', `${location.pathname}#/articles`);
  S.route = '#/articles';
  if (!raw) { setTimeout(() => toast('Không tìm thấy link trong nội dung được chia sẻ'), 300); return null; }
  // Substack "Share quote": đoạn đã bôi đi kèm link → tách ra làm đoạn hay.
  let { title, quote } = splitShared({ title: q.get('title'), text: q.get('text'), url: raw });
  if (/^https?:\/\//.test(title)) title = '';
  return { url: raw, title, quote, sec: linkTime(raw), fromShare: true };
}

function fmtDate(ts) {
  return new Date(ts).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function filteredArticles() {
  const q = S.artQuery.trim().toLowerCase();
  return activeList(S.articles).filter((a) => (!S.artTag || a.tags.includes(S.artTag))
    && (!S.artKind || (S.artKind === 'podcast') === isPodcast(a))
    && (!q || a.title.toLowerCase().includes(q) || a.source.toLowerCase().includes(q) || (a.note || '').toLowerCase().includes(q)
      || (a.quotes || []).some((x) => x.text.toLowerCase().includes(q) || (x.note || '').toLowerCase().includes(q))));
}

// Đầu màn Ghi chép (mở luôn thẻ <main>), dùng chung cho 2 mục Bài viết | Highlight.
function notesHead(seg) {
  S.notesSeg = seg;
  const allArt = activeList(S.articles);
  const nPod = allArt.filter(isPodcast).length;
  const nArt = allArt.length - nPod;
  const nHl = activeHighlights(S.highlights).length + allQuotes(allArt).length;
  return `
      <header class="top"><div><h1>Ghi chép</h1><span class="muted sm tnum">${nArt} bài đã đọc${nPod ? ` · ${nPod} podcast` : ''} · ${nHl} highlight</span></div></header>
      <main class="main">
        <nav class="seg-tabs notes-seg" aria-label="Loại ghi chép">
          <a href="#/articles" class="${seg === 'art' ? 'on' : ''}" ${seg === 'art' ? 'aria-current="page"' : ''}>Bài viết</a>
          <a href="#/hl" class="${seg === 'hl' ? 'on' : ''}" ${seg === 'hl' ? 'aria-current="page"' : ''}>Highlight</a>
        </nav>`;
}

function renderArticles() {
  const all = activeList(S.articles);
  const tags = tagCounts(all);
  if (S.artTag && !tags.some(([t]) => t === S.artTag)) S.artTag = '';
  app.innerHTML = `
    <div class="page">
      ${notesHead('art')}
        <section class="card form" aria-label="Thêm bài đã đọc">
          <label for="art-url">Thêm bài đã đọc / podcast đã nghe</label>
          <div class="inline">
            <input id="art-url" type="url" inputmode="url" placeholder="Dán link bài viết hoặc tập Spotify" autocomplete="off">
            <button type="button" class="btn primary" data-action="art-add">Thêm</button>
          </div>
          <p class="muted xs">Trên điện thoại: trong app Substack hoặc Spotify bấm <strong>Chia sẻ → Đọc sách</strong>.</p>
        </section>
        ${all.length ? `
        <section class="art-tools" aria-label="Lọc bài viết">
          <input id="art-q" type="search" placeholder="Tìm theo tiêu đề, nguồn, điều tâm đắc, đoạn hay" value="${esc(S.artQuery)}" autocomplete="off" aria-label="Tìm bài viết">
          ${all.some(isPodcast) ? `<div class="tagbar" role="group" aria-label="Lọc theo loại">
            ${[['', 'Tất cả', all.length], ['post', 'Bài viết', all.filter((a) => !isPodcast(a)).length], ['podcast', '🎧 Podcast', all.filter(isPodcast).length]]
              .map(([k, l, n]) => `<button type="button" class="tag ${S.artKind === k ? 'on' : ''}" data-action="art-kind" data-kind="${k}" aria-pressed="${S.artKind === k}">${l} <span class="tnum">${n}</span></button>`).join('')}
          </div>` : ''}
          <div class="tagbar" role="group" aria-label="Lọc theo tag">
            <button type="button" class="tag ${S.artTag ? '' : 'on'}" data-action="art-tag" data-tag="" aria-pressed="${!S.artTag}">Mọi tag</button>
            ${tags.map(([t, n]) => `<button type="button" class="tag ${S.artTag === t ? 'on' : ''}" data-action="art-tag" data-tag="${esc(t)}" aria-pressed="${S.artTag === t}">${esc(t)} <span class="tnum">${n}</span></button>`).join('')}
          </div>
        </section>
        <section class="list" id="art-list" aria-label="Danh sách bài viết">${artListHtml()}</section>` : `
        <div class="card empty"><p>Chưa có gì. Đọc xong một bài trên Substack hoặc nghe xong một tập trên Spotify thì chia sẻ vào đây, hoặc dán link ở trên.</p></div>`}
      </main>
      ${nav('art')}
    </div>`;
}

function artListHtml() {
  const list = filteredArticles();
  if (!list.length) return '<p class="muted sm">Không có bài nào khớp.</p>';
  return list.map((a) => `
    <article class="card art${isPodcast(a) ? ' pod' : ''}">
      <a class="art-link" href="${esc(a.url)}" target="_blank" rel="noopener">
        ${isPodcast(a) ? `<span class="pod-cover" aria-hidden="true">${a.cover ? `<img src="${esc(a.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '🎧'}</span>` : ''}
        <span class="art-text">
          <span class="t2">${esc(a.title)}</span>
          <span class="muted xs">${isPodcast(a)
            ? `🎧 ${esc(a.source)}${a.minutes ? ` · <span class="tnum">${a.minutes}</span> phút` : ''} · nghe ${fmtDate(a.readAt)}`
            : `${esc(a.source)} · đọc ${fmtDate(a.readAt)}`}</span>
        </span>
      </a>
      ${a.note ? `<button type="button" class="art-note" data-action="art-note" aria-expanded="false" aria-label="Điều tâm đắc – chạm để xem hết">${esc(a.note)}</button>` : ''}
      ${a.quotes?.length ? `
      <div class="art-quotes">
        <button type="button" class="art-q-toggle" data-action="art-quotes" aria-expanded="false">❝ <span class="tnum">${a.quotes.length}</span> đoạn hay</button>
        <div class="art-q-list" hidden>${quoteItemsHtml(a)}</div>
      </div>` : ''}
      <div class="art-foot">
        <div class="tags">${a.tags.map((t) => `<button type="button" class="tag sm" data-action="art-tag" data-tag="${esc(t)}">${esc(t)}</button>`).join('') || '<span class="muted xs">Chưa có tag</span>'}</div>
        <div class="art-actions">
          <button type="button" class="icon-btn sm" data-action="q-add" data-id="${esc(a.id)}" aria-label="Thêm đoạn hay">${icon('plus', 18)}</button>
          <button type="button" class="icon-btn sm" data-action="art-edit" data-id="${esc(a.id)}" aria-label="Sửa tiêu đề, tag và điều tâm đắc">${icon('edit', 18)}</button>
          <button type="button" class="icon-btn sm" data-action="art-share" data-id="${esc(a.id)}" aria-label="Chia sẻ ${isPodcast(a) ? 'tập' : 'bài'} và đoạn hay">${icon('share', 18)}</button>
          <button type="button" class="icon-btn sm" data-action="art-del" data-id="${esc(a.id)}" aria-label="Xoá bài">${icon('trash', 18)}</button>
        </div>
      </div>
    </article>`).join('');
}

// Danh sách đoạn hay trong thẻ bài: cũ trước (theo thứ tự đọc), mỗi đoạn sửa/xoá được.
function quoteItemsHtml(a) {
  return (a.quotes || []).map((q) => `
          <div class="art-q">
            <button type="button" class="art-q-body" data-action="q-edit" data-id="${esc(a.id)}" data-q="${esc(q.id)}" aria-label="Sửa đoạn hay">
              <blockquote class="hl-quote">${esc(q.text)}</blockquote>
              ${q.note ? `<p class="hl-note">${esc(q.note)}</p>` : ''}
              <span class="muted xs tnum">${q.sec != null ? `Phút ${fmtClock(q.sec)} · ` : ''}${fmtDate(q.createdAt)}</span>
            </button>
            <button type="button" class="icon-btn sm" data-action="q-del" data-id="${esc(a.id)}" data-q="${esc(q.id)}" aria-label="Xoá đoạn hay">${icon('trash', 18)}</button>
          </div>`).join('');
}

function addFromInput() {
  const el = app.querySelector('#art-url');
  const raw = extractUrl(el?.value) || el?.value?.trim();
  if (!raw || !cleanUrl(raw)) { toast('Link không hợp lệ'); el?.focus(); return; }
  // Dán lại link đã có = thêm đoạn hay mới cho bài đó (giống chia sẻ lại).
  openArticleEditor({ url: raw, title: '', sec: linkTime(raw), fromShare: true });
}

// Hộp sửa: tiêu đề + tag (gõ rồi Enter hoặc dấu phẩy để thêm; chạm gợi ý để thêm nhanh).
// fromShare: mở từ Chia sẻ hoặc ô dán link. Bài đã có thì đi thẳng vào hộp "Thêm đoạn hay" (D2).
function openArticleEditor({ url, title, quote = '', sec = null, fromShare = false }) {
  if (/^https?:\/\/spotify\.link\//i.test(String(url))) { toast('Link rút gọn spotify.link: mở link trong trình duyệt rồi dán link open.spotify.com'); return; }
  const id = cleanUrl(url);
  if (!id) { toast('Link không hợp lệ'); return; }
  const pod = isPodcastUrl(id);
  const prev = S.articles[id] && !S.articles[id].deleted ? S.articles[id] : null;
  if (prev && fromShare) { openQuoteEditor(id, { text: quote, sec }, { fromShare: true }); return; }
  // Spotify khi chia sẻ thường gửi kèm câu chào chứ không phải tên tập → bỏ, để tự lấy.
  if (pod && title && /spotify|listen to|nghe tập|check out/i.test(title)) title = '';
  let tags = prev ? [...prev.tags] : [];
  const allTags = tagCounts(activeList(S.articles)).map(([t]) => t);
  document.querySelector('dialog.sheet')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet';
  const noun = pod ? 'tập podcast đã nghe' : 'bài đã đọc';
  const shows = showNames(activeList(S.articles));
  let cover = prev?.cover || '';
  dlg.setAttribute('aria-label', `Lưu ${noun}`);
  dlg.innerHTML = `
    <form method="dialog" class="sheet-body">
      <h2 class="sheet-title">${prev ? `Sửa ${noun}` : `Lưu ${noun}`}</h2>
      ${prev ? `<p class="muted xs">${pod ? 'Tập' : 'Bài'} này đã có trong danh sách.</p>` : ''}
      ${pod ? `<div class="pod-head"><span class="pod-cover lg" aria-hidden="true">${cover ? `<img src="${esc(cover)}" alt="" referrerpolicy="no-referrer">` : '🎧'}</span><p class="muted xs url-line">${esc(id)}</p></div>
      <p class="muted xs pod-status" role="status" aria-live="polite"></p>` : `<p class="muted xs url-line">${esc(id)}</p>`}
      <label for="art-title">${pod ? 'Tên tập' : 'Tiêu đề'}</label>
      <input id="art-title" type="text" value="${esc(title || prev?.title || (pod ? '' : titleFromUrl(id)))}" autocomplete="off">
      ${pod ? `
      <label for="art-show">Chương trình</label>
      <input id="art-show" type="text" list="art-show-list" value="${esc(prev && prev.source !== 'Spotify' ? prev.source : '')}" autocomplete="off">
      <datalist id="art-show-list">${shows.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <label for="art-min">Số phút</label>
      <input id="art-min" type="number" inputmode="numeric" min="1" max="999" value="${prev?.minutes || ''}">` : ''}
      ${prev ? '' : `
      <label for="art-quote">Đoạn hay</label>
      <div class="q-field">
        <textarea id="art-quote" rows="4" placeholder="Không bắt buộc: dán đoạn đã bôi. Đoạn sau thì chia sẻ lại cùng link.">${esc(quote)}</textarea>
        <button type="button" class="btn ghost sm q-paste" data-x="paste" data-target="#art-quote">${icon('copy', 16)} Dán</button>
      </div>
      ${pod ? `<label for="art-qsec">Mốc thời gian của đoạn</label>
      <input id="art-qsec" type="text" inputmode="numeric" placeholder="vd 12:30 (không bắt buộc)" value="${sec != null ? fmtClock(sec) : ''}" autocomplete="off">` : ''}`}
      <label for="art-note">Điều tâm đắc</label>
      <textarea id="art-note" placeholder="Không bắt buộc: ý hay, câu đáng nhớ, việc muốn thử…">${esc(prev?.note || '')}</textarea>
      <label for="art-tag-in">Tag</label>
      <div class="tag-input">
        <span class="chosen"></span>
        <input id="art-tag-in" type="text" placeholder="Gõ tag rồi Enter, ví dụ tin-tuc" autocomplete="off" autocapitalize="off" enterkeyhint="done">
      </div>
      <div class="sugg" aria-label="Tag đã dùng"></div>
      <div class="sheet-actions">
        <button type="button" class="btn ghost" value="cancel" data-x="cancel">Huỷ</button>
        <button type="submit" class="btn primary" value="save">Lưu</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const tagIn = dlg.querySelector('#art-tag-in');
  const draw = () => {
    dlg.querySelector('.chosen').innerHTML = tags.map((t) => `<button type="button" class="tag on sm" data-rm="${esc(t)}" aria-label="Bỏ tag ${esc(t)}">${esc(t)} ×</button>`).join('');
    const typed = normTag(tagIn.value);
    const sugg = allTags.filter((t) => !tags.includes(t) && (!typed || t.includes(typed))).slice(0, 12);
    dlg.querySelector('.sugg').innerHTML = sugg.map((t) => `<button type="button" class="tag sm" data-add="${esc(t)}">+ ${esc(t)}</button>`).join('');
  };
  const addTyped = () => {
    for (const part of tagIn.value.split(',')) { const t = normTag(part); if (t && !tags.includes(t)) tags.push(t); }
    tagIn.value = '';
    draw();
  };
  tagIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTyped(); }
    else if (e.key === 'Backspace' && !tagIn.value && tags.length) { tags.pop(); draw(); }
  });
  tagIn.addEventListener('input', () => { if (tagIn.value.includes(',')) addTyped(); else draw(); });
  dlg.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    const add = e.target.closest('[data-add]');
    if (rm) { tags = tags.filter((t) => t !== rm.dataset.rm); draw(); }
    if (add) { tags.push(add.dataset.add); draw(); tagIn.focus(); }
    if (e.target.closest('[data-x="cancel"]')) dlg.close('cancel');
    const paste = e.target.closest('[data-x="paste"]');
    if (paste) pasteInto(dlg.querySelector(paste.dataset.target));
  });
  dlg.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    addTyped();
    try {
      const qText = dlg.querySelector('#art-quote')?.value.trim() || '';
      const qSecRaw = dlg.querySelector('#art-qsec')?.value || '';
      const qSec = parseClock(qSecRaw);
      if (qText && qSecRaw.trim() && qSec == null) { toast('Mốc thời gian chưa đúng, ví dụ 12 hoặc 12:30'); return; }
      const extra = pod ? { show: dlg.querySelector('#art-show').value, minutes: dlg.querySelector('#art-min').value, cover } : {};
      const { existed } = await upsertArticle({ url: id, title: dlg.querySelector('#art-title').value, note: dlg.querySelector('#art-note').value, tags, ...extra });
      if (qText) await saveQuote(id, { text: qText, sec: qSec });
      S.articles = await loadArticles();
      dlg.close('save');
      toast(existed ? (pod ? 'Đã cập nhật tập' : 'Đã cập nhật bài') : (pod ? 'Đã lưu tập podcast đã nghe' : 'Đã lưu bài đã đọc'));
      const inp = app.querySelector('#art-url');
      if (inp) inp.value = '';
      if ((S.route || '').startsWith('#/articles')) renderArticles(); else location.hash = '#/articles';
    } catch (err) { toast(err.message); }
  });
  const stop = new AbortController();
  dlg.addEventListener('close', () => { stop.abort(); dlg.remove(); });
  draw();
  dlg.showModal();
  if (pod) fillPodcast(dlg, id, prev, stop.signal, (c) => { cover = c; });
  if (!prev) tagIn.focus();
}

// Tự điền tập podcast: chỉ điền ô còn trống, không đè chữ chủ app đã gõ.
async function fillPodcast(dlg, url, prev, signal, setCover) {
  const $ = (sel) => dlg.querySelector(sel);
  const status = (t) => { const el = $('.pod-status'); if (el) el.textContent = t; };
  const fill = (sel, v) => { const el = $(sel); if (el && v && !el.value.trim()) el.value = v; };
  const needCover = !prev?.cover;
  const needMeta = !prev || !prev.minutes || !prev.source || prev.source === 'Spotify';
  if (!needCover && !needMeta) return;
  let title = $('#art-title').value.trim();
  if (needCover || !title) {
    try {
      const o = await spotifyOembed(url, signal);
      fill('#art-title', o.title);
      title = title || o.title;
      if (o.cover && needCover) {
        setCover(o.cover);
        const box = $('.pod-cover');
        if (box) box.innerHTML = `<img src="${esc(o.cover)}" alt="" referrerpolicy="no-referrer">`;
      }
    } catch { /* Gemini bên dưới vẫn lấy được tên tập */ }
  }
  if (!needMeta || signal.aborted) return;
  const key = S.settings.geminiKey;
  if (!key) { status('Chưa có Gemini API key (Cài đặt) nên cần nhập tay tên chương trình và số phút.'); return; }
  const t0 = Date.now();
  status('Đang lấy tên chương trình và số phút…');
  const tick = setInterval(() => status(`Đang lấy tên chương trình và số phút… ${Math.round((Date.now() - t0) / 1000)}s`), 1000);
  try {
    const info = await readPodcastPage(key, url, title, signal);
    if (signal.aborted) return;
    fill('#art-title', info.title);
    fill('#art-show', info.show);
    fill('#art-min', info.minutes);
    status(`Đã điền tự động (${Math.round((Date.now() - t0) / 1000)}s), kiểm tra lại trước khi lưu.`);
  } catch (e) {
    if (!signal.aborted) status(`Không tự lấy được, nhập tay giúp: ${e.message}`);
  } finally { clearInterval(tick); }
}

// ---------------- Highlight (mục con của Ghi chép) ----------------
function filteredHighlights() {
  const q = S.hlQuery.trim().toLowerCase();
  return activeHighlights(S.highlights).filter((h) => (!S.hlTag || h.tags.includes(S.hlTag))
    && (!q || h.text.toLowerCase().includes(q) || h.note.toLowerCase().includes(q) || (h.bookTitle || '').toLowerCase().includes(q)));
}

// Đoạn hay của bài viết/podcast hiện cùng tab Highlight; lọc tag theo tag của bài.
function filteredArtQuotes() {
  const q = S.hlQuery.trim().toLowerCase();
  return allQuotes(activeList(S.articles)).filter((x) => (!S.hlTag || x.article.tags.includes(S.hlTag))
    && (!q || x.text.toLowerCase().includes(q) || (x.note || '').toLowerCase().includes(q) || x.article.title.toLowerCase().includes(q)));
}

function renderHighlights() {
  const quotes = allQuotes(activeList(S.articles));
  const all = [...activeHighlights(S.highlights), ...quotes.map((x) => ({ tags: x.article.tags }))];
  const tags = tagCounts(all);
  if (S.hlTag && !tags.some(([t]) => t === S.hlTag)) S.hlTag = '';
  app.innerHTML = `
    <div class="page">
      ${notesHead('hl')}
        ${all.length ? `
        <section class="art-tools" aria-label="Lọc highlight">
          <input id="hl-q" type="search" placeholder="Tìm trong đoạn trích, ghi chú, tên sách, tên bài" value="${esc(S.hlQuery)}" autocomplete="off" aria-label="Tìm highlight">
          ${tags.length ? `<div class="tagbar" role="group" aria-label="Lọc theo tag">
            <button type="button" class="tag ${S.hlTag ? '' : 'on'}" data-action="hl-tag" data-tag="" aria-pressed="${!S.hlTag}">Tất cả <span class="tnum">${all.length}</span></button>
            ${tags.map(([t, n]) => `<button type="button" class="tag ${S.hlTag === t ? 'on' : ''}" data-action="hl-tag" data-tag="${esc(t)}" aria-pressed="${S.hlTag === t}">${esc(t)} <span class="tnum">${n}</span></button>`).join('')}
          </div>` : ''}
        </section>
        <section class="list" id="hl-list" aria-label="Highlight theo sách">${hlListHtml()}</section>` : `
        <div class="card empty"><p><strong>Chưa có highlight.</strong></p>
          <p class="muted sm">Khi đọc sách chữ: giữ tay lên một từ, kéo hai đầu để chọn cả cụm, rồi bấm <strong>Highlight</strong> hoặc <strong>Ghi chú</strong> trên thanh hiện ra ở dưới. Trên laptop thì kéo chuột để chọn.</p>
          <p class="muted xs">PDF dạng ảnh scan (truyện tranh, nhiều file kiếm hiệp) không có chữ bên trong nên chưa chọn được.</p>
          <p class="muted xs">Đoạn hay của bài Substack và podcast cũng hiện ở đây.</p></div>`}
      </main>
      ${nav('art')}
    </div>`;
}

// Dán từ clipboard (trình duyệt sẽ hỏi quyền lần đầu). Không đọc được thì nhắc giữ tay để dán.
async function pasteInto(el) {
  if (!el) return;
  try {
    const t = (await navigator.clipboard.readText()).trim();
    if (!t) { toast('Clipboard đang trống'); return; }
    el.value = el.value.trim() ? `${el.value.trim()}\n${t}` : t;
    el.focus();
  } catch { toast('Không đọc được clipboard: giữ tay vào ô rồi chọn Dán'); el.focus(); }
}

// Hộp thêm/sửa một đoạn hay của bài viết hoặc tập podcast.
// q.id có = sửa; không có = thêm. fromShare: mở từ Chia sẻ (có nút sang sửa thông tin bài).
function openQuoteEditor(articleId, q = {}, { fromShare = false } = {}) {
  const a = S.articles[articleId];
  if (!a || a.deleted) return;
  const pod = isPodcast(a);
  const editing = Boolean(q.id);
  const n = a.quotes?.length || 0;
  document.querySelector('dialog.sheet')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet';
  dlg.setAttribute('aria-label', editing ? 'Sửa đoạn hay' : 'Thêm đoạn hay');
  dlg.innerHTML = `
    <form method="dialog" class="sheet-body">
      <h2 class="sheet-title">${editing ? 'Sửa đoạn hay' : 'Thêm đoạn hay'}</h2>
      <p class="muted xs">${pod ? '🎧 ' : ''}<strong>${esc(a.title)}</strong> · ${esc(a.source)}${n ? ` · đã có <span class="tnum">${n}</span> đoạn` : ''}</p>
      <label for="q-text">Đoạn hay</label>
      <div class="q-field">
        <textarea id="q-text" rows="6" placeholder="${pod ? 'Ý hay trong tập này' : 'Dán đoạn đã bôi trên Substack'}">${esc(q.text || '')}</textarea>
        <button type="button" class="btn ghost sm q-paste" data-x="paste">${icon('copy', 16)} Dán</button>
      </div>
      ${pod ? `<label for="q-sec">Mốc thời gian</label>
      <input id="q-sec" type="text" inputmode="numeric" placeholder="vd 12:30 (không bắt buộc)" value="${q.sec != null ? fmtClock(q.sec) : ''}" autocomplete="off">` : ''}
      <label for="q-note2">Ghi chú</label>
      <textarea id="q-note2" rows="3" placeholder="Anh nghĩ gì về đoạn này? (không bắt buộc)">${esc(q.note || '')}</textarea>
      <div class="sheet-actions">
        ${editing ? `<button type="button" class="btn ghost danger rate-del" data-x="del">Xoá</button>` : ''}
        ${fromShare ? `<button type="button" class="btn ghost rate-del" data-x="info">Sửa thông tin ${pod ? 'tập' : 'bài'}</button>` : ''}
        <button type="button" class="btn ghost" data-x="cancel">Huỷ</button>
        <button type="submit" class="btn primary">Lưu</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const text = dlg.querySelector('#q-text');
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-x="cancel"]')) dlg.close('cancel');
    if (e.target.closest('[data-x="paste"]')) pasteInto(text);
    if (e.target.closest('[data-x="del"]')) { dlg.close('del'); removeQuote(articleId, q.id); }
    if (e.target.closest('[data-x="info"]')) { dlg.close('info'); setTimeout(() => openArticleEditor({ url: a.url, title: a.title }), 0); }
  });
  dlg.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const secRaw = dlg.querySelector('#q-sec')?.value || '';
    const sec = parseClock(secRaw);
    if (secRaw.trim() && sec == null) { toast('Mốc thời gian chưa đúng, ví dụ 12 hoặc 12:30'); return; }
    try {
      const rec = await saveQuote(articleId, { id: q.id, text: text.value, note: dlg.querySelector('#q-note2').value, sec });
      S.articles = await loadArticles();
      dlg.close('save');
      toast(editing ? 'Đã sửa đoạn hay' : `Đã thêm đoạn hay (${rec.quotes.length} đoạn)`);
      rerenderNotes(articleId);
    } catch (err) { toast(err.message); text.focus(); }
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  if (!q.text) text.focus();
  if (!editing && !q.text) autoPaste(text, a);
}

// Substack "Share quote" chỉ gửi link, không gửi đoạn chữ. Nếu máy đã cho phép đọc clipboard
// (đã bấm Dán ít nhất một lần) thì tự điền đoạn vừa Copy, trừ khi đó là link hoặc đoạn đã lưu.
async function autoPaste(el, a) {
  try {
    const p = await navigator.permissions?.query({ name: 'clipboard-read' });
    if (p?.state !== 'granted') return;
    const t = (await navigator.clipboard.readText()).trim();
    if (!t || el.value.trim() || /^https?:\/\/\S+$/.test(t)) return;
    const same = (x) => String(x || '').trim() === t;
    if (same(a.note) || same(a.title) || (a.quotes || []).some((x) => same(x.text))) return;
    el.value = t;
    const hint = document.createElement('p');
    hint.className = 'muted xs q-auto';
    hint.textContent = 'Đã tự điền đoạn vừa Copy — kiểm tra rồi bấm Lưu.';
    el.closest('.q-field')?.after(hint);
  } catch { /* trình duyệt không hỗ trợ: dùng nút Dán */ }
}

// Hộp Chia sẻ (v1.35.0): tick đoạn hay muốn gửi (mặc định chọn hết), xem trước, rồi mở bảng Chia sẻ
// của máy (Zalo, Messenger…) hoặc sao chép. Máy không có bảng Chia sẻ thì chỉ còn nút Sao chép.
function openShareSheet(articleId) {
  const a = S.articles[articleId];
  if (!a || a.deleted) return;
  const pod = isPodcast(a);
  const qs = a.quotes || [];
  const canShare = typeof navigator.share === 'function';
  document.querySelector('dialog.sheet')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet share-sheet';
  dlg.setAttribute('aria-label', 'Chia sẻ');
  dlg.innerHTML = `
    <form method="dialog" class="sheet-body">
      <h2 class="sheet-title">Chia sẻ</h2>
      <p class="muted xs">${pod ? '🎧 ' : ''}<strong>${esc(a.title)}</strong> · ${esc(a.source)}</p>
      ${qs.length ? `
      <div class="sh-head">
        <span class="sm">Chọn đoạn hay để gửi · <span class="tnum" data-x="count"></span></span>
        <button type="button" class="btn ghost sm" data-x="all"></button>
      </div>
      <ul class="sh-list">${qs.map((q) => `
        <li><label class="sh-q">
          <input type="checkbox" data-q="${esc(q.id)}" checked>
          <span class="sh-q-text">${esc(q.text)}${q.sec != null ? ` <span class="muted xs tnum">· phút ${fmtClock(q.sec)}</span>` : ''}</span>
        </label></li>`).join('')}
      </ul>` : `<p class="muted sm">${pod ? 'Tập' : 'Bài'} này chưa có đoạn hay, sẽ gửi tiêu đề và link.</p>`}
      <p class="sm sh-label">Xem trước</p>
      <pre class="sh-preview"></pre>
      <p class="muted xs">Không gửi kèm ghi chú và điều tâm đắc của anh.</p>
      <div class="sheet-actions">
        <button type="button" class="btn ghost" data-x="cancel">Huỷ</button>
        <button type="button" class="btn ${canShare ? 'ghost' : 'primary'}" data-x="copy">${icon('copy', 16)} Sao chép</button>
        ${canShare ? `<button type="button" class="btn primary" data-x="share">${icon('share', 16)} <span data-x="share-label">Chia sẻ</span></button>` : ''}
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const boxes = [...dlg.querySelectorAll('input[data-q]')];
  const picked = () => boxes.filter((b) => b.checked).map((b) => b.dataset.q);
  const text = () => shareText(a, picked());
  const refresh = () => {
    const n = picked().length;
    dlg.querySelector('.sh-preview').textContent = text();
    const c = dlg.querySelector('[data-x="count"]');
    if (c) c.textContent = `${n}/${boxes.length}`;
    const all = dlg.querySelector('[data-x="all"]');
    if (all) all.textContent = n === boxes.length ? 'Bỏ chọn hết' : 'Chọn hết';
    const lb = dlg.querySelector('[data-x="share-label"]');
    if (lb) lb.textContent = n ? `Chia sẻ (${n} đoạn)` : (qs.length ? 'Chia sẻ link' : 'Chia sẻ');
  };
  dlg.addEventListener('change', refresh);
  dlg.addEventListener('click', async (e) => {
    if (e.target.closest('[data-x="cancel"]')) return dlg.close('cancel');
    if (e.target.closest('[data-x="all"]')) {
      const on = picked().length !== boxes.length;
      boxes.forEach((b) => { b.checked = on; });
      return refresh();
    }
    if (e.target.closest('[data-x="copy"]')) {
      try { await navigator.clipboard.writeText(text()); dlg.close('copy'); toast('Đã sao chép, dán vào app chat'); }
      catch { toast('Không sao chép được trên trình duyệt này'); }
      return;
    }
    if (e.target.closest('[data-x="share"]')) {
      try { await navigator.share({ text: text() }); dlg.close('share'); }
      catch (err) { if (err?.name !== 'AbortError') toast('Không mở được bảng Chia sẻ, thử Sao chép'); }
    }
  });
  dlg.addEventListener('close', () => dlg.remove());
  refresh();
  dlg.showModal();
}

async function removeQuote(articleId, quoteId) {
  const before = await deleteQuote(articleId, quoteId);
  S.articles = await loadArticles();
  rerenderNotes(articleId);
  if (before) {
    toast('Đã xoá đoạn hay', { label: 'Hoàn tác', fn: async () => { await restoreQuote(articleId, before); S.articles = await loadArticles(); rerenderNotes(articleId); } });
  }
}

// Vẽ lại màn đang mở; ở Bài viết thì mở sẵn danh sách đoạn hay của bài vừa sửa.
function rerenderNotes(articleId) {
  const r = S.route || '';
  if (r.startsWith('#/hl')) { renderHighlights(); return; }
  if (!r.startsWith('#/articles')) { location.hash = '#/articles'; return; }
  renderArticles();
  const btn = [...app.querySelectorAll('[data-action="q-add"]')].find((b) => b.dataset.id === articleId);
  const card = btn?.closest('.card.art');
  const tog = card?.querySelector('[data-action="art-quotes"]');
  if (tog) toggleQuotes(tog, true);
}

function toggleQuotes(btn, open) {
  const list = btn.parentElement.querySelector('.art-q-list');
  const on = open ?? btn.getAttribute('aria-expanded') !== 'true';
  btn.setAttribute('aria-expanded', String(on));
  if (list) list.hidden = !on;
}

// Thẻ một highlight. inList: đang ở Ghi chép (bấm = mở sách); ngoài ra (trang sách giấy) bấm = sửa.
function hlCardHtml(h, inList) {
  const paper = h.source === 'paper';
  const openAct = inList ? 'hl-open' : 'hl-edit';
  const openLabel = inList ? (paper ? 'Mở trang sách giấy' : `Mở sách tới trang ${h.page}`) : 'Sửa đoạn tâm đắc';
  return `
      <article class="card hl">
        <button type="button" class="hl-open" data-action="${openAct}" data-id="${esc(h.id)}" aria-label="${openLabel}">
          <blockquote class="hl-quote">${esc(h.text)}</blockquote>
          ${h.note ? `<p class="hl-note">${esc(h.note)}</p>` : ''}
          <span class="muted xs tnum">${paper && inList ? '<span class="pill">Sách giấy</span> ' : ''}${h.page ? `Trang ${h.page} · ` : ''}${fmtDate(h.createdAt)}</span>
        </button>
        <div class="art-foot">
          <div class="tags">${h.tags.map((t) => (inList ? `<button type="button" class="tag sm" data-action="hl-tag" data-tag="${esc(t)}">${esc(t)}</button>` : `<span class="tag sm">${esc(t)}</span>`)).join('') || '<span class="muted xs">Chưa có tag</span>'}</div>
          <div class="art-actions">
            <button type="button" class="icon-btn sm" data-action="hl-edit" data-id="${esc(h.id)}" aria-label="Sửa ghi chú và tag">${icon('edit', 18)}</button>
            <button type="button" class="icon-btn sm" data-action="hl-del" data-id="${esc(h.id)}" aria-label="Xoá">${icon('trash', 18)}</button>
          </div>
        </div>
      </article>`;
}

function hlListHtml() {
  // Gộp nhóm sách và nhóm bài viết/podcast, nhóm có đoạn mới nhất đứng trước.
  const books = groupByBook(filteredHighlights()).map((g) => ({ ...g, latest: Math.max(...g.items.map((h) => h.createdAt || 0)) }));
  const am = new Map();
  for (const x of filteredArtQuotes()) {
    if (!am.has(x.article.id)) am.set(x.article.id, { article: x.article, items: [], latest: 0 });
    const g = am.get(x.article.id);
    g.items.push(x);
    g.latest = Math.max(g.latest, x.createdAt || 0);
  }
  const groups = [...books, ...am.values()].sort((a, b) => b.latest - a.latest);
  if (!groups.length) return '<p class="muted sm">Không có highlight nào khớp.</p>';
  return groups.map((g) => (g.article ? artQuoteGroupHtml(g) : `
    <section class="hl-group" aria-label="${esc(g.title)}">
      <div class="hl-group-head"><strong>${esc(g.title)}</strong><span class="muted xs tnum">${g.items.length} highlight</span></div>
      ${g.items.map((h) => hlCardHtml(h, true)).join('')}
    </section>`)).join('');
}

function artQuoteGroupHtml(g) {
  const a = g.article;
  const pod = isPodcast(a);
  const items = [...g.items].sort((x, y) => x.createdAt - y.createdAt);
  return `
    <section class="hl-group" aria-label="${esc(a.title)}">
      <div class="hl-group-head"><a class="t-link" href="${esc(a.url)}" target="_blank" rel="noopener"><strong>${esc(a.title)}</strong></a><span class="muted xs tnum">${items.length} đoạn hay</span></div>
      ${items.map((q) => `
      <article class="card hl">
        <button type="button" class="hl-open" data-action="q-edit" data-id="${esc(a.id)}" data-q="${esc(q.id)}" aria-label="Sửa đoạn hay">
          <blockquote class="hl-quote">${esc(q.text)}</blockquote>
          ${q.note ? `<p class="hl-note">${esc(q.note)}</p>` : ''}
          <span class="muted xs tnum"><span class="pill">${pod ? '🎧 ' : ''}${esc(a.source)}</span> ${q.sec != null ? `Phút ${fmtClock(q.sec)} · ` : ''}${fmtDate(q.createdAt)}</span>
        </button>
        <div class="art-foot">
          <div class="tags">${a.tags.map((t) => `<button type="button" class="tag sm" data-action="hl-tag" data-tag="${esc(t)}">${esc(t)}</button>`).join('') || '<span class="muted xs">Chưa có tag</span>'}</div>
          <div class="art-actions">
            <button type="button" class="icon-btn sm" data-action="q-edit" data-id="${esc(a.id)}" data-q="${esc(q.id)}" aria-label="Sửa đoạn hay">${icon('edit', 18)}</button>
            <button type="button" class="icon-btn sm" data-action="q-del" data-id="${esc(a.id)}" data-q="${esc(q.id)}" aria-label="Xoá đoạn hay">${icon('trash', 18)}</button>
          </div>
        </div>
      </article>`).join('')}
    </section>`;
}

function openHighlightFromList(id) {
  const h = S.highlights[id];
  if (!h || h.deleted) return;
  if (h.source === 'paper') {
    const pb = S.paper[h.bookId];
    if (!pb || pb.deleted) { toast('Sách giấy này đã bị xoá. Đoạn tâm đắc vẫn được giữ lại.'); return; }
    location.hash = `#/paper/${encodeURIComponent(h.bookId)}`;
    return;
  }
  if (!bookById(h.bookId)) { toast('Sách này không còn trong thư mục Drive. Highlight vẫn được giữ lại.'); return; }
  S.jump = { id: h.bookId, page: h.page, flashId: h.id, cfi: h.cfi || null };
  location.hash = `#/read/${encodeURIComponent(h.bookId)}`;
}

async function removeHighlight(id) {
  const before = await deleteHighlight(id);
  S.highlights = await loadHighlights();
  S.reader?.refreshHighlights();
  if (!S.reader) renderView();
  if (before) {
    toast('Đã xoá highlight', { label: 'Hoàn tác', fn: async () => {
      await restoreHighlight(before);
      S.highlights = await loadHighlights();
      S.reader?.refreshHighlights();
      if (!S.reader) renderView();
    } });
  }
}

// Thao tác trên đoạn chữ đã chọn trong trình đọc.
function onReaderSelection(b, action, sel) {
  const text = sel.text;
  if (action === 'search') {
    if (netType() === 'offline') { toast('Cần mạng để tìm trên Google'); return; }
    window.open(`https://www.google.com/search?q=${encodeURIComponent(text.slice(0, 300))}`, '_blank', 'noopener');
    return;
  }
  if (action === 'copy') {
    navigator.clipboard?.writeText(text).then(() => toast('Đã sao chép'), () => toast('Không sao chép được'));
    return;
  }
  const draft = { bookId: b.id, bookTitle: displayTitle(b), genre: b.genre, page: sel.page, text, rects: sel.rects, note: '', tags: [],
    ...(sel.cfi ? { cfi: sel.cfi, source: 'epub' } : {}) };
  if (action === 'note') { openHighlightEditor(draft); return; }
  if (action === 'highlight') {
    saveHighlight(draft).then(async (rec) => {
      S.highlights = await loadHighlights();
      S.reader?.refreshHighlights();
      toast('Đã highlight', { label: 'Thêm ghi chú', fn: () => openHighlightEditor(S.highlights[rec.id]) });
    }).catch(() => toast('Không lưu được highlight'));
  }
}

// Hộp ghi chú cho highlight: đoạn trích (chỉ xem), ghi chú, tag. rec có id = sửa; không có id = highlight mới.
function openHighlightEditor(rec) {
  if (!rec) return;
  const isNew = !rec.id;
  let tags = [...(rec.tags || [])];
  const allTags = tagCounts(activeHighlights(S.highlights)).map(([t]) => t);
  document.querySelector('dialog.sheet')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet';
  dlg.setAttribute('aria-label', isNew ? 'Highlight và ghi chú' : 'Sửa highlight');
  dlg.innerHTML = `
    <form method="dialog" class="sheet-body">
      <h2 class="sheet-title">${isNew ? 'Highlight và ghi chú' : 'Sửa highlight'}</h2>
      ${rec.source === 'paper' ? `
      <p class="muted xs">${esc(rec.bookTitle)}</p>
      <label for="hl-text">Đoạn tâm đắc</label>
      <textarea id="hl-text" rows="5">${esc(rec.text)}</textarea>
      <label for="hl-page">Trang</label>
      <input id="hl-page" type="number" inputmode="numeric" min="1" value="${rec.page || ''}">` : `
      <p class="muted xs">${esc(rec.bookTitle)} · Trang <span class="tnum">${rec.page}</span></p>
      <blockquote class="hl-quote hl-sheet-quote">${esc(rec.text)}</blockquote>`}
      <label for="hl-note">Ghi chú</label>
      <textarea id="hl-note" rows="4" placeholder="Anh nghĩ gì về đoạn này?">${esc(rec.note || '')}</textarea>
      <label for="hl-tag-in">Tag</label>
      <div class="tag-input">
        <span class="chosen"></span>
        <input id="hl-tag-in" type="text" placeholder="Gõ tag rồi Enter, ví dụ y-tuong" autocomplete="off" autocapitalize="off" enterkeyhint="done">
      </div>
      <div class="sugg" aria-label="Tag đã dùng"></div>
      ${isNew ? '' : '<button type="button" class="btn ghost danger" data-x="del">Xoá highlight</button>'}
      <div class="sheet-actions">
        <button type="button" class="btn ghost" data-x="cancel">Huỷ</button>
        <button type="submit" class="btn primary">Lưu</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const tagIn = dlg.querySelector('#hl-tag-in');
  const draw = () => {
    dlg.querySelector('.chosen').innerHTML = tags.map((t) => `<button type="button" class="tag on sm" data-rm="${esc(t)}" aria-label="Bỏ tag ${esc(t)}">${esc(t)} ×</button>`).join('');
    const typed = normTag(tagIn.value);
    const sugg = allTags.filter((t) => !tags.includes(t) && (!typed || t.includes(typed))).slice(0, 12);
    dlg.querySelector('.sugg').innerHTML = sugg.map((t) => `<button type="button" class="tag sm" data-add="${esc(t)}">+ ${esc(t)}</button>`).join('');
  };
  const addTyped = () => {
    for (const part of tagIn.value.split(',')) { const t = normTag(part); if (t && !tags.includes(t)) tags.push(t); }
    tagIn.value = '';
    draw();
  };
  tagIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTyped(); }
    else if (e.key === 'Backspace' && !tagIn.value && tags.length) { tags.pop(); draw(); }
  });
  tagIn.addEventListener('input', () => { if (tagIn.value.includes(',')) addTyped(); else draw(); });
  dlg.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    const add = e.target.closest('[data-add]');
    if (rm) { tags = tags.filter((t) => t !== rm.dataset.rm); draw(); }
    if (add) { tags.push(add.dataset.add); draw(); tagIn.focus(); }
    if (e.target.closest('[data-x="cancel"]')) dlg.close('cancel');
    if (e.target.closest('[data-x="del"]')) { dlg.close('del'); removeHighlight(rec.id); }
  });
  dlg.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    addTyped();
    try {
      const extra = {};
      if (rec.source === 'paper') {
        extra.text = dlg.querySelector('#hl-text').value;
        if (!extra.text.trim()) { toast('Đoạn tâm đắc đang trống'); return; }
        extra.page = parseInt(dlg.querySelector('#hl-page').value, 10) || null;
      }
      await saveHighlight({ ...rec, ...extra, note: dlg.querySelector('#hl-note').value, tags });
      S.highlights = await loadHighlights();
      dlg.close('save');
      toast(isNew ? 'Đã lưu highlight' : 'Đã cập nhật highlight');
      S.reader?.refreshHighlights();
      if (!S.reader) renderView();
    } catch { toast('Không lưu được highlight'); }
  });
  dlg.addEventListener('close', () => { dlg.remove(); S.reader?.stage?.focus({ preventScroll: true }); });
  draw();
  dlg.showModal();
  if (isNew) dlg.querySelector('#hl-note').focus();
}

// ---------------- Đoạn tâm đắc từ ảnh chụp sách giấy ----------------
// Chọn nhiều ảnh một lúc → Gemini đọc lần lượt (chạy trước ở nền) → mỗi ảnh: lấy phần đã đánh dấu bằng bút,
// hoặc chạm câu đầu – câu cuối → ghi chú, tag → lưu như highlight (source 'paper'). Ảnh gốc không lưu lại.
function openQuoteBatch(bookId, files) {
  const pb = S.paper[bookId];
  if (!pb) return;
  if (!S.settings.geminiKey) { toast('Cần Gemini API key để đọc chữ từ ảnh (vào Cài đặt để nhập)'); return; }
  const items = files.map((f) => ({ file: f, url: URL.createObjectURL(f), state: 'wait', res: null, err: '' }));
  let idx = 0;
  let saved = 0;
  let closed = false;

  // Đọc ảnh tuần tự ở nền, để ảnh kế tiếp thường đã xong khi anh chọn xong ảnh hiện tại.
  const runOcr = async (it) => {
    it.state = 'busy';
    it.err = '';
    try {
      const blob = await shrinkImage(it.file, 2000, 0.85);
      it.res = await readPageText(S.settings.geminiKey, blob);
      it.state = 'ok';
    } catch (err) { it.state = 'err'; it.err = err.message || 'Không đọc được ảnh'; }
    if (!closed && items[idx] === it) { setupItem(); draw(); }
  };
  (async () => { for (const it of items) { if (closed) break; if (it.state === 'wait') await runOcr(it); } })();

  document.querySelector('dialog.sheet')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet quote-sheet';
  dlg.setAttribute('aria-label', 'Thêm đoạn tâm đắc');
  document.body.appendChild(dlg);
  const allTags = tagCounts(activeHighlights(S.highlights)).map(([t]) => t);
  let tags = [];
  let sents = [];
  let a = -1;
  let b = -1;
  let mode = 'pick'; // 'marked' | 'pick'

  const fromRange = () => {
    if (a < 0) return '';
    const [lo, hi] = b < 0 ? [a, a] : [Math.min(a, b), Math.max(a, b)];
    let out = '';
    for (let i = lo; i <= hi; i += 1) out += (i > lo ? (sents[i].para !== sents[i - 1].para ? '\n\n' : ' ') : '') + sents[i].t;
    return out;
  };

  const setupItem = () => {
    const it = items[idx];
    a = -1; b = -1;
    sents = it.res ? splitSentences(it.res.text) : [];
    mode = it.res?.markedText ? 'marked' : 'pick';
  };

  function draw() {
    const it = items[idx];
    const n = items.length;
    const head = `<h2 class="sheet-title">Đoạn tâm đắc${n > 1 ? ` · ảnh <span class="tnum">${idx + 1}/${n}</span>` : ''}</h2>
      <p class="muted xs">${esc(paperTitle(pb))}</p>
      <img class="quote-thumb" src="${it.url}" alt="Ảnh trang sách đang xử lý">`;
    let body;
    if (it.state === 'wait' || it.state === 'busy') {
      body = '<p class="muted sm" role="status">Đang đọc chữ trong ảnh… (khoảng 5–15 giây)</p>';
    } else if (it.state === 'err') {
      body = `<p class="form-err" role="alert">${esc(it.err)}</p>
        <div class="pb-actions"><button type="button" class="btn" data-q="retry">Thử lại</button><button type="button" class="btn ghost" data-q="manual">Tự gõ đoạn này</button></div>`;
    } else if (it.state === 'manual' || !it.res) {
      // Tự gõ: không có kết quả đọc ảnh (it.res rỗng) nên không được chạm vào it.res ở nhánh dưới.
      body = `<label for="q-text">Đoạn tâm đắc</label><textarea id="q-text" rows="5" placeholder="Gõ hoặc dán đoạn chữ"></textarea>`;
    } else {
      const marked = mode === 'marked';
      const text = marked ? it.res.markedText : fromRange();
      body = `
        ${marked ? `<p class="sm"><strong>Đã lấy phần anh đánh dấu bằng bút.</strong> <button type="button" class="linkish" data-q="pick">Chọn lại từ cả trang</button></p>`
        : `${it.res.markedText ? '<p class="sm"><button type="button" class="linkish" data-q="marked">Dùng phần đã đánh dấu bằng bút</button></p>' : ''}
          <p class="muted xs">Chạm <strong>câu đầu</strong> rồi <strong>câu cuối</strong> của đoạn cần giữ. Chạm lại để chọn lại.</p>
          <div class="sents" role="group" aria-label="Các câu trên trang">${sents.map((x, i) => {
    const on = a >= 0 && (b < 0 ? i === a : i >= Math.min(a, b) && i <= Math.max(a, b));
    const gap = i > 0 && sents[i - 1].para !== x.para ? ' para' : '';
    return `<button type="button" class="sent${on ? ' on' : ''}${gap}" data-s="${i}" aria-pressed="${on}">${esc(x.t)}</button>`;
  }).join('') || '<p class="muted sm">Không đọc được chữ nào trong ảnh.</p>'}</div>`}
        <label for="q-text">Đoạn sẽ lưu (sửa được)</label>
        <textarea id="q-text" rows="4" placeholder="Chưa chọn câu nào">${esc(text || '')}</textarea>`;
    }
    const ready = it.state === 'ok' || it.state === 'manual';
    dlg.innerHTML = `
      <form class="sheet-body" novalidate>
        ${head}
        ${body}
        ${ready ? `
        <div class="two-col">
          <div><label for="q-page">Trang</label><input id="q-page" type="number" inputmode="numeric" min="1" value="${it.res?.page || pb.page || ''}"></div>
          <div></div>
        </div>
        <label for="q-note">Ghi chú</label>
        <textarea id="q-note" rows="2" placeholder="Anh nghĩ gì về đoạn này?"></textarea>
        <label for="q-tag-in">Tag</label>
        <div class="tag-input"><span class="chosen"></span>
          <input id="q-tag-in" type="text" placeholder="Gõ tag rồi Enter" autocomplete="off" autocapitalize="off" enterkeyhint="done"></div>
        <div class="sugg" aria-label="Tag đã dùng"></div>` : ''}
        <div class="sheet-actions">
          <button type="button" class="btn ghost" data-q="skip">${idx + 1 < n ? 'Bỏ ảnh này' : 'Đóng'}</button>
          ${ready ? `<button type="button" class="btn ghost" data-q="again">Lưu, chọn thêm ở ảnh này</button>
          <button type="submit" class="btn primary">${idx + 1 < n ? 'Lưu & ảnh tiếp' : 'Lưu'}</button>` : ''}
        </div>
      </form>`;
    if (ready) drawTags();
  }

  const drawTags = () => {
    const tagIn = dlg.querySelector('#q-tag-in');
    if (!tagIn) return;
    dlg.querySelector('.chosen').innerHTML = tags.map((t) => `<button type="button" class="tag on sm" data-rm="${esc(t)}" aria-label="Bỏ tag ${esc(t)}">${esc(t)} ×</button>`).join('');
    const typed = normTag(tagIn.value);
    dlg.querySelector('.sugg').innerHTML = allTags.filter((t) => !tags.includes(t) && (!typed || t.includes(typed))).slice(0, 10)
      .map((t) => `<button type="button" class="tag sm" data-add="${esc(t)}">+ ${esc(t)}</button>`).join('');
  };
  const addTyped = () => {
    const tagIn = dlg.querySelector('#q-tag-in');
    if (!tagIn) return;
    for (const part of tagIn.value.split(',')) { const t = normTag(part); if (t && !tags.includes(t)) tags.push(t); }
    tagIn.value = '';
    drawTags();
  };

  const next = () => {
    idx += 1;
    tags = [];
    if (idx >= items.length) { dlg.close(); return; }
    setupItem();
    draw();
  };

  const save = async (stay) => {
    addTyped();
    const text = (dlg.querySelector('#q-text')?.value || '').trim();
    if (!text) { toast('Chưa có đoạn nào để lưu'); return; }
    const page = parseInt(dlg.querySelector('#q-page')?.value, 10) || null;
    try {
      await saveHighlight({
        source: 'paper', bookId, bookTitle: paperTitle(pb), genre: pb.genre, page, text, rects: [],
        note: dlg.querySelector('#q-note')?.value || '', tags,
      });
      S.highlights = await loadHighlights();
      saved += 1;
      toast('Đã lưu đoạn tâm đắc');
      if (stay) { a = -1; b = -1; mode = 'pick'; draw(); } else next();
    } catch { toast('Không lưu được'); }
  };

  dlg.addEventListener('click', (e) => {
    const s = e.target.closest('[data-s]');
    if (s) {
      const i = Number(s.dataset.s);
      if (a < 0 || b >= 0) { a = i; b = -1; } else b = i;
      const keepNote = dlg.querySelector('#q-note')?.value;
      const keepPage = dlg.querySelector('#q-page')?.value;
      addTyped();
      draw();
      if (keepNote != null) dlg.querySelector('#q-note').value = keepNote;
      if (keepPage != null) dlg.querySelector('#q-page').value = keepPage;
      return;
    }
    const q = e.target.closest('[data-q]')?.dataset.q;
    const rm = e.target.closest('[data-rm]');
    const add = e.target.closest('[data-add]');
    if (rm) { tags = tags.filter((t) => t !== rm.dataset.rm); drawTags(); }
    if (add) { tags.push(add.dataset.add); drawTags(); }
    if (q === 'retry') { const it = items[idx]; it.state = 'busy'; draw(); runOcr(it); }
    if (q === 'manual') { items[idx].state = 'manual'; draw(); dlg.querySelector('#q-text')?.focus(); }
    if (q === 'pick' || q === 'marked') { mode = q; a = -1; b = -1; draw(); }
    if (q === 'skip') next();
    if (q === 'again') save(true);
  });
  dlg.addEventListener('keydown', (e) => {
    if (e.target.id === 'q-tag-in' && (e.key === 'Enter' || e.key === ',')) { e.preventDefault(); addTyped(); }
  });
  dlg.addEventListener('input', (e) => { if (e.target.id === 'q-tag-in') { if (e.target.value.includes(',')) addTyped(); else drawTags(); } });
  dlg.addEventListener('submit', (e) => { e.preventDefault(); save(false); });
  dlg.addEventListener('close', () => {
    closed = true;
    items.forEach((it) => URL.revokeObjectURL(it.url));
    dlg.remove();
    if (saved) { scheduleSync(3000); if (!S.reader) renderView(); }
  });
  setupItem();
  draw();
  dlg.showModal();
}

export { openQuoteEditor, openShareSheet, removeQuote, toggleQuotes, readShareParams, fmtDate, filteredArticles, notesHead, renderArticles, artListHtml, addFromInput, openArticleEditor, fillPodcast, filteredHighlights, renderHighlights, hlCardHtml, hlListHtml, openHighlightFromList, removeHighlight, onReaderSelection, openHighlightEditor, openQuoteBatch };
