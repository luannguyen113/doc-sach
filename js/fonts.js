// Font chữ dùng chung cho cả app và trang sách dàn chữ (EPUB/MOBI/PRC).
// 2 font mặc định dùng font sẵn có của máy; 3 font đóng gói trong thư mục fonts/ (đủ dấu tiếng Việt, đọc được offline).
// Lựa chọn lưu riêng từng máy (localStorage 'font'), do js/theme.js gắn lên <html data-font="..."> trước khi app chạy;
// css/fonts.css khai báo @font-face và biến --font theo data-font.
// PDF giữ nguyên font trong file, không đổi theo lựa chọn này.

export const FONTS = {
  serif: { label: 'Có chân', stack: "'Noto Serif', 'Source Serif Pro', Georgia, 'Times New Roman', serif" },
  sans: { label: 'Không chân', stack: "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif" },
  literata: { label: 'Literata', family: 'Literata', file: 'literata', stack: "'Literata', Georgia, serif" },
  bevietnam: { label: 'Be Vietnam Pro', family: 'Be Vietnam Pro', file: 'be-vietnam-pro', stack: "'Be Vietnam Pro', system-ui, sans-serif" },
  bitter: { label: 'Bitter', family: 'Bitter', file: 'bitter', stack: "'Bitter', Georgia, serif" },
};
export const FONT_KEYS = Object.keys(FONTS);

const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const VIET = 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB';
const FACES = [['400', 'normal'], ['700', 'normal'], ['400', 'italic']];

// Danh sách file font đóng gói (để service worker lưu sẵn và để kiểm thử).
export const FONT_FILES = FONT_KEYS.filter((k) => FONTS[k].file).flatMap((k) =>
  ['latin', 'vietnamese'].flatMap((sub) => FACES.map(([w, s]) => `fonts/${FONTS[k].file}-${sub}-${w}-${s}.woff2`)));

export function fontPref() {
  try { const v = localStorage.getItem('font'); return FONTS[v] ? v : ''; } catch { return ''; }
}

export function fontStack(key) {
  return (FONTS[key] || FONTS.sans).stack;
}

// @font-face cho một font đóng gói, đường dẫn tuyệt đối (dùng được bên trong khung trang sách EPUB).
export function fontFaceCss(key) {
  const f = FONTS[key];
  if (!f || !f.file) return '';
  const base = new URL('../fonts/', import.meta.url).href;
  return ['latin', 'vietnamese'].flatMap((sub) => FACES.map(([w, s]) =>
    `@font-face{font-family:'${f.family}';font-style:${s};font-weight:${w};font-display:swap;src:url(${base}${f.file}-${sub}-${w}-${s}.woff2) format('woff2');unicode-range:${sub === 'latin' ? LATIN : VIET};}`)).join('\n');
}

// Đổi font cho cả app (@font-face của app nằm sẵn trong css/fonts.css). Phát sự kiện 'fontchange' để trình đọc EPUB vẽ lại.
export function setFont(key) {
  if (!FONTS[key]) return;
  try { localStorage.setItem('font', key); } catch { /* bỏ qua */ }
  document.documentElement.setAttribute('data-font', key);
  window.dispatchEvent(new Event('fontchange'));
}
