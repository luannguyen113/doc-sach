// v1.28.0: Tự cắt lề trắng cho PDF/CBZ.
// Dò khung nội dung của từng trang từ ảnh trang đã vẽ (thu nhỏ còn 240px), rồi gộp lại thành MỘT khung chung cho cả cuốn
// để các trang không lúc to lúc nhỏ khi lật. Trang bìa (trang 1) dùng khung riêng.
// Nguyên tắc an toàn: chỉ nới khung ra, không bao giờ thu vào; có lề an toàn; trang tràn viền (ảnh chạm mép) thì không cắt.

const SAMPLE_W = 240;
const DIFF = 28; // độ lệch màu so với nền để coi là "có nội dung" (thấp để không bỏ sót chữ nhạt)
const MIN_HITS = 2; // một hàng/cột cần ít nhất 2 điểm có nội dung (bỏ qua hạt bụi lẻ của bản scan)
export const PAD = 0.015; // lề an toàn mỗi phía (tỉ lệ so với trang)
const MIN_GAIN = 0.04; // cắt được ít hơn 4% cả hai chiều thì thôi, không cắt

// Khung nội dung { l, t, r, b } (tỉ lệ 0–1) của một trang; null nếu trang trắng.
// Trang tràn viền (mép trang không cùng một màu nền) → cả trang.
export function contentBox(canvas) {
  if (!canvas?.width || !canvas?.height) return null;
  const W = SAMPLE_W;
  const H = Math.max(8, Math.round((canvas.height * W) / canvas.width));
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(canvas, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data;
  c.width = 0;
  c.height = 0;
  // Màu nền = trung vị các điểm ở mép trang.
  const edge = [];
  for (let X = 0; X < W; X++) edge.push(X * 4, ((H - 1) * W + X) * 4);
  for (let Y = 1; Y < H - 1; Y++) edge.push(Y * W * 4, (Y * W + W - 1) * 4);
  const med = (k) => edge.map((i) => d[i + k]).sort((a, b) => a - b)[edge.length >> 1];
  const bg = [med(0), med(1), med(2)];
  const off = (i) => Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2])) > DIFF;
  const edgeOff = edge.filter(off).length / edge.length;
  if (edgeOff > 0.1) return { l: 0, t: 0, r: 1, b: 1 };
  const rows = new Uint16Array(H);
  const cols = new Uint16Array(W);
  for (let Y = 0; Y < H; Y++) {
    for (let X = 0; X < W; X++) {
      if (off((Y * W + X) * 4)) { rows[Y] += 1; cols[X] += 1; }
    }
  }
  const first = (a) => a.findIndex((v) => v >= MIN_HITS);
  const last = (a) => a.length - 1 - [...a].reverse().findIndex((v) => v >= MIN_HITS);
  const y0 = first(rows);
  const x0 = first(cols);
  if (y0 < 0 || x0 < 0) return null;
  return { l: x0 / W, t: y0 / H, r: (last(cols) + 1) / W, b: (last(rows) + 1) / H };
}

export function unionBox(a, b) {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  return { l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) };
}

// b có rộng hơn a đáng kể không (để quyết định vẽ lại).
export function grows(a, b) {
  if (!b) return false;
  if (!a) return true;
  const e = 0.004;
  return b.l < a.l - e || b.t < a.t - e || b.r > a.r + e || b.b > a.b + e;
}

// Khung dùng để hiển thị: thêm lề an toàn; cắt không đáng kể thì trả về null (không cắt).
export function viewBox(raw) {
  if (!raw) return null;
  const v = { l: Math.max(0, raw.l - PAD), t: Math.max(0, raw.t - PAD), r: Math.min(1, raw.r + PAD), b: Math.min(1, raw.b + PAD) };
  if (v.r - v.l > 1 - MIN_GAIN && v.b - v.t > 1 - MIN_GAIN) return null;
  if (v.r - v.l < 0.2 || v.b - v.t < 0.2) return null; // khung quá nhỏ: nhiều khả năng dò sai, không cắt
  return v;
}

export function loadBoxes(key) {
  if (!key) return {};
  try { return JSON.parse(localStorage.getItem(`cropbox:${key}`) || '{}') || {}; } catch { return {}; }
}
export function saveBoxes(key, v) {
  if (!key) return;
  try { localStorage.setItem(`cropbox:${key}`, JSON.stringify(v)); } catch { /* bỏ qua */ }
}
