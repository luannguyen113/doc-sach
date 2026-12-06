// "Về chỗ đang đọc" (v1.24.0): khi nhảy xa (mở từ highlight, dấu trang, mục lục, kéo thanh tiến độ)
// thì nhớ chỗ đang đọc dở, không ghi đè chỗ đó, và hiện nút nổi để quay về.
import { esc, icon } from './ui.js';

const PAGE_NEAR = 1; // PDF: lệch ≤ 1 trang coi như cùng chỗ
const FRAC_NEAR = 0.003; // sách dàn chữ: lệch < 0,3% sách coi như cùng chỗ
const PAGE_STEP = 3; // lật dần: mỗi bước ≤ 3 trang
const FRAC_STEP = 0.02; // lật dần (sách dàn chữ): mỗi bước < 2% sách

const isFlow = (a) => Boolean(a?.cfi);

export function near(pos, a) {
  if (!pos || !a) return false;
  if (isFlow(a) && pos.fraction != null) return Math.abs(pos.fraction - (a.fraction || 0)) < FRAC_NEAR;
  return Math.abs(pos.page - a.page) <= PAGE_NEAR;
}

// Lật trang dần dần từ trước chỗ cũ tới (hoặc qua) chỗ cũ.
export function crossed(prev, pos, a) {
  if (!prev || !pos || !a) return false;
  if (isFlow(a) && pos.fraction != null && prev.fraction != null) {
    const f = a.fraction || 0;
    return prev.fraction < f && pos.fraction >= f - FRAC_NEAR / 2 && pos.fraction - prev.fraction <= FRAC_STEP;
  }
  return prev.page < a.page && pos.page >= a.page && pos.page - prev.page <= PAGE_STEP;
}

export function retLabel(a) {
  if (!a) return '';
  if (isFlow(a)) {
    const pct = `${Math.round((a.fraction || 0) * 100)}%`;
    return a.chapter ? `${a.chapter} · ${pct}` : pct;
  }
  return `Trang ${a.page}`;
}

// Trạng thái cho một cuốn đang mở. decide(pos) trả về true nếu được lưu vị trí này làm chỗ đang đọc.
export class ReturnPoint {
  constructor() { this.r = null; }
  get active() { return Boolean(this.r); }
  get anchor() { return this.r?.anchor || null; }
  start(id, anchor) {
    if (this.r || !anchor || anchor.finished) return false;
    this.r = { id, anchor: { ...anchor }, last: null, fresh: true };
    return true;
  }
  clear() { const r = this.r; this.r = null; return r; }
  // → { save: bool, cleared: bool }
  decide(id, pos) {
    const r = this.r;
    if (!r || r.id !== id) return { save: true, cleared: false };
    const prev = r.last;
    r.last = pos;
    if (r.fresh) {
      r.fresh = false;
      if (near(pos, r.anchor)) { this.r = null; return { save: true, cleared: true }; }
      return { save: false, cleared: false };
    }
    if (pos.finished || crossed(prev, pos, r.anchor)) { this.r = null; return { save: true, cleared: true }; }
    return { save: false, cleared: false };
  }
}

// Nút nổi trong trình đọc (gắn vào .rd của PDF lẫn sách dàn chữ).
export function mountPill(root, label, { onBack, onKeep }) {
  root.querySelector('.ret-pill')?.remove();
  const el = document.createElement('div');
  el.className = 'ret-pill';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Về chỗ đang đọc');
  el.innerHTML = `<button type="button" class="ret-back">${icon('back', 18)}<span>Về chỗ đang đọc</span><small>${esc(label)}</small></button>`
    + `<button type="button" class="ret-x" aria-label="Đọc tiếp từ đây" title="Đọc tiếp từ đây">${icon('close', 18)}</button>`;
  el.querySelector('.ret-back').addEventListener('click', () => onBack?.());
  el.querySelector('.ret-x').addEventListener('click', () => onKeep?.());
  root.appendChild(el);
  return el;
}
export function unmountPill(root) { root?.querySelector('.ret-pill')?.remove(); }
