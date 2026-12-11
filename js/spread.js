// v1.27.0: Tự xoay 1/2 trang — dùng chung cho trình đọc PDF/CBZ và sách dàn chữ.
// Chế độ lưu RIÊNG TỪNG MÁY (localStorage, không đồng bộ): Fold và iPad cần cách hiển thị khác nhau.
//   'auto'   = Tự xoay: cầm ngang → 2 trang, cầm dọc → 1 trang (kể cả mở Fold cầm dọc).
//   'single' = Luôn 1 trang, 'double' = Luôn 2 trang (khi tắt Tự xoay).
// Màn hẹp (cạnh ngắn < 600px, vd màn ngoài Fold, điện thoại) luôn 1 trang ở chế độ tự xoay, kể cả cầm ngang.
const KEY = 'spreadMode';
const MODES = ['auto', 'single', 'double'];
export const NARROW_PX = 600;

export function getSpreadMode() {
  try {
    const v = localStorage.getItem(KEY);
    return MODES.includes(v) ? v : 'auto';
  } catch { return 'auto'; }
}

export function setSpreadMode(m) {
  if (!MODES.includes(m)) return;
  try { localStorage.setItem(KEY, m); } catch { /* bỏ qua */ }
  window.dispatchEvent(new CustomEvent('spreadmodechange', { detail: m }));
}

// Máy đang cầm ngang trên màn đủ rộng?
export function isLandscapeWide(w = window.innerWidth, h = window.innerHeight) {
  return w > h && Math.min(w, h) >= NARROW_PX;
}

export function wantDouble(mode, w, h) {
  if (mode === 'single') return false;
  if (mode === 'double') return true;
  return isLandscapeWide(w, h);
}

// Hàng điều khiển trong bảng tuỳ chọn khi đọc: chip Tự xoay + nút 1 trang / 2 trang (hiện khi tắt Tự xoay).
export function spreadRowHtml() {
  return `<div class="seg spread-row" role="group" aria-label="Số trang">
    <span class="seg-label">Số trang</span>
    <button type="button" class="spread-auto" data-spread="auto" aria-pressed="false">Tự xoay 1/2 trang</button>
    <button type="button" class="spread-fix" data-spread="single">1 trang</button>
    <button type="button" class="spread-fix" data-spread="double">2 trang</button>
  </div>`;
}

// Đánh dấu trạng thái hàng điều khiển. Khi đang tự xoay, nút 1/2 trang ẩn đi.
export function markSpreadRow(root, mode) {
  const auto = mode === 'auto';
  root.querySelectorAll('[data-spread]').forEach((b) => {
    if (b.dataset.spread === 'auto') {
      b.setAttribute('aria-pressed', String(auto));
      b.textContent = auto ? 'Tự xoay 1/2 trang: Bật' : 'Tự xoay 1/2 trang: Tắt';
    } else {
      b.hidden = auto;
      b.setAttribute('aria-pressed', String(b.dataset.spread === mode));
    }
  });
}

// Bấm vào một nút trong hàng → chế độ mới (hoặc null nếu không phải nút của hàng này).
// Tắt Tự xoay thì giữ nguyên số trang đang thấy lúc đó (đang 2 trang → Luôn 2 trang).
export function nextSpreadMode(btn, mode, showingDouble) {
  const v = btn?.dataset?.spread;
  if (!v) return null;
  if (v === 'auto') return mode === 'auto' ? (showingDouble ? 'double' : 'single') : 'auto';
  return v;
}
