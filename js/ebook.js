// Trình đọc sách dàn lại chữ (EPUB, MOBI, PRC, AZW3) dựa trên foliate-js.
// Cùng giao diện với trình đọc PDF (thanh trên/dưới tự ẩn, chạm cạnh để lật), khác ở chỗ chữ tự dàn theo màn hình:
// đổi được cỡ chữ, font, giãn dòng, kiểu đọc lật trang / cuộn dọc.
// "Trang" ở đây là trang quy đổi: 1 trang ≈ 1.500 byte nội dung, không đổi theo cỡ màn hình hay cỡ chữ,
// nên tiến độ và thống kê giữa Fold, tablet và laptop vẫn khớp nhau.
import '../vendor/foliate/view.js';
import { Overlayer } from '../vendor/foliate/overlayer.js';
import { esc, icon, toast, themeSegHtml, markThemeSeg, bookmarkListHtml, fillSlider } from './ui.js';
import { Listener, buildDomChunk } from './tts.js';
import { getSpreadMode, setSpreadMode, wantDouble, spreadRowHtml, markSpreadRow, nextSpreadMode } from './spread.js';
import { FONTS, FONT_KEYS, fontPref, fontStack, fontFaceCss, setFont } from './fonts.js';

export const REFLOW_FORMATS = ['epub', 'mobi', 'prc', 'azw3', 'azw'];
export const REFLOW_DEFAULT = { size: 100, font: 'serif', spacing: 'normal', flow: 'paginated' };
const SPACING = { tight: 1.35, normal: 1.6, loose: 1.9 };
const SIZE_MIN = 70;
const SIZE_MAX = 220;
const END_FRACTION = 0.995;

// Sách tải trên mạng có thể chứa mã JavaScript: bỏ hết trước khi hiển thị (lớp chặn thứ hai, sau CSP).
function stripScripts(s) {
  if (typeof s !== 'string') return s;
  return s
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
}

// Font đang dùng: lựa chọn chung của app trên máy này (Cài đặt → Font chữ); chưa chọn thì theo tuỳ chọn chữ cũ của sách.
const curFont = (st) => fontPref() || (FONTS[st.font] ? st.font : 'serif');

function contentCss(st, c) {
  const font = curFont(st);
  const size = Math.round(16 * (st.size / 100) * 10) / 10;
  const lh = SPACING[st.spacing] || SPACING.normal;
  return `
    ${fontFaceCss(font)}
    @namespace epub "http://www.idpf.org/2007/ops";
    html { color-scheme: ${c.dark ? 'dark' : 'light'}; font-size: ${size}px !important; }
    html, body { background: transparent !important; color: ${c.text} !important; }
    body { font-family: ${fontStack(font)} !important; font-size: 1rem !important; }
    body * { color: inherit !important; background-color: transparent !important; font-family: inherit !important; }
    a:link, a:visited, a * { color: ${c.accent} !important; }
    p, li, blockquote, dd, dt, td { font-size: inherit !important; line-height: ${lh} !important; }
    div, span { line-height: ${lh} !important; }
    p { text-align: justify; -webkit-hyphens: auto; hyphens: auto; widows: 2; orphans: 2; }
    [align="left"] { text-align: left; } [align="right"] { text-align: right; } [align="center"] { text-align: center; }
    img, svg, video { max-width: 100% !important; height: auto; }
    pre { white-space: pre-wrap !important; }
    ::selection { background: rgb(250 204 21 / .45); }
    ::highlight(tts) { background-color: ${c.dark ? 'rgb(147 180 247 / .32)' : 'rgb(37 99 235 / .22)'}; }
    aside[epub|type~="endnote"], aside[epub|type~="footnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
  `;
}

// Đoạn chữ đầu của vùng đang hiện (cho dấu trang): chèn khoảng trắng giữa các khối, bỏ tên chương nếu trùng nhãn.
function excerptOf(range, chapter) {
  try {
    const frag = range?.cloneContents?.();
    if (!frag) return '';
    frag.querySelectorAll('p, div, li, br, h1, h2, h3, h4, h5, h6, blockquote').forEach((el) => el.append(' '));
    let t = frag.textContent.replace(/\s+/g, ' ').trim();
    if (chapter && t.startsWith(chapter)) t = t.slice(chapter.length).trim();
    return t.slice(0, 140);
  } catch { return ''; }
}

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n, d) => cs.getPropertyValue(n).trim() || d;
  return {
    dark: document.documentElement.dataset.theme === 'dark',
    text: v('--text', '#15171A'),
    accent: v('--accent', '#2563EB'),
  };
}

const metaText = (x) => {
  if (!x) return '';
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) return x.map(metaText).filter(Boolean).join(', ');
  if (x.name) return metaText(x.name);
  const k = Object.keys(x);
  return k.length ? String(x[k[0]]) : '';
};

export class EbookReader {
  /**
   * o: { title, subtitle, style, startCfi, startFraction, onPosition(pos), onActivity(), onStyleChange(style), onEnd(),
   *      highlights() -> [{ id, cfi }], onSelection(action, { page, text, cfi, rects }), onHighlightTap(id),
   *      bookmarks() -> [{ id, page, cfi, label, excerpt }], addBookmark(rec), removeBookmarks(ids),
   *      ttsRate, onTtsRate(v), onListen(on) }
   * pos: { page, last, total, finished, cfi, fraction }
   */
  constructor(host, o) {
    this.host = host;
    this.o = { kind: 'text', dir: 'ltr', ...o };
    this.mode = o.layout || getSpreadMode(); // Tự xoay 1/2 trang (v1.27.0), riêng từng máy
    this.st = { ...REFLOW_DEFAULT, ...(o.style || {}) };
    this.closed = false;
    this.loc = null;
    this.drawn = new Map(); // cfi -> id của highlight đã vẽ
    this.build();
  }

  // ---------- Giao diện ----------
  build() {
    this.host.innerHTML = `
      <div class="rd eb" data-kind="text" data-dir="ltr">
        <div class="rd-head">
          <header class="rd-top">
            <a class="icon-btn" href="#/" aria-label="Về thư viện">${icon('back')}</a>
            <div class="rd-title"><strong>${esc(this.o.title)}</strong><span class="rd-sub">${esc(this.o.subtitle || '')}</span></div>
            <button type="button" class="icon-btn rd-tts-btn" aria-label="Nghe sách">${icon('headphones')}</button>
            <button type="button" class="icon-btn rd-bm" aria-label="Dấu trang" aria-pressed="false">${icon('bookmark')}</button>
            <button type="button" class="icon-btn eb-toc-btn" aria-label="Mục lục và dấu trang">${icon('toc')}</button>
            <button type="button" class="icon-btn rd-more" aria-label="Chữ & kiểu đọc" aria-expanded="false">${icon('font')}</button>
          </header>
          <div class="rd-panel" hidden>
            <div class="seg" role="group" aria-label="Cỡ chữ">
              <span class="seg-label">Cỡ chữ</span>
              <button type="button" data-size="-1" aria-label="Chữ nhỏ hơn">A−</button>
              <span class="eb-size tnum" aria-live="polite"></span>
              <button type="button" data-size="1" aria-label="Chữ to hơn">A+</button>
            </div>
            <div class="seg" role="group" aria-label="Font chữ">
              <span class="seg-label">Font</span>
              ${FONT_KEYS.map((k) => `<button type="button" data-font="${k}" style="font-family:${FONTS[k].stack.replace(/"/g, "'")}">${FONTS[k].label}</button>`).join('')}
            </div>
            <div class="seg" role="group" aria-label="Giãn dòng">
              <span class="seg-label">Giãn dòng</span>
              <button type="button" data-spacing="tight">Hẹp</button>
              <button type="button" data-spacing="normal">Vừa</button>
              <button type="button" data-spacing="loose">Rộng</button>
            </div>
            <div class="seg" role="group" aria-label="Kiểu đọc">
              <span class="seg-label">Kiểu đọc</span>
              <button type="button" data-flow="paginated">Lật trang</button>
              <button type="button" data-flow="scrolled">Cuộn dọc</button>
            </div>
            ${themeSegHtml()}
            ${spreadRowHtml()}
            <div class="inline-btns"><button type="button" class="btn ghost rd-recap-btn">Tóm tắt tới đây</button></div>
          </div>
        </div>
        <div class="rd-stage" aria-label="Nội dung sách"></div>
        <div class="rd-msg" hidden><p></p><button type="button" class="btn"></button></div>
        <div class="rd-mini tnum" aria-hidden="true"></div>
        <div class="rd-selbar has-grow" role="toolbar" aria-label="Thao tác với đoạn chữ đã chọn" hidden>
          <div class="sel-grow">
            <button type="button" data-grow="sentence">Cả câu</button>
            <button type="button" data-grow="para">Cả đoạn</button>
          </div>
          <div class="sel-main">
          <button type="button" data-sel="highlight">${icon('marker', 18)}<span>Highlight</span></button>
          <button type="button" data-sel="note">${icon('note', 18)}<span>Ghi chú</span></button>
          <button type="button" data-sel="listen">${icon('headphones', 18)}<span>Nghe</span></button>
          <button type="button" data-sel="search">${icon('search', 18)}<span>Tìm Google</span></button>
          <button type="button" data-sel="copy">${icon('copy', 18)}<span>Sao chép</span></button>
          </div>
        </div>
        <footer class="rd-bottom">
          <button type="button" class="nav-btn rd-left" aria-label="Trang trước">${icon('back')}<span>Trang trước</span></button>
          <div class="rd-mid">
            <input type="range" class="rd-slider" min="0" max="1000" value="0" aria-label="Đến vị trí">
            <button type="button" class="rd-label tnum" aria-label="Mở mục lục"></button>
          </div>
          <button type="button" class="nav-btn rd-right" aria-label="Trang sau"><span>Trang sau</span>${icon('next')}</button>
        </footer>
      </div>`;
    const $ = (s) => this.host.querySelector(s);
    this.root = $('.rd');
    this.stage = $('.rd-stage');
    this.msgEl = $('.rd-msg');
    this.sub = $('.rd-sub');
    this.slider = $('.rd-slider');
    this.label = $('.rd-label');
    this.mini = $('.rd-mini');
    this.head = $('.rd-head');
    this.foot = $('.rd-bottom');
    this.panel = $('.rd-panel');
    this.btnMore = $('.rd-more');
    this.btnBm = $('.rd-bm');
    this.selBar = $('.rd-selbar');
    this.applyPanel();
  }

  applyPanel() {
    const st = this.st;
    this.panel.querySelector('.eb-size').textContent = `${st.size}%`;
    this.panel.querySelector('[data-size="-1"]').disabled = st.size <= SIZE_MIN;
    this.panel.querySelector('[data-size="1"]').disabled = st.size >= SIZE_MAX;
    for (const k of ['font', 'spacing', 'flow']) {
      const cur = k === 'font' ? curFont(st) : st[k];
      this.panel.querySelectorAll(`[data-${k}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[k] === cur)));
    }
    this.root.classList.toggle('eb-scrolled', st.flow === 'scrolled');
    markThemeSeg(this.panel);
    markSpreadRow(this.panel, this.mode);
  }

  setStatus(text) { this.sub.textContent = text; }

  showMsg(text, btnLabel, onBtn) {
    this.msgEl.hidden = false;
    this.msgEl.querySelector('p').textContent = text;
    const b = this.msgEl.querySelector('button');
    b.hidden = !btnLabel;
    if (btnLabel) { b.textContent = btnLabel; b.onclick = onBtn; }
  }
  hideMsg() { this.msgEl.hidden = true; }

  // ---------- Highlight ----------
  // Vẽ lại theo danh sách mới nhất: xoá cái đã bị xoá, thêm cái mới.
  refreshHighlights() {
    if (!this.view) return;
    const list = (this.o.highlights?.() || []).filter((h) => h.cfi);
    const next = new Map(list.map((h) => [h.cfi, h.id]));
    for (const cfi of this.drawn.keys()) if (!next.has(cfi)) this.view.deleteAnnotation({ value: cfi }).catch?.(() => {});
    for (const [cfi] of next) if (!this.drawn.has(cfi)) this.view.addAnnotation({ value: cfi }).catch?.(() => {});
    this.drawn = next;
  }

  onSelChange(doc, index) {
    const sel = doc.getSelection?.();
    const text = sel && !sel.isCollapsed && sel.rangeCount ? sel.toString().replace(/\s+/g, ' ').trim() : '';
    if (text) {
      clearTimeout(this.selHideTimer);
      this.sel = { doc, index, range: sel.getRangeAt(0).cloneRange(), text, grown: !!this.growText && text === this.growText };
      this.selBar.hidden = false;
      this.placeSelBar();
      clearTimeout(this.hideTimer);
      this.root.classList.add('immersive');
    } else if (this.sel && this.sel.doc === doc && !this.selBarBusy) {
      clearTimeout(this.selHideTimer);
      this.selHideTimer = setTimeout(() => { if (!this.selBarBusy) this.hideSelBar(); }, 450);
    }
  }

  // Thanh thao tác ngay dưới đoạn đã chọn (chừa chỗ cho núm kéo của Android); không vừa thì đặt lên trên, rồi tới cuối màn.
  placeSelBar() {
    const s = this.sel;
    const bar = this.selBar;
    if (!s || bar.hidden) return;
    const fr = s.doc.defaultView?.frameElement?.getBoundingClientRect();
    const root = this.root.getBoundingClientRect();
    let rects = [...s.range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    // Phần chọn kéo sang trang sau (vd "Cả đoạn"): chỉ đặt thanh theo phần đang nhìn thấy.
    if (fr) {
      const seen = rects.filter((r) => r.right + fr.left > root.left && r.left + fr.left < root.right);
      if (seen.length) rects = seen;
    }
    if (!fr || !rects.length) return;
    const top = Math.min(...rects.map((r) => r.top)) + fr.top - root.top;
    const bottom = Math.max(...rects.map((r) => r.bottom)) + fr.top - root.top;
    const left = Math.min(...rects.map((r) => r.left)) + fr.left - root.left;
    const right = Math.max(...rects.map((r) => r.right)) + fr.left - root.left;
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    const HANDLE = 40;
    let y;
    if (bottom + HANDLE + bh + 8 <= root.height) y = bottom + HANDLE;
    else if (top - bh - 16 >= 8) y = top - bh - 16;
    else { bar.classList.remove('float'); bar.style.left = ''; bar.style.top = ''; return; }
    const x = Math.min(Math.max(8, (left + right) / 2 - bw / 2), Math.max(8, root.width - bw - 8));
    bar.classList.add('float');
    bar.style.left = `${Math.round(x)}px`;
    bar.style.top = `${Math.round(y)}px`;
  }

  hideSelBar() {
    clearTimeout(this.selHideTimer);
    this.sel = null;
    this.growText = '';
    this.selBarBusy = false;
    if (this.selBar) this.selBar.hidden = true;
  }

  // Phần chọn dùng khi bấm nút: chọn bằng tay thì cắt gọn trong trang đang xem (thấy gì lưu nấy);
  // chọn bằng "Cả câu"/"Cả đoạn" thì giữ trọn, kể cả phần nằm ở trang sau.
  effSel(s) {
    const vis = this.visRange;
    if (!s || s.grown || !vis || vis.startContainer?.ownerDocument !== s.doc) return { range: s?.range, text: s?.text };
    try {
      const r = s.range.cloneRange();
      if (r.compareBoundaryPoints(Range.END_TO_END, vis) > 0) r.setEnd(vis.endContainer, vis.endOffset);
      if (r.compareBoundaryPoints(Range.START_TO_START, vis) < 0) r.setStart(vis.startContainer, vis.startOffset);
      const text = r.toString().replace(/\s+/g, ' ').trim();
      if (!r.collapsed && text) return { range: r, text };
    } catch { /* bỏ qua */ }
    return { range: s.range, text: s.text };
  }

  // Mở rộng phần chọn ra cả câu / cả đoạn, không cần kéo tay.
  grow(kind) {
    const s = this.sel;
    if (!s) return;
    const r = kind === 'para' ? paraRange(s.doc, s.range) : sentenceRange(s.doc, s.range);
    if (!r) return;
    const text = r.toString().replace(/\s+/g, ' ').trim();
    if (!text) return;
    this.growText = text;
    try { const sel = s.doc.getSelection(); sel.removeAllRanges(); sel.addRange(r); } catch { /* bỏ qua */ }
    this.sel = { ...s, range: r.cloneRange(), text, grown: true };
    this.placeSelBar();
  }

  // ---------- Dấu trang ----------
  currentBookmarks() {
    if (!this.loc) return [];
    const { page, last } = this.loc;
    return (this.o.bookmarks?.() || []).filter((m) => m.page >= page && m.page <= last);
  }
  refreshBookmarks() {
    const on = this.currentBookmarks().length > 0;
    this.btnBm.setAttribute('aria-pressed', String(on));
    this.btnBm.setAttribute('aria-label', on ? 'Bỏ dấu trang' : 'Đánh dấu chỗ này');
  }
  async toggleBookmark() {
    if (!this.loc) return;
    const cur = this.currentBookmarks();
    if (cur.length) {
      await this.o.removeBookmarks?.(cur.map((m) => m.id));
      toast('Đã bỏ dấu trang');
    } else {
      const l = this.loc;
      await this.o.addBookmark?.({ page: l.page, cfi: l.cfi, fraction: l.fraction, label: l.chapter || `Trang ${l.page}`, excerpt: l.excerpt });
      toast('Đã đánh dấu chỗ này');
    }
    this.refreshBookmarks();
  }

  // ---------- Mở sách ----------
  // file: File/Blob của sách (đã có tên để nhận dạng định dạng).
  async open(file) {
    this.showMsg('Đang mở sách…');
    const view = document.createElement('foliate-view');
    view.className = 'eb-view';
    this.view = view;
    this.stage.appendChild(view);
    await view.open(file);
    if (this.closed) { try { view.close(); } catch { /* bỏ qua */ } return; }
    // Không tự lật / trượt trang khi đang bôi chọn chữ (sửa lỗi "trượt tay" ở sách có đoạn văn dài).
    view.renderer?.setAttribute?.('no-select-turn', '');
    this.book = view.book;
    this.book.transformTarget?.addEventListener('data', ({ detail }) => {
      if (/html|xml|svg/i.test(detail.type || '')) {
        detail.data = Promise.resolve(detail.data).then(stripScripts).catch(() => '');
      }
    });
    view.addEventListener('relocate', (e) => this.onRelocate(e.detail));
    // Nghe sách: người dùng tự lật trang / nhảy chương thì đọc lại từ đầu phần mới.
    // Lật do chính chức năng nghe (ttsMoving) hoặc do đổi cỡ chữ/xoay màn ('anchor') thì bỏ qua.
    view.renderer?.addEventListener('relocate', (e) => {
      if (!this.tts?.active || this.ttsMoving) return;
      if (['page', 'snap', 'scroll', 'navigation'].includes(e.detail?.reason)) this.tts.viewChanged();
    });
    view.addEventListener('load', (e) => this.onDocLoad(e.detail.doc, e.detail.index));
    // Highlight: mỗi khi một chương được dựng thì vẽ lại các highlight của sách; chạm vào highlight để sửa.
    view.addEventListener('create-overlay', () => {
      for (const h of this.o.highlights?.() || []) if (h.cfi) view.addAnnotation({ value: h.cfi }).catch?.(() => {});
    });
    view.addEventListener('draw-annotation', (e) => e.detail.draw(Overlayer.highlight, { color: '#F5B800' }));
    view.addEventListener('show-annotation', (e) => {
      const h = (this.o.highlights?.() || []).find((x) => x.cfi === e.detail.value);
      if (!h) return;
      this.tapBlockUntil = Date.now() + 500;
      this.o.onHighlightTap?.(h.id);
    });
    this.drawn = new Map((this.o.highlights?.() || []).filter((h) => h.cfi).map((h) => [h.cfi, h.id]));
    this.applyLayout();
    this.applyStyles();
    const startTarget = this.o.startCfi || (this.o.startFraction > 0 ? { fraction: this.o.startFraction } : null);
    await view.init({ lastLocation: startTarget, showTextStart: false });
    if (this.closed) return;
    this.hideMsg();
    this.bind();
    this.showChrome(2500);
  }

  meta() {
    const m = this.book?.metadata || {};
    return { title: metaText(m.title), author: metaText(m.author) };
  }

  async getCover() {
    try { return (await this.book?.getCover?.()) || null; } catch { return null; }
  }

  applyLayout() {
    const r = this.view?.renderer;
    if (!r) return;
    r.setAttribute('flow', this.st.flow);
    r.setAttribute('gap', '6%');
    r.setAttribute('margin', '40px');
    r.setAttribute('max-inline-size', '680px');
    r.setAttribute('max-column-count', '2');
    this.applyColumns();
  }

  // v1.27.0: 1 hay 2 cột theo Tự xoay (cầm ngang 2, cầm dọc 1) hoặc theo lựa chọn tay. Cuộn dọc luôn 1 cột.
  applyColumns() {
    const r = this.view?.renderer;
    if (!r) return;
    const n = this.st.flow !== 'scrolled' && wantDouble(this.mode) ? '2' : '1';
    if (r.getAttribute('column-count') !== n) r.setAttribute('column-count', n);
  }

  columnCount() {
    return Number(this.view?.renderer?.getAttribute('column-count') || 1);
  }

  applyStyles() {
    this.view?.renderer?.setStyles?.(contentCss(this.st, themeColors()));
  }

  setStyle(key, value) {
    if (key === 'size') this.st.size = Math.min(SIZE_MAX, Math.max(SIZE_MIN, this.st.size + value * 10));
    else this.st[key] = value;
    this.applyPanel();
    if (key === 'flow') this.applyLayout(); else this.applyStyles();
    this.o.onStyleChange?.({ ...this.st });
  }

  // ---------- Vị trí ----------
  onRelocate(d) {
    if (this.closed) return;
    const total = Math.max(1, d.location?.total || 1);
    const page = Math.min(total, Math.max(1, (d.location?.current ?? 0) + 1));
    const last = Math.min(total, Math.max(page, d.location?.next ?? page));
    const fraction = Math.min(1, Math.max(0, d.fraction || 0));
    const finished = fraction >= END_FRACTION;
    const chapter = d.tocItem?.label?.trim() || '';
    this.loc = { page, last, total, fraction, cfi: d.cfi, chapter, excerpt: excerptOf(d.range, chapter) };
    this.visRange = d.range || null;
    const pct = Math.round(fraction * 100);
    this.label.textContent = `${this.loc.chapter ? `${this.loc.chapter} · ` : ''}${pct}%`;
    this.mini.textContent = `${pct}%`;
    if (!this.dragging) this.slider.value = String(Math.round(fraction * 1000));
    fillSlider(this.slider);
    this.o.onActivity?.();
    this.o.onPosition?.({ page, last, total, finished, cfi: d.cfi, fraction, chapter });
    this.refreshBookmarks();
    if (this.sel) this.placeSelBar();
  }

  // Về chỗ đang đọc đã lưu (v1.24.0).
  goToSaved(rec) {
    if (!rec) return;
    this.view?.goTo(rec.cfi || { fraction: rec.fraction || 0 }).catch(() => {});
    this.hideChrome();
  }

  // ---------- Thanh trên/dưới tự ẩn ----------
  showChrome(ms = 4000) {
    this.root.classList.remove('immersive');
    this.armHide(ms);
  }
  hideChrome() {
    if (!this.panel.hidden || this.dragging || !this.msgEl.hidden) return;
    clearTimeout(this.hideTimer);
    this.root.classList.add('immersive');
  }
  armHide(ms = 4000) {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.hideChrome(), ms);
  }

  // ---------- Điều hướng ----------
  async next() {
    if (!this.view) return;
    this.o.onActivity?.();
    if ((this.loc?.fraction || 0) >= END_FRACTION && this.view.renderer?.atEnd) { this.o.onEnd?.(); return; }
    await this.view.next();
  }
  async prev() {
    if (!this.view) return;
    this.o.onActivity?.();
    await this.view.prev();
  }
  left() { this.hideChrome(); return this.book?.dir === 'rtl' ? this.next() : this.prev(); }
  right() { this.hideChrome(); return this.book?.dir === 'rtl' ? this.prev() : this.next(); }

  // ---------- Nghe sách ----------
  openListen(hint) {
    if (!this.view) return;
    this.tts ||= new Listener(this, {
      rate: this.o.ttsRate,
      onRate: (v) => { this.o.ttsRate = v; this.o.onTtsRate?.(v); },
      onListen: (on, engine) => this.o.onListen?.(on, engine),
      onActivity: () => this.o.onActivity?.(),
      onEnd: () => this.o.onEnd?.(),
      title: this.o.title,
      cloudConfig: () => this.o.ttsCloudConfig?.(),
      onCloudUsage: (n) => this.o.onTtsCloudUsage?.(n),
    });
    this.hideChrome();
    this.tts.open(hint);
  }

  // Câu chứa điểm bắt đầu của đoạn chữ đã chọn (hoặc câu đầu tiên sau điểm đó).
  ttsFind(hint, chunk) {
    if (!hint?.node || !chunk?.sentences) return -1;
    const doc = hint.node.ownerDocument;
    const same = (x) => x.range && x.range.startContainer.ownerDocument === doc;
    let i = chunk.sentences.findIndex((x) => { try { return same(x) && x.range.isPointInRange(hint.node, hint.offset); } catch { return false; } });
    if (i < 0) i = chunk.sentences.findIndex((x) => { try { return same(x) && x.range.comparePoint(hint.node, hint.offset) < 0; } catch { return false; } });
    return i;
  }

  bookLang() {
    const l = this.book?.metadata?.language;
    const s = String(Array.isArray(l) ? l[0] : l || '').toLowerCase();
    return s.startsWith('vi') ? 'vi' : s.startsWith('en') ? 'en' : undefined;
  }

  // ---------- Tóm tắt tới đây (v1.33.0) ----------
  // Các chương trước chương đang mở lấy trọn; chương đang mở chỉ lấy tới chỗ đang hiện. Không đụng tới phần sau.
  async recapSource() {
    const secs = this.book?.sections || [];
    const c = this.ttsContents();
    if (!secs.length || !c?.doc) return null;
    const cur = c.index ?? 0;
    const clean = (doc) => { doc.querySelectorAll('script,style,noscript').forEach((x) => x.remove()); return (doc.body?.textContent || '').replace(/\s+/g, ' ').trim(); };
    return {
      kind: 'epub', cur, sizes: secs.map((x) => x.size || 0), page: this.loc?.page || 1,
      sectionText: async (i) => {
        if (i === cur) {
          const range = this.view.lastLocation?.range;
          const doc = c.doc;
          if (!range) return '';
          const r = doc.createRange();
          r.setStart(doc.body, 0);
          try { r.setEnd(range.endContainer, range.endOffset); } catch { return ''; }
          return r.toString().replace(/\s+/g, ' ').trim();
        }
        const s = secs[i];
        if (s.linear === 'no') return '';
        try { return clean(await s.createDocument()); } catch { return ''; }
      },
    };
  }

  ttsContents() { return this.view?.renderer?.getContents?.()?.[0] || null; }

  // Đoạn đọc = chương đang mở (một file HTML trong sách), từ đầu vùng đang hiện ('view') hoặc từ đầu chương ('start').
  async ttsChunk(mode) {
    const c = this.ttsContents();
    if (!c?.doc) return null;
    const range = mode === 'view' ? this.view.lastLocation?.range : null;
    return buildDomChunk(c.doc, range, this.bookLang());
  }

  // Sang chương sau. Hết sách thì trả về false.
  async ttsAdvance() {
    const r = this.view?.renderer;
    if (!r || this.closed) return false;
    const before = this.ttsContents()?.index;
    this.ttsMoving = true;
    try { await r.nextSection(); } catch { /* bỏ qua */ } finally { this.ttsMoving = false; }
    const after = this.ttsContents()?.index;
    return !this.closed && after != null && after !== before;
  }

  // v1.28.0: ⏮ ở câu đầu đoạn đang đọc → câu trước trong chương (dựng lại cả chương), hoặc câu cuối chương trước.
  async ttsRetreat(chunk) {
    const c = this.ttsContents();
    if (!c?.doc || this.closed) return null;
    const lang = this.bookLang();
    const cur = chunk?.sentences?.[0]?.range;
    if (cur && cur.startContainer?.ownerDocument === c.doc) {
      const full = buildDomChunk(c.doc, null, lang);
      const cmp = (s) => { try { return s.range ? s.range.compareBoundaryPoints(0 /* START_TO_START */, cur) : 1; } catch { return 1; } };
      const j = full.sentences.findIndex((s) => cmp(s) >= 0);
      const at = j < 0 ? full.sentences.length : j;
      // Đoạn đang đọc bắt đầu đúng đầu một câu → câu trước là at-1; bắt đầu giữa câu → câu chứa nó là at-1, câu trước là at-2.
      const target = j >= 0 && cmp(full.sentences[j]) === 0 ? at - 1 : at - 2;
      if (target >= 0) return { chunk: full, idx: target };
    }
    const r = this.view?.renderer;
    if (!r) return null;
    const before = c.index;
    this.ttsMoving = true;
    try { await r.prevSection(); } catch { /* bỏ qua */ } finally { this.ttsMoving = false; }
    const c2 = this.ttsContents();
    if (this.closed || !c2?.doc || c2.index === before) return null;
    const prev = buildDomChunk(c2.doc, null, lang);
    return prev.sentences.length ? { chunk: prev, idx: prev.sentences.length - 1 } : null;
  }

  ttsInView(range) {
    const rect = [...(range.getClientRects?.() || [])].find((x) => x.width > 0 && x.height > 0);
    const fr = range.startContainer?.ownerDocument?.defaultView?.frameElement?.getBoundingClientRect();
    if (!rect || !fr) return true;
    const sr = this.stage.getBoundingClientRect();
    const x = fr.left + rect.left + 1;
    const y = fr.top + rect.top + 1;
    const yEnd = fr.top + rect.bottom - 1;
    return x >= sr.left && x <= sr.right && y >= sr.top && yEnd <= sr.bottom;
  }

  ttsShow(s) {
    const range = s?.range;
    if (!range) { this.ttsClear(); return; }
    const win = range.startContainer?.ownerDocument?.defaultView;
    try { if (win?.CSS?.highlights && win.Highlight) win.CSS.highlights.set('tts', new win.Highlight(range)); } catch { /* trình duyệt cũ */ }
    if (this.ttsInView(range)) return;
    // Câu đang đọc nằm ở trang sau: lật tới (đánh dấu để không bị coi là người dùng tự lật).
    this.ttsMoving = true;
    Promise.resolve(this.view.renderer.scrollToAnchor(range)).catch(() => {}).finally(() => { this.ttsMoving = false; });
  }

  ttsClear() {
    try { this.ttsContents()?.doc?.defaultView?.CSS?.highlights?.delete('tts'); } catch { /* bỏ qua */ }
  }

  ttsChapterKey() {
    const t = this.view?.lastLocation?.tocItem;
    return t?.href || t?.label || `#${this.ttsContents()?.index ?? 0}`;
  }

  ttsHit(t, chunk) {
    const cr = t?.doc?.caretRangeFromPoint?.(t.x, t.y);
    if (!cr || !chunk?.sentences) return -1;
    return chunk.sentences.findIndex((s) => {
      try { return s.range && s.range.startContainer.ownerDocument === t.doc && s.range.isPointInRange(cr.startContainer, cr.startOffset); } catch { return false; }
    });
  }

  // ---------- Mục lục & Dấu trang ----------
  openToc(tab = 'toc') {
    document.querySelector('dialog.eb-toc')?.remove();
    const cur = this.loc?.chapter || '';
    const items = [];
    const walk = (list, depth) => {
      for (const it of list || []) {
        if (it.label) items.push({ label: String(it.label).trim(), href: it.href, depth });
        walk(it.subitems, depth + 1);
      }
    };
    walk(this.book?.toc || [], 0);
    const dlg = document.createElement('dialog');
    dlg.className = 'sheet eb-toc';
    dlg.setAttribute('aria-label', 'Mục lục và dấu trang');
    const draw = () => {
      const bms = this.o.bookmarks?.() || [];
      dlg.innerHTML = `
      <div class="sheet-body">
        <div class="seg-tabs" role="tablist">
          <button type="button" role="tab" data-tab="toc" class="${tab === 'toc' ? 'on' : ''}" aria-selected="${tab === 'toc'}">Mục lục</button>
          <button type="button" role="tab" data-tab="bm" class="${tab === 'bm' ? 'on' : ''}" aria-selected="${tab === 'bm'}">Dấu trang${bms.length ? ` (${bms.length})` : ''}</button>
        </div>
        <p class="muted sm tnum">Đang đọc ${Math.round((this.loc?.fraction || 0) * 100)}% · trang quy đổi ${this.loc?.page || 1} / ${this.loc?.total || 1}</p>
        ${tab === 'bm' ? bookmarkListHtml(bms) : items.length ? `<ol class="eb-toc-list">${items.map((it, i) => `
          <li><button type="button" data-i="${i}" style="padding-left:${12 + Math.min(it.depth, 4) * 16}px"${it.label === cur ? ' aria-current="true"' : ''}>${esc(it.label)}</button></li>`).join('')}</ol>`
        : '<p class="muted">Sách này không có mục lục. Kéo thanh dưới cùng để tới vị trí bất kỳ.</p>'}
        ${tab === 'toc' ? '<p class="muted xs">Trang quy đổi: 1 trang ≈ 1.500 ký tự, không đổi theo cỡ chữ hay cỡ màn hình, dùng để tính tiến độ và thống kê.</p>' : ''}
        <div class="sheet-actions"><button type="button" class="btn ghost" data-x="close">Đóng</button></div>
      </div>`;
    };
    draw();
    document.body.appendChild(dlg);
    dlg.addEventListener('click', async (e) => {
      if (e.target.closest('[data-x="close"]')) { dlg.close(); return; }
      const t = e.target.closest('[data-tab]');
      if (t) { tab = t.dataset.tab; draw(); return; }
      const del = e.target.closest('[data-bm-del]');
      if (del) { await this.o.removeBookmarks?.([del.dataset.bmDel]); draw(); this.refreshBookmarks(); return; }
      const go = e.target.closest('[data-bm]');
      if (go) {
        const m = (this.o.bookmarks?.() || []).find((x) => x.id === go.dataset.bm);
        dlg.close();
        if (m) { this.o.onJump?.(); this.view.goTo(m.cfi || { fraction: m.fraction || 0 }).catch(() => {}); }
        this.hideChrome();
        return;
      }
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const it = items[Number(b.dataset.i)];
      dlg.close();
      this.o.onJump?.();
      this.view.goTo(it.href).catch(() => {});
      this.hideChrome();
    });
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
    dlg.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'center' });
  }

  // ---------- Sự kiện ----------
  // Chạm trong trang sách (nằm trong iframe): 30% trái = trang trước, 30% phải = trang sau, giữa = hiện/ẩn thanh công cụ.
  onDocLoad(doc, index) {
    if (!doc || this.closed) return;
    let selT = null;
    doc.addEventListener('selectionchange', () => { clearTimeout(selT); selT = setTimeout(() => this.onSelChange(doc, index), 200); });
    doc.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.target.closest?.('a[href]')) return;
      const sel = doc.getSelection?.();
      if (sel && !sel.isCollapsed) return;
      if (this.sel) { this.hideSelBar(); return; }
      const fr = doc.defaultView?.frameElement;
      const x = (fr ? fr.getBoundingClientRect().left : 0) + e.clientX;
      const tap = { doc, x: e.clientX, y: e.clientY };
      // Chờ một nhịp: nếu chạm trúng highlight thì mở hộp sửa highlight, không lật trang.
      setTimeout(() => {
        if (Date.now() < (this.tapBlockUntil || 0)) return;
        const r = this.stage.getBoundingClientRect();
        const zone = (x - r.left) / Math.max(1, r.width);
        this.o.onActivity?.();
        if (this.st.flow === 'scrolled' || (zone > 0.3 && zone < 0.7)) {
          // Đang nghe: chạm vào một câu khác = đọc từ câu đó.
          if (this.tts?.tapTarget(tap)) return;
          if (this.root.classList.contains('immersive')) this.showChrome(); else this.hideChrome();
        } else if (zone <= 0.3) this.left();
        else this.right();
      }, 0);
    });
    doc.addEventListener('keydown', (e) => this.onKey(e));
  }

  onKey(e) {
    if (e.target?.closest?.('input, textarea, dialog')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); this.left(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); this.right(); }
    else if (e.key === 'PageDown' || (e.key === ' ' && this.st.flow !== 'scrolled')) { e.preventDefault(); this.next(); }
    else if (e.key === 'PageUp') { e.preventDefault(); this.prev(); }
  }

  bind() {
    const ac = new AbortController();
    this.ac = ac;
    const sig = { signal: ac.signal };
    this.root.querySelector('.rd-left').addEventListener('click', () => this.left(), sig);
    this.root.querySelector('.rd-right').addEventListener('click', () => this.right(), sig);
    this.root.querySelector('.eb-toc-btn').addEventListener('click', () => this.openToc(), sig);
    this.root.querySelector('.rd-recap-btn').addEventListener('click', () => { this.hideChrome?.(); this.o.onRecap?.(); }, sig);
    this.btnBm.addEventListener('click', () => this.toggleBookmark(), sig);
    this.root.querySelector('.rd-tts-btn').addEventListener('click', () => this.openListen(), sig);
    const keep = (e) => { this.selBarBusy = true; clearTimeout(this.selHideTimer); e.preventDefault(); };
    this.selBar.addEventListener('pointerdown', keep, sig);
    this.selBar.addEventListener('mousedown', (e) => e.preventDefault(), sig);
    this.selBar.addEventListener('click', (e) => {
      const g = e.target.closest('[data-grow]');
      if (g) { this.selBarBusy = false; this.grow(g.dataset.grow); return; }
      const b = e.target.closest('[data-sel]');
      const s0 = this.sel;
      const s = s0 ? { ...s0, ...this.effSel(s0) } : null;
      this.selBarBusy = false;
      if (b?.dataset.sel === 'listen' && s) {
        const hint = { node: s.range.startContainer, offset: s.range.startOffset };
        try { s.doc.getSelection().removeAllRanges(); } catch { /* bỏ qua */ }
        this.hideSelBar();
        this.openListen(hint);
        return;
      }
      if (b && s) {
        let cfi = null;
        try { cfi = this.view.getCFI(s.index, s.range); } catch { /* bỏ qua */ }
        this.o.onActivity?.();
        this.o.onSelection?.(b.dataset.sel, { page: this.loc?.page || 1, text: s.text, cfi, rects: [] });
      }
      try { s?.doc.getSelection().removeAllRanges(); } catch { /* bỏ qua */ }
      this.hideSelBar();
    }, sig);
    this.label.addEventListener('click', () => this.openToc(), sig);
    this.btnMore.addEventListener('click', () => {
      this.panel.hidden = !this.panel.hidden;
      this.btnMore.setAttribute('aria-expanded', String(!this.panel.hidden));
      if (this.panel.hidden) this.armHide(); else clearTimeout(this.hideTimer);
    }, sig);
    this.panel.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.size) this.setStyle('size', Number(b.dataset.size));
      else if (b.dataset.font) { setFont(b.dataset.font); this.setStyle('font', b.dataset.font); }
      else if (b.dataset.spacing) this.setStyle('spacing', b.dataset.spacing);
      else if (b.dataset.flow) this.setStyle('flow', b.dataset.flow);
      else if (b.dataset.themeSet) { window.setTheme?.(b.dataset.themeSet); markThemeSeg(this.panel); }
      else if (b.dataset.spread) {
        const m = nextSpreadMode(b, this.mode, this.columnCount() > 1);
        if (m) { this.mode = m; setSpreadMode(m); markSpreadRow(this.panel, m); this.applyColumns(); }
      }
    }, sig);
    // Xoay máy / gập-mở Fold: chỉ đổi số cột khi đang Tự xoay (paginator tự giữ đúng đoạn đang đọc).
    let spT = null;
    window.addEventListener('resize', () => {
      clearTimeout(spT);
      spT = setTimeout(() => { if (!this.closed && this.mode === 'auto') this.applyColumns(); }, 120);
    }, sig);
    for (const el of [this.head, this.foot]) {
      el.addEventListener('pointerdown', () => { if (this.panel.hidden) this.armHide(6000); }, sig);
    }
    this.slider.addEventListener('pointerdown', () => { this.dragging = true; clearTimeout(this.hideTimer); }, sig);
    window.addEventListener('pointerup', () => { if (this.dragging) { this.dragging = false; this.armHide(); } }, sig);
    this.slider.addEventListener('input', () => {
      fillSlider(this.slider);
      this.label.textContent = `${Math.round(Number(this.slider.value) / 10)}%`;
    }, sig);
    this.slider.addEventListener('change', () => {
      this.dragging = false;
      this.o.onJump?.();
      this.view.goToFraction(Number(this.slider.value) / 1000).catch(() => {});
    }, sig);
    window.addEventListener('keydown', (e) => this.onKey(e), sig);
    // Đổi sáng/tối (trong app hoặc theo máy): tô lại màu chữ trong trang sách.
    window.addEventListener('themechange', () => { markThemeSeg(this.panel); this.applyStyles(); }, sig);
    window.addEventListener('fontchange', () => { this.applyPanel(); this.applyStyles(); }, sig);
  }

  close() {
    this.closed = true;
    this.tts?.destroy();
    clearTimeout(this.hideTimer);
    document.querySelector('dialog.eb-toc')?.remove();
    this.ac?.abort();
    try { this.view?.close(); } catch { /* bỏ qua */ }
    this.view?.remove();
    this.view = null;
    this.host.innerHTML = '';
  }
}

// ---------- Mở rộng phần chọn ----------
const BLOCK_SEL = 'p, li, blockquote, dd, dt, td, th, h1, h2, h3, h4, h5, h6, pre, figcaption, div, section, body';
const TERM = '.!?…';
const CLOSERS = '”"’\'»)]';

function blockOf(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  return el?.closest?.(BLOCK_SEL) || el?.ownerDocument?.body || null;
}

function textNodes(block) {
  const out = [];
  const w = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n);
  return out;
}

// Vị trí ký tự (tính từ đầu khối) <-> (nút chữ, offset).
function posOf(doc, block, node, offset) {
  const r = doc.createRange();
  r.setStart(block, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}
function pointAt(nodes, pos) {
  let acc = 0;
  for (const n of nodes) {
    if (pos <= acc + n.length) return [n, pos - acc];
    acc += n.length;
  }
  const last = nodes[nodes.length - 1];
  return [last, last.length];
}

export function paraRange(doc, range) {
  const a = blockOf(range.startContainer);
  const b = blockOf(range.endContainer);
  if (!a || !b) return null;
  const r = doc.createRange();
  r.setStart(a, 0);
  r.setEnd(b, b.childNodes.length);
  return r;
}

export function sentenceRange(doc, range) {
  const a = blockOf(range.startContainer);
  const b = blockOf(range.endContainer);
  if (!a || !b) return null;
  const na = textNodes(a);
  const nb = textNodes(b);
  if (!na.length || !nb.length) return null;
  const ta = na.map((n) => n.data).join('');
  const tb = a === b ? ta : nb.map((n) => n.data).join('');
  // Đầu câu: lùi tới dấu kết câu (. ! ? …) đứng trước khoảng trắng, rồi bỏ khoảng trắng.
  let i = posOf(doc, a, range.startContainer, range.startOffset);
  let start = 0;
  for (let k = i - 1; k > 0; k--) {
    if (/\s/.test(ta[k]) && (TERM.includes(ta[k - 1]) || (CLOSERS.includes(ta[k - 1]) && TERM.includes(ta[k - 2])))) { start = k; break; }
  }
  while (start < ta.length && /\s/.test(ta[start])) start++;
  // Cuối câu: tiến tới dấu kết câu đầu tiên từ cuối phần chọn (kèm ngoặc/nháy đóng).
  let j = posOf(doc, b, range.endContainer, range.endOffset);
  let end = tb.length;
  for (let k = Math.max(0, j - 1); k < tb.length; k++) {
    if (TERM.includes(tb[k]) && (k + 1 >= tb.length || /\s/.test(tb[k + 1]) || CLOSERS.includes(tb[k + 1]))) {
      end = k + 1;
      while (end < tb.length && (TERM.includes(tb[end]) || CLOSERS.includes(tb[end]))) end++;
      break;
    }
  }
  while (end > 0 && /\s/.test(tb[end - 1])) end--;
  if (end <= start && a === b) return null;
  const r = doc.createRange();
  r.setStart(...pointAt(na, start));
  r.setEnd(...pointAt(nb, end));
  return r;
}
