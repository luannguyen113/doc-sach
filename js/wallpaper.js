// Hình nền tải lên: chỉ hiện ở các màn ngoài trình đọc (Thư viện, Ghi chép, Thống kê, Cài đặt).
// Lưu riêng từng máy: ảnh (đã thu nhỏ) trong IndexedDB kv 'wallpaper', độ rõ trong localStorage 'wallLevel'.
// Một lớp phủ màu nền (--bg) đè lên ảnh để chữ luôn đọc được; lớp phủ đổi theo nền Sáng/Kem/Xám xanh/Tối.
import { db } from './db.js';

const KEY = 'wallpaper';
const MAX_SIDE = 1600;
export const LEVELS = [['soft', 'Nhạt'], ['mid', 'Vừa'], ['strong', 'Rõ']];
let url = null;

function el() {
  let w = document.getElementById('wall');
  if (!w) {
    w = document.createElement('div');
    w.id = 'wall';
    w.setAttribute('aria-hidden', 'true');
    document.body.prepend(w);
  }
  return w;
}

export function wallLevel() {
  try { return localStorage.getItem('wallLevel') || 'mid'; } catch { return 'mid'; }
}
export function setWallLevel(v) {
  try { localStorage.setItem('wallLevel', v); } catch { /* bỏ qua */ }
  el().dataset.level = v;
}
export const hasWall = () => Boolean(url);
export const wallUrl = () => url;

function show(blob) {
  if (url) URL.revokeObjectURL(url);
  url = blob ? URL.createObjectURL(blob) : null;
  const w = el();
  w.dataset.level = wallLevel();
  w.style.backgroundImage = url ? `url("${url}")` : '';
  w.hidden = !url;
  document.documentElement.classList.toggle('has-wall', Boolean(url));
}

export async function loadWall() {
  try { show(await db.get('kv', KEY)); } catch { show(null); }
}

// Thu nhỏ cạnh dài về tối đa 1600px, lưu JPEG (vài trăm KB) để mở app nhanh.
async function shrink(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Không đọc được ảnh'))), 'image/jpeg', 0.85));
}

export async function setWall(file) {
  const blob = await shrink(file);
  await db.set('kv', KEY, blob);
  show(blob);
}

export async function clearWall() {
  await db.del('kv', KEY);
  show(null);
}
