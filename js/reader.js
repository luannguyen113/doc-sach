// Trình đọc PDF: 2 chế độ (Sách chữ / Truyện tranh), 1 hoặc 2 trang, lật phải→trái, đọc từng phần.
// Mỗi trang = khung .rd-pg gồm: ảnh trang (canvas) + lớp highlight + lớp chữ trong suốt (để chọn chữ, highlight, tìm Google).
import { esc, icon, toast, themeSegHtml, markThemeSeg, bookmarkListHtml, fillSlider } from './ui.js';
import { Listener, splitSentences, detectLang } from './tts.js';
import { contentBox, unionBox, grows, viewBox, loadBoxes, saveBoxes } from './crop.js';
import { getSpreadMode, setSpreadMode, wantDouble, spreadRowHtml, markSpreadRow, nextSpreadMode } from './spread.js';

const BASE = new URL('../vendor/pdfjs/', import.meta.url).href;
// v1.28.0: PDF.js chỉ nạp khi mở sách PDF (CBZ không cần).
let pdfjs = null;
let RangeTransport = null;
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  const m = await import('../vendor/pdfjs/pdf.min.mjs');
  m.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.min.mjs';
  RangeTransport = makeRangeTransport(m);
  pdfjs = m;
  return m;
}

// Nguồn dữ liệu theo từng đoạn byte: file trên máy hoặc Google Drive.
const makeRangeTransport = (pdfjsLib) => class extends pdfjsLib.PDFDataRangeTransport {
  constructor(length, initialData, read, onFail) {
    super(length, initialData);
    this.read = read;
    this.onFail = onFail;
    this.failed = [];
  }
  requestDataRange(begin, end) { this.fetchRange(begin, end, 0); }
  fetchRange(begin, end, attempt) {
    this.read(begin, end)
      .then((buf) => this.onDataRange(begin, new Uint8Array(buf)))
      .catch((err) => {
        if (attempt < 2) setTimeout(() => this.fetchRange(begin, end, attempt + 1), 800 * (attempt + 1));
        else { this.failed.push([begin, end]); this.onFail(err); }
      });
  }
  retry() {
    const f = this.failed;
    this.failed = [];
    for (const [b, e] of f) this.fetchRange(b, e, 0);
  }
}

const CACHE_MAX = 10;

function freeCanvas(w) {
  const c = w?.querySelector?.('canvas');
  if (c) { c.width = 0; c.height = 0; }
}
const MAX_PIXELS = 16e6;

export class Reader {
  /**
   * o: { title, subtitle, kind: 'manga'|'text', dir: 'rtl'|'ltr', layout: 'auto'|'single'|'double' (bỏ trống = chế độ riêng của máy, xem spread.js),
   *      coverAlone: bool, crop: bool (cắt lề trắng), cropKey (khoá lưu khung cắt trên máy), startPage, onPosition(pos), onActivity(), onPrefChange(key, value),
   *      highlightsFor(page) -> [{ id, rects }], onSelection(action, { page, text, rects }), onHighlightTap(id), flashId,
   *      bookmarks() -> [{ id, page, label }], addBookmark({ page, fraction, label }), removeBookmarks(ids),
   *      ttsRate, onTtsRate(v), onListen(on) }
   */
  constructor(host, o) {
    this.host = host;
    this.o = o;
    if (!o.layout) o.layout = getSpreadMode();
    o.crop = Boolean(o.crop);
    this.boxes = loadBoxes(o.cropKey); // { book: khung chung cả cuốn, cover: khung trang bìa } — chưa thêm lề an toàn
    this.measured = new Set();
    this.page = Math.max(1, o.startPage || 1);
    this.total = 0;
    this.z = 1;
    this.cache = new Map();
    this.sizes = new Map();
    this.seq = 0;
    this.closed = false;
    this.lastW = 0;
    this.lastH = 0;
    this.build();
  }

  // ---------- Giao diện ----------
  build() {
    const o = this.o;
    this.host.innerHTML = `
      <div class="rd" data-kind="${o.kind}" data-dir="${o.dir}">
        <div class="rd-head">
        <header class="rd-top">
          <a class="icon-btn" href="#/" aria-label="Về thư viện">${icon('back')}</a>
          <div class="rd-title"><strong>${esc(o.title)}</strong><span class="rd-sub">${esc(o.subtitle || '')}</span></div>
          <button type="button" class="chip rd-dir" aria-label="Đổi hướng lật"></button>
          <button type="button" class="icon-btn rd-tts-btn" aria-label="Nghe sách">${icon('headphones')}</button>
          <button type="button" class="icon-btn rd-bm" aria-label="Dấu trang" aria-pressed="false">${icon('bookmark')}</button>
          <button type="button" class="icon-btn rd-zoom" aria-label="Phóng to">${icon('zoom')}</button>
          <button type="button" class="icon-btn rd-more" aria-label="Tuỳ chọn đọc" aria-expanded="false">${icon('more')}</button>
        </header>
        <div class="rd-panel" hidden>
          <div class="seg" role="group" aria-label="Chế độ đọc">
            <span class="seg-label">Chế độ</span>
            <button type="button" data-kind="text">Sách chữ</button>
            <button type="button" data-kind="manga">Truyện tranh</button>
          </div>
          ${themeSegHtml()}
          ${spreadRowHtml()}
          <label class="switch-row"><span>Cắt lề trắng</span><input type="checkbox" class="rd-crop-sw"></label>
          <label class="switch-row"><span>Trang bìa đứng riêng khi xem 2 trang</span><input type="checkbox" class="rd-cover"></label>
          <div class="inline-btns"><button type="button" class="btn ghost rd-goto-btn">Tới trang…</button><button type="button" class="btn ghost rd-bms-btn">Dấu trang…</button><button type="button" class="btn ghost rd-recap-btn">Tóm tắt tới đây</button></div>
        </div>
        </div>
        <div class="rd-stage" tabindex="0" aria-label="Trang sách">
          <div class="rd-spread"></div>
          <div class="rd-msg" hidden><p></p><button type="button" class="btn"></button></div>
        </div>
        <div class="rd-mini tnum" aria-hidden="true"></div>
        <div class="rd-selbar" role="toolbar" aria-label="Thao tác với đoạn chữ đã chọn" hidden>
          <button type="button" data-sel="highlight">${icon('marker', 18)}<span>Highlight</span></button>
          <button type="button" data-sel="note">${icon('note', 18)}<span>Ghi chú</span></button>
          <button type="button" data-sel="listen">${icon('headphones', 18)}<span>Nghe</span></button>
          <button type="button" data-sel="search">${icon('search', 18)}<span>Tìm Google</span></button>
          <button type="button" data-sel="copy">${icon('copy', 18)}<span>Sao chép</span></button>
        </div>
        <footer class="rd-bottom">
          <button type="button" class="nav-btn rd-left"></button>
          <div class="rd-mid">
            <input type="range" class="rd-slider" min="1" max="1" value="1" aria-label="Đến trang">
            <button type="button" class="rd-label tnum" aria-label="Tới trang"></button>
          </div>
          <button type="button" class="nav-btn rd-right"></button>
        </footer>
      </div>`;
    const $ = (s) => this.host.querySelector(s);
    this.root = $('.rd');
    this.stage = $('.rd-stage');
    this.spreadEl = $('.rd-spread');
    this.msgEl = $('.rd-msg');
    this.sub = $('.rd-sub');
    this.slider = $('.rd-slider');
    this.label = $('.rd-label');
    this.mini = $('.rd-mini');
    this.head = $('.rd-head');
    this.foot = $('.rd-bottom');
    this.panel = $('.rd-panel');
    this.btnLeft = $('.rd-left');
    this.btnRight = $('.rd-right');
    this.btnDir = $('.rd-dir');
    this.btnZoom = $('.rd-zoom');
    this.btnMore = $('.rd-more');
    this.coverBox = $('.rd-cover');
    this.cropSw = $('.rd-crop-sw');
    this.selBar = $('.rd-selbar');
    this.btnBm = $('.rd-bm');
    this.btnTts = $('.rd-tts-btn');
    this.applyChrome();
  }

  applyChrome() {
    const o = this.o;
    this.root.dataset.kind = o.kind;
    this.root.dataset.dir = o.dir;
    const rtl = o.dir === 'rtl';
    this.btnDir.hidden = o.kind !== 'manga';
    this.btnTts.hidden = o.kind === 'manga'; // nghe sách chỉ cho sách chữ
    this.btnDir.textContent = rtl ? 'Lật phải → trái' : 'Lật trái → phải';
    this.btnLeft.innerHTML = rtl ? `${icon('back')}<span>Trang sau</span>` : `${icon('back')}<span>Trang trước</span>`;
    this.btnRight.innerHTML = rtl ? `<span>Trang trước</span>${icon('next')}` : `<span>Trang sau</span>${icon('next')}`;
    this.btnLeft.setAttribute('aria-label', rtl ? 'Trang sau (sang trái)' : 'Trang trước');
    this.btnRight.setAttribute('aria-label', rtl ? 'Trang trước (sang phải)' : 'Trang sau');
    this.slider.dir = rtl ? 'rtl' : 'ltr';
    this.panel.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === o.kind)));
    markSpreadRow(this.panel, o.layout);
    this.coverBox.checked = o.coverAlone;
    this.cropSw.checked = o.crop;
    markThemeSeg(this.panel);
    this.btnZoom.setAttribute('aria-label', this.z > 1 ? 'Thu nhỏ' : 'Phóng to');
    this.btnZoom.innerHTML = icon(this.z > 1 ? 'zoomout' : 'zoom');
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

  // ---------- Mở tài liệu ----------
  // src: { length, read(begin, end) -> Promise<ArrayBuffer>, chunk }
  async open(src) {
    this.showMsg('Đang mở sách…');
    if (src.format === 'cbz') return this.openCbz(src);
    const initLen = Math.min(src.length, 128 * 1024);
    const [init] = await Promise.all([src.read(0, initLen).then((b) => new Uint8Array(b)), loadPdfjs()]);
    if (this.closed) return;
    this.transport = new RangeTransport(src.length, init, src.read, () => {
      this.showMsg('Mất kết nối khi tải trang.', 'Thử lại', () => { this.hideMsg(); this.transport.retry(); });
    });
    this.task = pdfjs.getDocument({
      range: this.transport,
      length: src.length,
      rangeChunkSize: src.chunk,
      disableAutoFetch: true,
      disableStream: true,
      cMapUrl: BASE + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: BASE + 'standard_fonts/',
      wasmUrl: BASE + 'wasm/',
      iccUrl: BASE + 'iccs/',
      isEvalSupported: false,
    });
    this.pdf = await this.task.promise;
    await this.ready();
  }

  // CBZ: ảnh từng trang trong file ZIP, dùng chung toàn bộ trình đọc với PDF (xem cbz.js).
  async openCbz(src) {
    const { CbzDocument } = await import('./cbz.js');
    const read = async (s, e) => {
      for (let i = 0; ; i++) {
        try { return await src.read(s, e); } catch (err) {
          if (i >= 2 || err?.name === 'AuthError') throw err;
          await new Promise((r) => setTimeout(r, 800 * (i + 1)));
        }
      }
    };
    this.root.dataset.fmt = 'cbz'; // trang là ảnh: nền tối không đảo màu (xem app.css)
    this.pdf = await CbzDocument.open({ length: src.length, read });
    await this.ready();
  }

  async ready() {
    if (this.closed) { this.pdf.destroy(); return; }
    this.total = this.pdf.numPages;
    this.page = Math.min(Math.max(1, this.page), this.total);
    this.slider.max = String(this.total);
    this.hideMsg();
    this.bind();
    await this.display(true);
    this.showChrome(2500);
  }

  // ---------- Bố cục ----------
  // v1.27.0: Tự xoay → cầm ngang 2 trang, cầm dọc 1 trang (xem spread.js). Áp dụng cả sách chữ lẫn truyện tranh.
  isDouble() {
    return wantDouble(this.o.layout);
  }

  spreadFor(p) {
    const n = this.total;
    if (!this.isDouble() || n < 2) return [p];
    let s;
    if (this.o.coverAlone) {
      if (p === 1) return [1];
      s = p % 2 === 0 ? p : p - 1;
    } else {
      s = p % 2 === 1 ? p : p - 1;
    }
    return s + 1 <= n ? [s, s + 1] : [s];
  }

  async pageSize(n) {
    if (!this.sizes.has(n)) {
      const pg = await this.pdf.getPage(n);
      const v = pg.getViewport({ scale: 1 });
      this.sizes.set(n, { w: v.width, h: v.height });
    }
    return this.sizes.get(n);
  }

  // v1.28.0: khung cắt lề của trang n (đã thêm lề an toàn), null = không cắt.
  boxFor(n) {
    if (!this.o.crop) return null;
    return viewBox(n === 1 ? this.boxes.cover : this.boxes.book);
  }

  // Mỗi trang: w = bề rộng CẢ trang (để vẽ), vw/vh = phần nhìn thấy sau khi cắt lề.
  async layoutFor(spread) {
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    const sizes = await Promise.all(spread.map((n) => this.pageSize(n)));
    const boxes = spread.map((n) => this.boxFor(n));
    const fw = (i) => (boxes[i] ? boxes[i].r - boxes[i].l : 1);
    const fh = (i) => (boxes[i] ? boxes[i].b - boxes[i].t : 1);
    const out = (n, i, vw) => {
      const w = vw / fw(i);
      const ratio = sizes[i].h / sizes[i].w;
      return { n, w, ratio, box: boxes[i], vw, vh: w * ratio * fh(i) };
    };
    if (this.o.kind === 'text' && spread.length === 1) {
      // Sách chữ 1 trang: vừa chiều rộng, cuộn dọc nếu trang cao hơn màn.
      return [out(spread[0], 0, Math.min(W, 1100) * this.z)];
    }
    const eff = sizes.map((s, i) => ({ w: s.w * fw(i), h: s.h * fh(i) }));
    const unitW = eff.reduce((a, s) => a + s.w / s.h, 0);
    const h = Math.min(H, W / unitW);
    return spread.map((n, i) => out(n, i, h * (eff[i].w / eff[i].h) * this.z));
  }

  // Bọc trang vào khung cắt lề (khung trang .rd-pg vẫn là CẢ trang, nên highlight/chọn chữ/nghe giữ nguyên toạ độ).
  frame(w, l) {
    if (!l.box) { w.style.margin = ''; return w; }
    const f = document.createElement('div');
    f.className = 'rd-crop';
    f.style.width = `${Math.round(l.vw)}px`;
    f.style.height = `${Math.round(l.vh)}px`;
    w.style.margin = `${-Math.round(l.box.t * l.w * l.ratio)}px 0 0 ${-Math.round(l.box.l * l.w)}px`;
    f.appendChild(w);
    return f;
  }

  // Dò khung nội dung từ ảnh trang vừa vẽ; khung chung nới ra thì vẽ lại.
  measure(n, canvas) {
    if (this.measured.has(n)) return;
    this.measured.add(n);
    setTimeout(() => {
      if (this.closed) return;
      let box = null;
      try { box = contentBox(canvas); } catch { return; }
      if (!box) return; // trang trắng
      const k = n === 1 ? 'cover' : 'book';
      const next = unionBox(this.boxes[k], box);
      if (!grows(this.boxes[k], next)) return;
      this.boxes[k] = next;
      saveBoxes(this.o.cropKey, this.boxes);
      if (!this.o.crop) return;
      const showing = [...this.spreadEl.querySelectorAll('.rd-pg')].map((x) => Number(x.dataset.page));
      if (!showing.some((p) => (p === 1) === (n === 1))) return; // trang đang hiện không dùng khung này
      clearTimeout(this.cropT);
      this.cropT = setTimeout(() => { if (!this.closed) this.display(false).then(() => this.tts?.relayout()); }, 80);
    }, 0);
  }

  // Trả về khung trang .rd-pg (canvas đã vẽ). Lớp chữ dựng sau, chỉ cho các trang đang hiện.
  render(n, cssW) {
    const key = `${n}|${Math.round(cssW)}`;
    if (this.cache.has(key)) {
      const v = this.cache.get(key);
      this.cache.delete(key);
      this.cache.set(key, v);
      return v;
    }
    const p = (async () => {
      const pg = await this.pdf.getPage(n);
      const v1 = pg.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      let scale = (cssW / v1.width) * dpr;
      if (v1.width * v1.height * scale * scale > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / (v1.width * v1.height));
      const vp = pg.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', `Trang ${n}`);
      await pg.render({ canvas: c, viewport: vp }).promise;
      this.measure(n, c);
      const w = document.createElement('div');
      w.className = 'rd-pg';
      w.dataset.page = String(n);
      w.style.width = `${Math.round(cssW)}px`;
      w.style.height = `${Math.round(cssW * (v1.height / v1.width))}px`;
      w.style.setProperty('--scale-factor', String(cssW / v1.width));
      const hl = document.createElement('div');
      hl.className = 'rd-hls';
      hl.setAttribute('aria-hidden', 'true');
      w.append(c, hl);
      return w;
    })();
    this.cache.set(key, p);
    p.catch(() => this.cache.delete(key));
    while (this.cache.size > CACHE_MAX) {
      const [k, old] = this.cache.entries().next().value;
      this.cache.delete(k);
      old.then((w) => { if (!w.isConnected) freeCanvas(w); }).catch(() => {});
    }
    return p;
  }

  async display(resetScroll) {
    if (!this.pdf || this.closed) return;
    const seq = ++this.seq;
    const spread = this.spreadFor(this.page);
    this.page = spread[0];
    this.updateLabels(spread);
    const loadingTimer = setTimeout(() => { if (seq === this.seq) this.showMsg('Đang tải trang…'); }, 350);
    try {
      const lay = await this.layoutFor(spread);
      if (seq !== this.seq) return;
      const canvases = await Promise.all(lay.map((l) => this.render(l.n, l.w)));
      if (seq !== this.seq) return;
      clearTimeout(loadingTimer);
      if (!this.msgEl.querySelector('button:not([hidden])')) this.hideMsg();
      this.spreadEl.replaceChildren(...canvases.map((w, i) => this.frame(w, lay[i])));
      this.hideSelBar();
      for (const w of canvases) { this.drawHighlights(w); this.ensureTextLayer(w); }
      if (this.o.flashId) { this.flash(this.o.flashId); this.o.flashId = null; }
      if (resetScroll) this.stage.scrollTo(0, 0);
      const last = spread[spread.length - 1];
      this.o.onPosition?.({ page: spread[0], last, total: this.total, finished: last >= this.total });
      this.refreshBookmarks();
      setTimeout(() => { if (seq === this.seq) this.prefetch(spread); }, 150);
    } catch (e) {
      clearTimeout(loadingTimer);
      if (seq === this.seq && !this.closed) this.showMsg('Không hiển thị được trang này.', 'Thử lại', () => { this.hideMsg(); this.display(); });
    }
  }

  async prefetch(spread) {
    const last = spread[spread.length - 1];
    const targets = [];
    if (last < this.total) targets.push(this.spreadFor(last + 1));
    if (spread[0] > 1) targets.push(this.spreadFor(spread[0] - 1));
    for (const sp of targets) {
      try {
        const lay = await this.layoutFor(sp);
        for (const l of lay) await this.render(l.n, l.w);
      } catch { /* bỏ qua */ }
    }
  }

  updateLabels(spread) {
    const a = spread[0];
    const b = spread[spread.length - 1];
    const pct = Math.round((b / this.total) * 100);
    this.label.textContent = `${a === b ? a : `${a}–${b}`} / ${this.total} · ${pct}%`;
    this.mini.textContent = `${a === b ? a : `${a}–${b}`} / ${this.total}`;
    this.slider.value = String(a);
    this.slider.style.setProperty('--p', `${pct}%`); // mực theo % đã đọc, khớp số trên nhãn
  }

  // ---------- Lớp chữ & highlight ----------
  // Lớp chữ trong suốt phủ đúng vị trí chữ trên ảnh trang: giữ tay lên chữ để chọn như trên web.
  // Trang không có chữ bên trong (PDF scan, truyện tranh) thì không dựng gì.
  ensureTextLayer(w) {
    if (w.tl) return w.tl;
    w.tl = (async () => {
      const n = Number(w.dataset.page);
      const pg = await this.pdf.getPage(n);
      const tc = await pg.getTextContent({ includeMarkedContent: true });
      if (!tc.items.some((it) => it.str && it.str.trim())) { w.dataset.notext = '1'; return; }
      const scale = parseFloat(w.style.getPropertyValue('--scale-factor')) || 1;
      const div = document.createElement('div');
      div.className = 'textLayer';
      const tl = new pdfjs.TextLayer({ textContentSource: tc, container: div, viewport: pg.getViewport({ scale }) });
      await tl.render();
      w.appendChild(div);
      // Cho nghe sách: textDivs khớp 1-1 với các mục có chữ (str) của textContent.
      w.tlo = tl;
    })().catch(() => { w.tl = null; });
    return w.tl;
  }

  drawHighlights(w) {
    const layer = w.querySelector('.rd-hls');
    if (!layer) return;
    const list = this.o.highlightsFor?.(Number(w.dataset.page)) || [];
    layer.innerHTML = list.map((h) => (h.rects || []).map(([x, y, rw, rh]) =>
      `<i data-id="${esc(h.id)}" style="left:${x * 100}%;top:${y * 100}%;width:${rw * 100}%;height:${rh * 100}%"></i>`).join('')).join('');
  }

  refreshHighlights() {
    this.spreadEl.querySelectorAll('.rd-pg').forEach((w) => this.drawHighlights(w));
  }

  flash(id) {
    const els = this.spreadEl.querySelectorAll(`.rd-hls i[data-id="${CSS.escape(id)}"]`);
    els.forEach((el) => el.classList.add('flash'));
    els[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => els.forEach((el) => el.classList.remove('flash')), 2200);
  }

  // Highlight nằm dưới điểm chạm (toạ độ màn hình), nếu có.
  hitHighlight(cx, cy) {
    for (const w of this.spreadEl.querySelectorAll('.rd-pg')) {
      const r = w.getBoundingClientRect();
      if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) continue;
      const fx = (cx - r.left) / r.width;
      const fy = (cy - r.top) / r.height;
      const pad = 0.006;
      for (const h of this.o.highlightsFor?.(Number(w.dataset.page)) || []) {
        if ((h.rects || []).some(([x, y, rw, rh]) => fx >= x - pad && fx <= x + rw + pad && fy >= y - pad && fy <= y + rh + pad)) return h.id;
      }
    }
    return null;
  }

  // Đọc vùng chữ đang chọn: trang, đoạn chữ, các ô chữ nhật (tỉ lệ 0–1 so với trang, gộp theo dòng).
  readSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const w = startEl?.closest?.('.rd-pg');
    if (!w || !this.spreadEl.contains(w)) return null;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const pr = w.getBoundingClientRect();
    const boxes = [];
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < pr.left || cx > pr.right || cy < pr.top || cy > pr.bottom) continue;
      boxes.push({ l: r.left - pr.left, t: r.top - pr.top, r: r.right - pr.left, b: r.bottom - pr.top });
    }
    boxes.sort((a, b) => a.t - b.t || a.l - b.l);
    const lines = [];
    for (const b of boxes) {
      const h = b.b - b.t;
      const ln = lines.find((x) => Math.abs((x.t + x.b) / 2 - (b.t + b.b) / 2) < h * 0.5 && b.l <= x.r + h * 1.5 && b.r >= x.l - h * 1.5);
      if (ln) { ln.l = Math.min(ln.l, b.l); ln.r = Math.max(ln.r, b.r); ln.t = Math.min(ln.t, b.t); ln.b = Math.max(ln.b, b.b); }
      else lines.push({ ...b });
    }
    const f = (v) => Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;
    const rects = lines.map((x) => [f(x.l / pr.width), f(x.t / pr.height), f((x.r - x.l) / pr.width), f((x.b - x.t) / pr.height)]);
    return rects.length ? { page: Number(w.dataset.page), text, rects } : null;
  }

  onSelChange() {
    const s = this.readSelection();
    if (s) {
      clearTimeout(this.selHideTimer);
      this.sel = s;
      this.selBar.hidden = false;
      this.placeSelBar();
      this.root.classList.add('has-sel');
      clearTimeout(this.hideTimer);
      this.root.classList.add('immersive');
    } else if (this.sel && !this.selBarBusy) {
      // Chờ một chút: chạm vào nút trên thanh có thể làm mất vùng chọn trước khi nút nhận lệnh.
      clearTimeout(this.selHideTimer);
      this.selHideTimer = setTimeout(() => { if (!this.selBarBusy) this.hideSelBar(); }, 450);
    }
  }

  // Đặt thanh thao tác ngay dưới đoạn đã chọn (chừa chỗ cho 2 núm kéo của Android).
  // Không đủ chỗ phía dưới thì đặt lên trên; vẫn không vừa thì về cuối màn hình.
  placeSelBar() {
    const bar = this.selBar;
    const sel = window.getSelection();
    if (bar.hidden || !sel || !sel.rangeCount) return;
    const rects = [...sel.getRangeAt(0).getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) return;
    const root = this.root.getBoundingClientRect();
    const top = Math.min(...rects.map((r) => r.top)) - root.top;
    const bottom = Math.max(...rects.map((r) => r.bottom)) - root.top;
    const left = Math.min(...rects.map((r) => r.left)) - root.left;
    const right = Math.max(...rects.map((r) => r.right)) - root.left;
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
    this.selBarBusy = false;
    if (this.selBar) this.selBar.hidden = true;
    this.root?.classList.remove('has-sel');
  }

  clearSelection() {
    try { window.getSelection()?.removeAllRanges(); } catch { /* bỏ qua */ }
    this.hideSelBar();
  }

  // ---------- Thanh trên/dưới tự ẩn ----------
  // Ẩn khi đọc để trang được hiển thị tối đa; chạm giữa màn hình để hiện lại, tự ẩn sau 4 giây không thao tác.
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

  // ---------- Dấu trang ----------
  // Trang đang xem (1 hoặc 2 trang) có dấu trang nào không.
  currentBookmarks() {
    const sp = this.spreadFor(this.page);
    const a = sp[0];
    const b = sp[sp.length - 1];
    return (this.o.bookmarks?.() || []).filter((m) => m.page >= a && m.page <= b);
  }
  refreshBookmarks() {
    if (!this.btnBm) return;
    const on = this.currentBookmarks().length > 0;
    this.btnBm.setAttribute('aria-pressed', String(on));
    this.btnBm.setAttribute('aria-label', on ? 'Bỏ dấu trang' : 'Đánh dấu trang này');
  }
  async toggleBookmark() {
    if (!this.total) return;
    const cur = this.currentBookmarks();
    if (cur.length) {
      await this.o.removeBookmarks?.(cur.map((m) => m.id));
      toast('Đã bỏ dấu trang');
    } else {
      const page = this.spreadFor(this.page)[0];
      await this.o.addBookmark?.({ page, fraction: page / this.total, label: `Trang ${page}` });
      toast(`Đã đánh dấu trang ${page}`);
    }
    this.refreshBookmarks();
  }
  openBookmarks() {
    document.querySelector('dialog.rd-bms')?.remove();
    const dlg = document.createElement('dialog');
    dlg.className = 'sheet rd-bms';
    dlg.setAttribute('aria-label', 'Dấu trang');
    const draw = () => {
      dlg.innerHTML = `<div class="sheet-body">
        <h2 class="sheet-title">Dấu trang</h2>
        ${bookmarkListHtml(this.o.bookmarks?.() || [])}
        <div class="sheet-actions"><button type="button" class="btn ghost" data-x="close">Đóng</button></div>
      </div>`;
    };
    draw();
    document.body.appendChild(dlg);
    dlg.addEventListener('click', async (e) => {
      if (e.target.closest('[data-x="close"]')) { dlg.close(); return; }
      const del = e.target.closest('[data-bm-del]');
      if (del) { await this.o.removeBookmarks?.([del.dataset.bmDel]); draw(); this.refreshBookmarks(); return; }
      const go = e.target.closest('[data-bm]');
      if (go) {
        const m = (this.o.bookmarks?.() || []).find((x) => x.id === go.dataset.bm);
        dlg.close();
        this.panel.hidden = true;
        this.btnMore.setAttribute('aria-expanded', 'false');
        if (m) { this.o.onJump?.(); this.goTo(m.page); }
      }
    });
    dlg.addEventListener('close', () => { dlg.remove(); this.stage.focus({ preventScroll: true }); });
    dlg.showModal();
  }

  // ---------- Tới trang ----------
  openGoto() {
    document.querySelector('dialog.rd-goto')?.remove();
    const cur = this.spreadFor(this.page);
    const dlg = document.createElement('dialog');
    dlg.className = 'sheet rd-goto';
    dlg.setAttribute('aria-label', 'Tới trang');
    dlg.innerHTML = `
      <form class="sheet-body" novalidate>
        <h2 class="sheet-title">Tới trang</h2>
        <p class="muted sm">Đang ở trang <span class="tnum">${cur.join('–')} / ${this.total}</span></p>
        <label for="rd-goto-in">Số trang (1–${this.total})</label>
        <input id="rd-goto-in" type="number" inputmode="numeric" min="1" max="${this.total}" autocomplete="off" enterkeyhint="go">
        <p class="muted xs">Số trang theo thứ tự trong file PDF, có thể lệch vài trang so với số in trên trang sách.</p>
        <p class="form-err" role="alert"></p>
        <div class="sheet-actions">
          <button type="button" class="btn ghost" data-x="cancel">Huỷ</button>
          <button type="submit" class="btn primary">Đi</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    const input = dlg.querySelector('#rd-goto-in');
    dlg.querySelector('[data-x="cancel"]').onclick = () => dlg.close();
    dlg.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const n = parseInt(input.value, 10);
      if (!(n >= 1 && n <= this.total)) { dlg.querySelector('.form-err').textContent = `Nhập số từ 1 đến ${this.total}.`; input.focus(); return; }
      dlg.close();
      this.panel.hidden = true;
      this.btnMore.setAttribute('aria-expanded', 'false');
      this.o.onJump?.();
      this.goTo(n);
    });
    dlg.addEventListener('close', () => { dlg.remove(); this.stage.focus({ preventScroll: true }); });
    dlg.showModal();
    input.focus();
  }

  // ---------- Nghe sách ----------
  openListen(hint) {
    if (!this.pdf) return;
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

  // Câu chứa điểm bắt đầu của đoạn chữ đã chọn.
  ttsFind(hint, chunk) {
    if (!hint?.node || !chunk?.map) return -1;
    let n = hint.node;
    let off = hint.offset || 0;
    if (n.nodeType !== 3) { const c = n.childNodes?.[off]; n = c || n; off = 0; }
    const el = n.nodeType === 3 ? n.parentElement : n;
    const span = el?.closest?.('.textLayer span');
    const m = span && chunk.map.find((x) => x.div === span);
    if (!m) return -1;
    const pos = m.at + Math.min(off, m.len - 1);
    const i = chunk.sentences.findIndex((x) => x.a <= pos && x.b > pos);
    return i >= 0 ? i : chunk.sentences.findIndex((x) => x.a >= pos);
  }

  // Mục lục PDF -> các trang bắt đầu chương (cho hẹn giờ "hết chương"). Mục lục cấp 1 quá ít thì lấy thêm cấp 2.
  async ttsPrepare() {
    if (this.chapterPages !== undefined) return;
    this.chapterPages = null;
    try {
      const ol = await this.pdf.getOutline();
      if (!ol?.length) return;
      const pageOf = async (it) => {
        try {
          let d = it.dest;
          if (typeof d === 'string') d = await this.pdf.getDestination(d);
          if (!Array.isArray(d) || d[0] == null) return null;
          return (typeof d[0] === 'number' ? d[0] : await this.pdf.getPageIndex(d[0])) + 1;
        } catch { return null; }
      };
      const items = ol.length >= 3 ? ol : ol.flatMap((it) => [it, ...(it.items || [])]);
      const pages = new Set();
      for (const it of items) { const p = await pageOf(it); if (p) pages.add(p); }
      if (pages.size) this.chapterPages = [...pages].sort((a, b) => a - b);
    } catch { /* PDF không có mục lục */ }
  }

  ttsChapterKey() {
    const ps = this.chapterPages;
    if (!ps) return null;
    let k = 0;
    for (const p of ps) if (p <= this.page) k = p;
    return k;
  }

  // Chữ của một trang cho nghe sách, tính thuần từ textContent của pdf.js (không cần vẽ trang),
  // để trang đang hiện và trang sắp đọc (chuẩn bị trước âm thanh) cho ra đúng cùng một đoạn chữ.
  // Trả về các mục có chữ theo thứ tự (khớp 1-1 với textDivs của lớp chữ): { str, eol, skip }.
  // skip = số trang / tiêu đề lặp ở mép trên/dưới (mức cố gắng): dòng nằm trong 8% mép trang và
  // là số trang, hoặc ngắn và cách xa thân bài; PDF có gắn nhãn "Artifact" thì bỏ theo nhãn.
  static pageItems(tc, view) {
    const y0 = view[1];
    const H = (view[3] - view[1]) || 1;
    const out = [];
    const tags = [];
    for (const it of tc.items) {
      if (it.str === undefined) {
        if (it.type === 'beginMarkedContent' || it.type === 'beginMarkedContentProps') tags.push(it.tag);
        else if (it.type === 'endMarkedContent') tags.pop();
        continue;
      }
      const t = it.transform || [1, 0, 0, 1, 0, 0];
      const h = (it.height || Math.hypot(t[2], t[3]) || 0) / H;
      const base = (t[5] - y0) / H;
      out.push({ str: it.str, eol: Boolean(it.hasEOL), skip: tags.includes('Artifact'), top: 1 - base - h, bottom: 1 - base, h });
    }
    const items = out.map((x, i) => ({ ...x, i })).filter((x) => !x.skip && x.str.trim() && x.h > 0);
    if (items.length < 4) return out;
    const band = 0.08;
    const isTop = (x) => (x.top + x.bottom) / 2 < band;
    const isBot = (x) => (x.top + x.bottom) / 2 > 1 - band;
    const body = items.filter((x) => !isTop(x) && !isBot(x));
    if (!body.length) return out;
    const bodyTop = Math.min(...body.map((x) => x.top));
    const bodyBottom = Math.max(...body.map((x) => x.bottom));
    const lineH = body.reduce((acc, x) => acc + x.h, 0) / body.length;
    const lines = (list) => {
      const res = [];
      for (const x of list) {
        const ln = res.find((l) => Math.abs(l.mid - (x.top + x.bottom) / 2) < x.h * 0.6);
        if (ln) { ln.items.push(x); ln.top = Math.min(ln.top, x.top); ln.bottom = Math.max(ln.bottom, x.bottom); }
        else res.push({ items: [x], top: x.top, bottom: x.bottom, mid: (x.top + x.bottom) / 2 });
      }
      return res;
    };
    const pageNo = /^[\s\-–—|·•]*((trang|page|p\.)\s*)?([0-9]{1,4}|[ivxlcdm]{1,7})([\s\-–—|·•/]+[0-9]{0,4})?[\s\-–—|·•]*$/i;
    const judge = (ln, gap) => {
      const t = ln.items.sort((m, n) => m.i - n.i).map((x) => x.str).join(' ').trim();
      if (pageNo.test(t) || (t.length <= 60 && gap > lineH * 1.5)) ln.items.forEach((x) => { out[x.i].skip = true; });
    };
    for (const ln of lines(items.filter(isTop))) judge(ln, bodyTop - ln.bottom);
    for (const ln of lines(items.filter(isBot))) judge(ln, ln.top - bodyBottom);
    return out;
  }

  // Ghép chữ các trang (1 hoặc 2 trang của một lượt xem) thành một đoạn, kèm bản đồ vị trí -> (trang, mục).
  static spreadText(pages) {
    let text = '';
    const map = []; // { at, len, page, i }
    for (const { page, items } of pages) {
      if (text && !/\s$/.test(text)) text += ' ';
      items.forEach((it, i) => {
        if (!it.skip && it.str) { map.push({ at: text.length, len: it.str.length, page, i }); text += it.str; }
        if (it.eol && !/\s$/.test(text)) text += ' ';
      });
    }
    return { text, map };
  }

  async pageItemsFor(n) {
    this.itemsCache ||= new Map();
    if (!this.itemsCache.has(n)) {
      this.itemsCache.set(n, (async () => {
        const pg = await this.pdf.getPage(n);
        const tc = await pg.getTextContent({ includeMarkedContent: true });
        return tc.items.some((it) => it.str && it.str.trim()) ? Reader.pageItems(tc, pg.view) : null;
      })().catch(() => { this.itemsCache.delete(n); return null; }));
    }
    return this.itemsCache.get(n);
  }

  // ---------- Tóm tắt tới đây (v1.33.0) ----------
  // Chỉ cho chế độ Sách chữ và PDF có lớp chữ. Trả về số trang cuối đang hiện + hàm lấy chữ một trang (đã bỏ số trang, tiêu đề lặp).
  async recapSource() {
    if (!this.pdf || this.o.kind !== 'text') return null;
    const last = Math.max(...this.spreadFor(this.page));
    if (!(await this.pageItemsFor(last)) && !(await this.pageItemsFor(this.spreadFor(this.page)[0]))) return { scanned: true };
    return {
      kind: 'pdf', last, total: this.total,
      pageText: async (n) => {
        const items = await this.pageItemsFor(n);
        if (!items) return '';
        return Reader.spreadText([{ page: n, items }]).text;
      },
    };
  }

  async ttsTextFor(pages) {
    const data = [];
    for (const page of pages) {
      const items = await this.pageItemsFor(page);
      if (items) data.push({ page, items });
    }
    if (!data.length) return null;
    return Reader.spreadText(data);
  }

  // Đoạn đọc = các trang đang hiện (1 hoặc 2 trang). Câu cuối trang chưa hết thì ghép với đầu trang sau (carry).
  async ttsChunk() {
    const ws = [...this.spreadEl.querySelectorAll('.rd-pg')];
    const pages = ws.map((w) => Number(w.dataset.page));
    await Promise.all(ws.map((w) => this.ensureTextLayer(w)));
    const t = await this.ttsTextFor(pages);
    if (!t) return { sentences: [], noText: true, carry: true };
    const { text } = t;
    const divsOf = new Map(ws.map((w) => [Number(w.dataset.page), w.tlo?.textDivs || []]));
    const map = t.map.map((m) => ({ ...m, div: divsOf.get(m.page)?.[m.i] || null }));
    const lang = detectLang(text, this.ttsLang || 'vi');
    this.ttsLang = lang;
    const locate = (pos, isEnd) => {
      const q = isEnd ? pos - 1 : pos;
      for (const m of map) if (q >= m.at && q < m.at + m.len) return m.div ? [m.div, q - m.at + (isEnd ? 1 : 0)] : null;
      return null;
    };
    const sentences = splitSentences(text, lang).map(([a, b]) => ({ text: text.slice(a, b).replace(/\s+/g, ' '), a, b, p0: locate(a, false), p1: locate(b, true) }));
    return { sentences, lang, carry: true, map };
  }

  // Đoạn đọc của lượt xem kế tiếp, chỉ lấy chữ (không lật trang) - để chuẩn bị trước âm thanh giọng Google.
  async ttsPeek() {
    const sp = this.spreadFor(this.page);
    const last = sp[sp.length - 1];
    if (!this.total || last >= this.total) return null;
    const t = await this.ttsTextFor(this.spreadFor(last + 1));
    if (!t) return null;
    const lang = detectLang(t.text, this.ttsLang || 'vi');
    return { sentences: splitSentences(t.text, lang).map(([a, b]) => ({ text: t.text.slice(a, b).replace(/\s+/g, ' ') })), lang, carry: true };
  }

  async ttsAdvance() {
    const sp = this.spreadFor(this.page);
    const last = sp[sp.length - 1];
    if (!this.total || last >= this.total) return false;
    if (this.z !== 1) { this.z = 1; this.root.classList.remove('zoomed'); this.applyChrome(); }
    this.page = last + 1;
    await this.display(true);
    return !this.closed;
  }

  // v1.28.0: ⏮ ở câu đầu trang → lật về trang trước (bỏ qua tối đa 3 trang không có chữ), trả đoạn đọc của trang đó.
  async ttsRetreat() {
    for (let guard = 0; guard < 3; guard++) {
      const first = this.spreadFor(this.page)[0];
      if (!this.total || first <= 1) return null;
      if (this.z !== 1) { this.z = 1; this.root.classList.remove('zoomed'); this.applyChrome(); }
      this.page = this.spreadFor(first - 1)[0];
      await this.display(true);
      if (this.closed) return null;
      const ch = await this.ttsChunk();
      if (ch?.sentences?.length) return { chunk: ch, idx: ch.sentences.length - 1 };
    }
    return null;
  }

  ttsRange(s) {
    const tn = (div) => (div.firstChild && div.firstChild.nodeType === 3 ? div.firstChild : null);
    if (!s.p0 || !s.p1) return null;
    const a = tn(s.p0[0]);
    const b = tn(s.p1[0]);
    if (!a || !b || !a.isConnected || !b.isConnected) return null;
    const r = document.createRange();
    try {
      r.setStart(a, Math.min(s.p0[1], a.length));
      r.setEnd(b, Math.min(s.p1[1], b.length));
    } catch { return null; }
    return r;
  }

  ttsShow(s) {
    const r = this.ttsRange(s);
    if (!r) { this.ttsClear(); return; }
    try { if (window.CSS?.highlights && window.Highlight) CSS.highlights.set('tts', new Highlight(r)); } catch { /* trình duyệt cũ */ }
    // Trang cao hơn màn (sách chữ vừa chiều rộng): cuộn để câu đang đọc nằm trong vùng nhìn thấy.
    const st = this.stage;
    if (st.scrollHeight <= st.clientHeight + 4) return;
    const rr = r.getBoundingClientRect();
    const sr = st.getBoundingClientRect();
    if (rr.top < sr.top + 60 || rr.bottom > sr.bottom - 140) {
      st.scrollBy({ top: rr.top - sr.top - sr.height * 0.3, behavior: 'smooth' });
    }
  }

  ttsClear() {
    try { CSS.highlights?.delete('tts'); } catch { /* bỏ qua */ }
  }

  ttsHit(target, chunk) {
    const span = target?.closest?.('.textLayer span');
    if (!span || !chunk?.map) return -1;
    const m = chunk.map.find((x) => x.div === span);
    if (!m) return -1;
    return chunk.sentences.findIndex((s) => s.b > m.at && s.a < m.at + m.len);
  }

  // ---------- Điều hướng ----------
  next() {
    const sp = this.spreadFor(this.page);
    const last = sp[sp.length - 1];
    if (last < this.total) { this.page = last + 1; this.afterMove(); }
    else if (this.total && this.o.onEnd) this.o.onEnd(); // đã ở trang cuối mà vẫn lật tiếp
  }
  prev() {
    const first = this.spreadFor(this.page)[0];
    if (first > 1) { this.page = this.spreadFor(first - 1)[0]; this.afterMove(); }
  }
  goTo(p) {
    this.page = Math.min(Math.max(1, p), this.total);
    this.afterMove();
  }
  // Về chỗ đang đọc đã lưu (v1.24.0).
  goToSaved(rec) { if (rec?.page) this.goTo(rec.page); }
  afterMove() {
    if (this.z !== 1) { this.z = 1; this.root.classList.remove('zoomed'); this.applyChrome(); }
    this.hideChrome();
    this.o.onActivity?.();
    this.display(true).then(() => this.tts?.viewChanged());
  }
  // Nút/cạnh bên trái màn hình: truyện (phải→trái) = trang sau; sách = trang trước.
  left() { this.o.dir === 'rtl' ? this.next() : this.prev(); }
  right() { this.o.dir === 'rtl' ? this.prev() : this.next(); }

  toggleZoom(cx, cy) {
    const st = this.stage;
    const relX = cx != null ? (st.scrollLeft + cx) / Math.max(1, st.scrollWidth) : 0.5;
    const relY = cy != null ? (st.scrollTop + cy) / Math.max(1, st.scrollHeight) : 0.5;
    this.z = this.z > 1 ? 1 : 2;
    this.root.classList.toggle('zoomed', this.z > 1);
    this.applyChrome();
    this.display(false).then(() => {
      if (this.z > 1) {
        st.scrollLeft = relX * st.scrollWidth - st.clientWidth / 2;
        st.scrollTop = relY * st.scrollHeight - st.clientHeight / 2;
      }
    });
  }

  setOption(key, value) {
    this.o[key] = value;
    if (key === 'kind' && value === 'manga') this.tts?.close();
    this.o.onPrefChange?.(key, value);
    this.applyChrome();
    this.cache.clear();
    this.display(true);
  }

  // ---------- Sự kiện ----------
  bind() {
    const ac = new AbortController();
    this.ac = ac;
    const sig = { signal: ac.signal };
    this.btnLeft.addEventListener('click', () => this.left(), sig);
    this.btnRight.addEventListener('click', () => this.right(), sig);
    this.btnZoom.addEventListener('click', () => this.toggleZoom(), sig);
    this.btnDir.addEventListener('click', () => this.setOption('dir', this.o.dir === 'rtl' ? 'ltr' : 'rtl'), sig);
    this.btnMore.addEventListener('click', () => {
      this.panel.hidden = !this.panel.hidden;
      this.btnMore.setAttribute('aria-expanded', String(!this.panel.hidden));
      if (this.panel.hidden) this.armHide(); else clearTimeout(this.hideTimer);
    }, sig);
    this.label.addEventListener('click', () => this.openGoto(), sig);
    this.root.querySelector('.rd-goto-btn').addEventListener('click', () => this.openGoto(), sig);
    this.root.querySelector('.rd-bms-btn').addEventListener('click', () => this.openBookmarks(), sig);
    this.root.querySelector('.rd-recap-btn').addEventListener('click', () => { this.hideChrome?.(); this.o.onRecap?.(); }, sig);
    this.btnBm.addEventListener('click', () => this.toggleBookmark(), sig);
    this.btnTts.addEventListener('click', () => this.openListen(), sig);
    window.addEventListener('themechange', () => markThemeSeg(this.panel), sig);
    // Đang thao tác trên thanh thì không tự ẩn
    for (const el of [this.head, this.foot]) {
      el.addEventListener('pointerdown', () => { if (this.panel.hidden) this.armHide(6000); }, sig);
    }
    this.slider.addEventListener('pointerdown', () => { this.dragging = true; clearTimeout(this.hideTimer); }, sig);
    window.addEventListener('pointerup', () => { if (this.dragging) { this.dragging = false; this.armHide(); } }, sig);
    this.panel.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.kind) {
        const kind = b.dataset.kind;
        this.o.dir = kind === 'manga' ? (this.o.dir || 'rtl') : 'ltr';
        this.setOption('kind', kind);
        this.o.onPrefChange?.('dir', this.o.dir);
      }
      const m = nextSpreadMode(b, this.o.layout, this.spreadFor(this.page).length > 1);
      if (m) {
        this.o.layout = m;
        setSpreadMode(m);
        this.applyChrome();
        this.cache.clear();
        this.display(true);
      }
      if (b.dataset.themeSet) { window.setTheme?.(b.dataset.themeSet); markThemeSeg(this.panel); }
    }, sig);
    this.coverBox.addEventListener('change', () => this.setOption('coverAlone', this.coverBox.checked), sig);
    this.cropSw.addEventListener('change', () => { this.o.crop = this.cropSw.checked; this.o.onPrefChange?.('crop', this.o.crop); this.display(false).then(() => this.tts?.relayout()); }, sig);
    this.slider.addEventListener('change', () => { this.o.onJump?.(); this.goTo(Number(this.slider.value)); }, sig);
    this.slider.addEventListener('input', () => {
      fillSlider(this.slider);
      const v = Number(this.slider.value);
      this.label.textContent = `${v} / ${this.total} · ${Math.round((v / this.total) * 100)}%`;
    }, sig);
    this.stage.addEventListener('scroll', () => { this.o.onActivity?.(); if (this.sel) this.placeSelBar(); }, { ...sig, passive: true });

    // Chọn chữ → thanh thao tác (Highlight · Ghi chú · Tìm Google · Sao chép)
    let selT = null;
    document.addEventListener('selectionchange', () => { clearTimeout(selT); selT = setTimeout(() => this.onSelChange(), 200); }, sig);
    const keep = (e) => { this.selBarBusy = true; clearTimeout(this.selHideTimer); e.preventDefault(); };
    this.selBar.addEventListener('pointerdown', keep, sig);
    this.selBar.addEventListener('mousedown', (e) => e.preventDefault(), sig);
    this.selBar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sel]');
      const s = this.sel;
      this.selBarBusy = false;
      if (!b || !s) { this.clearSelection(); return; }
      if (b.dataset.sel === 'listen') {
        const ws = window.getSelection();
        const r0 = ws && ws.rangeCount ? ws.getRangeAt(0) : null;
        const hint = r0 ? { node: r0.startContainer, offset: r0.startOffset } : null;
        this.clearSelection();
        this.openListen(hint);
        return;
      }
      this.o.onActivity?.();
      this.o.onSelection?.(b.dataset.sel, s);
      this.clearSelection();
    }, sig);

    // Chạm & vuốt
    let down = null;
    let lastTap = 0;
    let tapTimer = null;
    let hinted = false;
    this.stage.addEventListener('pointerdown', (e) => {
      const sel = window.getSelection();
      down = { x: e.clientX, y: e.clientY, t: performance.now(), hadSel: Boolean(sel && !sel.isCollapsed), pg: e.target.closest?.('.rd-pg'),
        // Chuột bấm lên chữ (laptop) = đang chọn chữ, không phải vuốt lật trang.
        mouseText: e.pointerType === 'mouse' && Boolean(e.target.closest?.('.textLayer')) };
    }, sig);
    this.stage.addEventListener('pointerup', (e) => {
      if (!down) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      const dt = performance.now() - down.t;
      const d0 = down;
      down = null;
      if (e.target.closest('.rd-msg')) return;
      this.o.onActivity?.();
      // Đang có vùng chọn: chạm = bỏ chọn, không lật trang. Vừa kéo chuột chọn chữ (laptop): không coi là vuốt.
      const selNow = window.getSelection();
      if (d0.hadSel) { if (Math.abs(dx) < 10 && Math.abs(dy) < 10) this.clearSelection(); return; }
      if (selNow && !selNow.isCollapsed && this.spreadEl.contains(selNow.anchorNode)) return;
      if (d0.mouseText && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) return;
      // Giữ tay trên trang ảnh scan của sách chữ: báo một lần là trang này không có chữ để chọn.
      if (dt > 500 && Math.abs(dx) < 10 && Math.abs(dy) < 10 && !hinted && d0.pg?.dataset.notext && this.o.kind === 'text') {
        hinted = true;
        toast('Trang này là ảnh scan, không có chữ để chọn');
        return;
      }
      const pinched = (window.visualViewport?.scale || 1) > 1.01;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3 && this.z === 1 && !pinched) {
        // Vuốt: ngón tay sang trái = đi theo hướng "phải" của sách và ngược lại.
        if (dx < 0) this.right(); else this.left();
        return;
      }
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10 || dt > 400) return;
      const now = performance.now();
      const rect = this.stage.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      // Sách chữ: không có chạm đúp phóng to (dùng nút kính lúp) nên chạm là xử lý ngay, không chờ 0,26 giây.
      const instant = this.o.kind === 'text';
      if (!instant && now - lastTap < 300) {
        clearTimeout(tapTimer);
        lastTap = 0;
        this.toggleZoom(cx, cy);
        return;
      }
      lastTap = now;
      const px = e.clientX;
      const py = e.clientY;
      const tgt = e.target;
      const doTap = () => {
        const hit = this.hitHighlight(px, py);
        if (hit) { this.o.onHighlightTap?.(hit); return; }
        const zone = cx / rect.width;
        if (this.z > 1 || pinched || (zone > 0.3 && zone < 0.7)) {
          // Đang nghe: chạm vào một câu khác ở giữa trang = đọc từ câu đó.
          if (this.tts?.tapTarget(tgt)) return;
          if (this.root.classList.contains('immersive')) this.showChrome(); else this.hideChrome();
        }
        else if (zone <= 0.3) this.left();
        else this.right();
      };
      if (instant) doTap(); else tapTimer = setTimeout(doTap, 260);
    }, sig);

    window.addEventListener('keydown', (e) => {
      if (e.target.closest?.('input, textarea')) return;
      if (e.target.closest?.('dialog')) return;
      if (e.key === 'g' || e.key === 'G') { e.preventDefault(); this.openGoto(); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); this.left(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); this.right(); }
      else if (e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); this.next(); }
      else if (e.key === 'PageUp') { e.preventDefault(); this.prev(); }
    }, sig);

    // Gập/mở Fold, xoay màn hình, ẩn/hiện thanh công cụ: tính lại bố cục, giữ nguyên trang.
    let rt = null;
    this.ro = new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        const W = this.stage.clientWidth;
        const H = this.stage.clientHeight;
        if (Math.abs(W - this.lastW) < 2 && Math.abs(H - this.lastH) < 2) return;
        this.lastW = W;
        this.lastH = H;
        this.display(false).then(() => this.tts?.relayout());
      }, 150);
    });
    this.lastW = this.stage.clientWidth;
    this.lastH = this.stage.clientHeight;
    this.ro.observe(this.stage);
    this.stage.focus({ preventScroll: true });
  }

  close() {
    this.closed = true;
    this.tts?.destroy();
    clearTimeout(this.hideTimer);
    document.querySelector('dialog.rd-goto')?.remove();
    document.querySelector('dialog.rd-bms')?.remove();
    this.ac?.abort();
    this.ro?.disconnect();
    this.cache.forEach((p) => p.then(freeCanvas).catch(() => {}));
    this.cache.clear();
    try { if (this.task) this.task.destroy(); else this.pdf?.destroy(); } catch { /* bỏ qua */ }
    this.host.innerHTML = '';
  }
}
