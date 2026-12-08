// Đọc file CBZ (ZIP chứa ảnh từng trang) mà không cần tải trọn file:
// đọc mục lục ZIP ở cuối file, rồi chỉ lấy đúng đoạn byte của ảnh trang đang xem.
// Trả về một đối tượng giả lập giao diện tài liệu của PDF.js (numPages, getPage, getViewport, render…)
// để trình đọc PDF dùng lại nguyên vẹn: lật trang, 1–2 trang, phóng to, dấu trang, tiến độ, offline.
// Trang là ảnh nên không có lớp chữ (giống PDF scan): không highlight, không nghe sách.

const IMG = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp' };
const TAIL = 65557 + 22; // EOCD tối đa 22 byte + chú thích 65535 byte
const BLOB_MAX = 8; // giữ tạm ảnh nén của vài trang gần nhất để lật qua lại không tải lại

export class CbzError extends Error { get name() { return 'CbzError'; } }

const u16 = (d, o) => d.getUint16(o, true);
const u32 = (d, o) => d.getUint32(o, true);
const u64 = (d, o) => d.getUint32(o, true) + d.getUint32(o + 4, true) * 2 ** 32;
const extOf = (name) => (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
const natural = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });

// Tên file trong ZIP: thường là UTF-8; file cũ không đánh dấu thì thử UTF-8, hỏng thì đọc từng byte.
function decodeName(bytes, utf8) {
  try { return new TextDecoder('utf-8', { fatal: !utf8 }).decode(bytes); } catch { /* tên mã hoá cũ */ }
  return Array.from(bytes, (c) => String.fromCharCode(c)).join('');
}

// Tìm mục lục (central directory) của file ZIP.
async function readDirectory(src) {
  // Thường file không có chú thích: đọc 4 KB cuối là đủ; không thấy thì mới đọc rộng ra 64 KB.
  let tail, tailStart, eocd = -1;
  for (const want of [4096, TAIL]) {
    tailStart = Math.max(0, src.length - want);
    tail = new DataView(await src.read(tailStart, src.length));
    for (let i = tail.byteLength - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
    if (eocd >= 0 || tailStart === 0) break;
  }
  if (eocd < 0) throw new CbzError('Không phải file CBZ (ZIP) hợp lệ');
  let count = u16(tail, eocd + 10);
  let size = u32(tail, eocd + 12);
  let offset = u32(tail, eocd + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    // ZIP64: bản ghi định vị nằm ngay trước EOCD.
    const loc = eocd - 20;
    if (loc < 0 || u32(tail, loc) !== 0x07064b50) throw new CbzError('File ZIP64 không đọc được');
    const z64 = u64(tail, loc + 8);
    const rec = new DataView(await src.read(z64, z64 + 56));
    if (u32(rec, 0) !== 0x06064b50) throw new CbzError('File ZIP64 không đọc được');
    count = u64(rec, 32);
    size = u64(rec, 40);
    offset = u64(rec, 48);
  }
  const cd = offset >= tailStart ? new DataView(tail.buffer, offset - tailStart, size) : new DataView(await src.read(offset, offset + size));
  const out = [];
  let p = 0;
  for (let i = 0; i < count && p + 46 <= cd.byteLength; i++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const flags = u16(cd, p + 8);
    const method = u16(cd, p + 10);
    let comp = u32(cd, p + 20);
    let raw = u32(cd, p + 24);
    const nl = u16(cd, p + 28);
    const el = u16(cd, p + 30);
    const cl = u16(cd, p + 32);
    let local = u32(cd, p + 42);
    const name = decodeName(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl), flags & 0x800);
    // Trường mở rộng ZIP64 chứa kích thước/vị trí thật khi vượt 4 GB.
    let e = p + 46 + nl;
    const eEnd = e + el;
    while (e + 4 <= eEnd) {
      const id = u16(cd, e);
      const len = u16(cd, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (raw === 0xffffffff) { raw = u64(cd, q); q += 8; }
        if (comp === 0xffffffff) { comp = u64(cd, q); q += 8; }
        if (local === 0xffffffff) { local = u64(cd, q); }
      }
      e += 4 + len;
    }
    out.push({ name, method, comp, raw, local, nl, encrypted: Boolean(flags & 1) });
    p += 46 + nl + el + cl;
  }
  return out;
}

// Chỉ giữ ảnh trang; bỏ thư mục, file ẩn, rác của macOS. Xếp theo tên tự nhiên (2 < 10).
export function pageEntries(entries) {
  return entries
    .filter((x) => !x.name.endsWith('/') && IMG[extOf(x.name)])
    .filter((x) => !/(^|\/)(__MACOSX|\.)/.test(x.name))
    .sort((a, b) => natural.compare(a.name, b.name));
}

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  return new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
}

class CbzPage {
  constructor(doc, n) { this.doc = doc; this.n = n; this.size = doc.sizes.get(n); }
  getViewport({ scale = 1 } = {}) {
    return { width: this.size.w * scale, height: this.size.h * scale, scale };
  }
  async getTextContent() { return { items: [] }; }
  render({ canvas, viewport }) {
    const promise = (async () => {
      const blob = await this.doc.blob(this.n);
      // Giải mã thẳng về đúng cỡ cần vẽ để không giữ ảnh scan khổ lớn trong bộ nhớ.
      const w = Math.max(1, Math.round(viewport.width));
      const opts = w < this.size.w ? { resizeWidth: w, resizeQuality: 'high' } : {};
      const bmp = await createImageBitmap(blob, opts);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close();
    })();
    return { promise };
  }
}

export class CbzDocument {
  constructor(src, pages) {
    this.src = src;
    this.pages = pages;
    this.numPages = pages.length;
    this.sizes = new Map();
    this.blobs = new Map(); // n -> Promise<Blob>
    this.destroyed = false;
  }

  static async open(src) {
    const all = await readDirectory(src);
    const pages = pageEntries(all);
    if (!pages.length) throw new CbzError('File CBZ không có ảnh trang nào');
    if (pages.some((x) => x.encrypted)) throw new CbzError('File CBZ có mật khẩu, app chưa hỗ trợ');
    return new CbzDocument(src, pages);
  }

  // Ảnh nén của trang n (lấy từ Drive hoặc bản offline trên máy).
  blob(n) {
    if (this.blobs.has(n)) {
      const p = this.blobs.get(n);
      this.blobs.delete(n);
      this.blobs.set(n, p);
      return p;
    }
    const x = this.pages[n - 1];
    const p = (async () => {
      // Đọc đầu mục + dữ liệu trong một lần (thừa ít byte cho trường mở rộng), thiếu thì đọc thêm.
      const guess = 30 + x.nl + 256;
      const end = Math.min(this.src.length, x.local + guess + x.comp);
      let buf = new Uint8Array(await this.src.read(x.local, end));
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      if (u32(dv, 0) !== 0x04034b50) throw new CbzError('Trang trong file CBZ bị lỗi');
      const start = 30 + u16(dv, 26) + u16(dv, 28);
      if (start + x.comp > buf.byteLength) buf = new Uint8Array(await this.src.read(x.local, x.local + start + x.comp));
      let data = buf.subarray(start, start + x.comp);
      if (x.method === 8) data = new Uint8Array(await inflate(data));
      else if (x.method !== 0) throw new CbzError('File CBZ nén theo kiểu app chưa hỗ trợ');
      return new Blob([data], { type: IMG[extOf(x.name)] });
    })();
    this.blobs.set(n, p);
    p.catch(() => this.blobs.delete(n));
    while (this.blobs.size > BLOB_MAX) this.blobs.delete(this.blobs.keys().next().value);
    return p;
  }

  async getPage(n) {
    if (this.destroyed) throw new Error('closed');
    if (!this.sizes.has(n)) {
      const bmp = await createImageBitmap(await this.blob(n));
      this.sizes.set(n, { w: bmp.width, h: bmp.height });
      bmp.close();
    }
    return new CbzPage(this, n);
  }

  async getOutline() { return null; }
  destroy() { this.destroyed = true; this.blobs.clear(); }
}
