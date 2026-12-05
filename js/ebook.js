// Trình đọc sách dàn lại chữ (EPUB, MOBI, PRC, AZW3) dựa trên foliate-js.
// Cùng giao diện với trình đọc PDF (thanh trên/dưới tự ẩn, chạm cạnh để lật), khác ở chỗ chữ tự dàn theo màn hình:
// đổi được cỡ chữ, font, giãn dòng, kiểu đọc lật trang / cuộn dọc.
// "Trang" ở đây là trang quy đổi: 1 trang ≈ 1.500 byte nội dung, không đổi theo cỡ màn hình hay cỡ chữ,
// nên tiến độ và thống kê giữa Fold, tablet và laptop vẫn khớp nhau.
import '../vendor/foliate/view.js';
import { esc, icon } from './ui.js';

export const REFLOW_FORMATS = ['epub', 'mobi', 'prc', 'azw3', 'azw'];
export const REFLOW_DEFAULT = { size: 100, font: 'serif', spacing: 'normal', flow: 'paginated' };
const FONTS = {
  serif: "'Noto Serif', 'Source Serif Pro', Georgia, 'Times New Roman', serif",
  sans: "system-ui, Roboto, 'Segoe UI', 'Noto Sans', Arial, sans-serif",
};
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

function contentCss(st, c) {
  const size = Math.round(16 * (st.size / 100) * 10) / 10;
  const lh = SPACING[st.spacing] || SPACING.normal;
  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html { color-scheme: ${c.dark ? 'dark' : 'light'}; font-size: ${size}px !important; }
    html, body { background: transparent !important; color: ${c.text} !important; }
    body { font-family: ${FONTS[st.font] || FONTS.serif} !important; font-size: 1rem !important; }
    body * { color: inherit !important; background-color: transparent !important; font-family: inherit !important; }
    a:link, a:visited, a * { color: ${c.accent} !important; }
    p, li, blockquote, dd, dt, td { font-size: inherit !important; line-height: ${lh} !important; }
    div, span { line-height: ${lh} !important; }
    p { text-align: justify; -webkit-hyphens: auto; hyphens: auto; widows: 2; orphans: 2; }
    [align="left"] { text-align: left; } [align="right"] { text-align: right; } [align="center"] { text-align: center; }
    img, svg, video { max-width: 100% !important; height: auto; }
    pre { white-space: pre-wrap !important; }
    ::selection { background: rgb(250 204 21 / .45); }
    aside[epub|type~="endnote"], aside[epub|type~="footnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
  `;
}

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n, d) => cs.getPropertyValue(n).trim() || d;
  return {
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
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
   * o: { title, subtitle, style, startCfi, startFraction, onPosition(pos), onActivity(), onStyleChange(style), onEnd() }
   * pos: { page, last, total, finished, cfi, fraction }
   */
  constructor(host, o) {
    this.host = host;
    this.o = { kind: 'text', dir: 'ltr', ...o };
    this.st = { ...REFLOW_DEFAULT, ...(o.style || {}) };
    this.closed = false;
    this.loc = null;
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
            <button type="button" class="icon-btn eb-toc-btn" aria-label="Mục lục">${icon('toc')}</button>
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
              <button type="button" data-font="serif">Có chân</button>
              <button type="button" data-font="sans">Không chân</button>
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
          </div>
        </div>
        <div class="rd-stage" aria-label="Nội dung sách"></div>
        <div class="rd-msg" hidden><p></p><button type="button" class="btn"></button></div>
        <div class="rd-mini tnum" aria-hidden="true"></div>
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
    this.applyPanel();
  }

  applyPanel() {
    const st = this.st;
    this.panel.querySelector('.eb-size').textContent = `${st.size}%`;
    this.panel.querySelector('[data-size="-1"]').disabled = st.size <= SIZE_MIN;
    this.panel.querySelector('[data-size="1"]').disabled = st.size >= SIZE_MAX;
    for (const k of ['font', 'spacing', 'flow']) {
      this.panel.querySelectorAll(`[data-${k}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[k] === st[k])));
    }
    this.root.classList.toggle('eb-scrolled', st.flow === 'scrolled');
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

  // Trình đọc PDF có các hàm này; sách dàn chữ chưa có highlight nên để trống.
  refreshHighlights() {}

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
    this.book = view.book;
    this.book.transformTarget?.addEventListener('data', ({ detail }) => {
      if (/html|xml|svg/i.test(detail.type || '')) {
        detail.data = Promise.resolve(detail.data).then(stripScripts).catch(() => '');
      }
    });
    view.addEventListener('relocate', (e) => this.onRelocate(e.detail));
    view.addEventListener('load', (e) => this.onDocLoad(e.detail.doc));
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
    this.loc = { page, last, total, fraction, cfi: d.cfi, chapter: d.tocItem?.label?.trim() || '' };
    const pct = Math.round(fraction * 100);
    this.label.textContent = `${this.loc.chapter ? `${this.loc.chapter} · ` : ''}${pct}%`;
    this.mini.textContent = `${pct}%`;
    if (!this.dragging) this.slider.value = String(Math.round(fraction * 1000));
    this.o.onActivity?.();
    this.o.onPosition?.({ page, last, total, finished, cfi: d.cfi, fraction });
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

  // ---------- Mục lục ----------
  openToc() {
    document.querySelector('dialog.eb-toc')?.remove();
    const toc = this.book?.toc || [];
    const cur = this.loc?.chapter || '';
    const items = [];
    const walk = (list, depth) => {
      for (const it of list || []) {
        if (it.label) items.push({ label: String(it.label).trim(), href: it.href, depth });
        walk(it.subitems, depth + 1);
      }
    };
    walk(toc, 0);
    const dlg = document.createElement('dialog');
    dlg.className = 'sheet eb-toc';
    dlg.setAttribute('aria-label', 'Mục lục');
    dlg.innerHTML = `
      <div class="sheet-body">
        <h2 class="sheet-title">Mục lục</h2>
        <p class="muted sm tnum">Đang đọc ${Math.round((this.loc?.fraction || 0) * 100)}% · trang quy đổi ${this.loc?.page || 1} / ${this.loc?.total || 1}</p>
        ${items.length ? `<ol class="eb-toc-list">${items.map((it, i) => `
          <li><button type="button" data-i="${i}" style="padding-left:${12 + Math.min(it.depth, 4) * 16}px"${it.label === cur ? ' aria-current="true"' : ''}>${esc(it.label)}</button></li>`).join('')}</ol>`
        : '<p class="muted">Sách này không có mục lục. Kéo thanh dưới cùng để tới vị trí bất kỳ.</p>'}
        <p class="muted xs">Trang quy đổi: 1 trang ≈ 1.500 ký tự, không đổi theo cỡ chữ hay cỡ màn hình, dùng để tính tiến độ và thống kê.</p>
        <div class="sheet-actions"><button type="button" class="btn ghost" data-x="close">Đóng</button></div>
      </div>`;
    document.body.appendChild(dlg);
    dlg.querySelector('[data-x="close"]').onclick = () => dlg.close();
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const it = items[Number(b.dataset.i)];
      dlg.close();
      this.view.goTo(it.href).catch(() => {});
      this.hideChrome();
    });
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
    dlg.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'center' });
  }

  // ---------- Sự kiện ----------
  // Chạm trong trang sách (nằm trong iframe): 30% trái = trang trước, 30% phải = trang sau, giữa = hiện/ẩn thanh công cụ.
  onDocLoad(doc) {
    if (!doc || this.closed) return;
    doc.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.target.closest?.('a[href]')) return;
      const sel = doc.getSelection?.();
      if (sel && !sel.isCollapsed) return;
      const fr = doc.defaultView?.frameElement;
      const x = (fr ? fr.getBoundingClientRect().left : 0) + e.clientX;
      const r = this.stage.getBoundingClientRect();
      const zone = (x - r.left) / Math.max(1, r.width);
      this.o.onActivity?.();
      if (this.st.flow === 'scrolled' || (zone > 0.3 && zone < 0.7)) {
        if (this.root.classList.contains('immersive')) this.showChrome(); else this.hideChrome();
      } else if (zone <= 0.3) this.left();
      else this.right();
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
      else if (b.dataset.font) this.setStyle('font', b.dataset.font);
      else if (b.dataset.spacing) this.setStyle('spacing', b.dataset.spacing);
      else if (b.dataset.flow) this.setStyle('flow', b.dataset.flow);
    }, sig);
    for (const el of [this.head, this.foot]) {
      el.addEventListener('pointerdown', () => { if (this.panel.hidden) this.armHide(6000); }, sig);
    }
    this.slider.addEventListener('pointerdown', () => { this.dragging = true; clearTimeout(this.hideTimer); }, sig);
    window.addEventListener('pointerup', () => { if (this.dragging) { this.dragging = false; this.armHide(); } }, sig);
    this.slider.addEventListener('input', () => {
      this.label.textContent = `${Math.round(Number(this.slider.value) / 10)}%`;
    }, sig);
    this.slider.addEventListener('change', () => {
      this.dragging = false;
      this.view.goToFraction(Number(this.slider.value) / 1000).catch(() => {});
    }, sig);
    window.addEventListener('keydown', (e) => this.onKey(e), sig);
    // Đổi sáng/tối theo hệ thống: tô lại màu chữ trong trang sách.
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTimeout(() => this.applyStyles(), 50), sig);
  }

  close() {
    this.closed = true;
    clearTimeout(this.hideTimer);
    document.querySelector('dialog.eb-toc')?.remove();
    this.ac?.abort();
    try { this.view?.close(); } catch { /* bỏ qua */ }
    this.view?.remove();
    this.view = null;
    this.host.innerHTML = '';
  }
}
