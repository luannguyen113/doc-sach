// Tóm tắt tới chỗ đang đọc (v1.33.0), chỉ cho sách chữ (PDF chế độ Sách chữ có lớp chữ, EPUB/MOBI/PRC/AZW3).
// Chống spoil (R2): chỉ gửi chữ từ đầu sách tới chỗ đang hiện; lời nhắc cấm dùng hiểu biết có sẵn về tác phẩm.
// Sách dài (R3): chia thành đoạn cố định (PDF 40 trang; EPUB gom chương theo dung lượng). Đoạn đã đọc qua được ghi chú
// một lần rồi lưu lại (kv 'recapNotes'), lần sau chỉ gửi ghi chú + phần đang đọc dở. Bản tóm tắt lưu ở kv 'recaps' (R5).
import { db } from './db.js';
import { gem, pickGeminiModels, markDead } from './paper.js';

export const BLOCK_PAGES = 40;
export const BLOCK_BYTES = 300_000;
export const TAIL_MAX = 120_000;
export const SUGGEST_DAYS = 7;

const RULES = [
  'QUY TẮC BẮT BUỘC:',
  '- Chỉ dựa vào văn bản được cung cấp bên dưới. TUYỆT ĐỐI không dùng hiểu biết có sẵn về tác phẩm, tác giả, phim hay bản chuyển thể, kể cả khi bạn nhận ra tác phẩm.',
  '- Không nhắc, không ám chỉ, không dự đoán bất kỳ nhân vật, sự kiện hay bí mật nào chưa xuất hiện trong văn bản.',
  '- Văn bản không đủ để nói điều gì thì bỏ qua, không đoán.',
  '- Viết bằng tiếng Việt, dù sách viết bằng ngôn ngữ nào. Giữ tên riêng như trong sách.',
].join('\n');

export function notesPrompt(title, label, text) {
  return [`Bạn ghi chú giúp người đọc cuốn "${title}". Đây là ${label}.`, RULES,
    'Viết ghi chú tối đa 200 từ: nhân vật xuất hiện (vai trò, quan hệ), sự kiện chính theo thứ tự, chi tiết có vẻ quan trọng về sau. Không mở đầu, không kết luận.',
    '--- VĂN BẢN ---', text].join('\n\n');
}

export function finalPrompt(title, where, parts) {
  return [`Người đọc đang đọc cuốn "${title}", dừng ở ${where}. Họ lâu rồi mới đọc lại và cần nhớ lại câu chuyện tới đúng chỗ này.`, RULES,
    'Viết bản tóm tắt 150–250 từ, gồm đúng 3 phần, mỗi phần mở đầu bằng tiêu đề trên một dòng riêng:',
    'Nhân vật đã xuất hiện\n(gạch đầu dòng "- Tên: vai trò, quan hệ", tối đa 8 người quan trọng nhất)',
    'Diễn biến chính\n(một đoạn văn ngắn theo thứ tự thời gian)',
    'Đang dừng ở đâu\n(1–2 câu về cảnh/tình huống ở cuối văn bản)',
    'Không thêm lời chào, không nhận xét, không dùng ký hiệu Markdown như ** hay #.',
    ...parts].join('\n\n');
}

// Băm ngắn để biết chữ của đoạn có đổi không (file sách bị thay thì ghi chú cũ bỏ đi).
export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + ':' + str.length;
}

// Kế hoạch chia đoạn. Trả về { blocks: [{ key, label, units }], tail: { label, units }, where }.
// units = danh sách trang (PDF) hoặc chương (EPUB) cần lấy chữ.
export function plan(src) {
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  if (src.kind === 'pdf') {
    const closed = Math.floor((src.last - 1) / BLOCK_PAGES) * BLOCK_PAGES;
    const blocks = [];
    for (let a = 1; a <= closed; a += BLOCK_PAGES) blocks.push({ key: `p${a}-${a + BLOCK_PAGES - 1}`, label: `trang ${a}–${a + BLOCK_PAGES - 1}`, units: range(a, a + BLOCK_PAGES - 1) });
    return { blocks, tail: { label: `trang ${closed + 1}–${src.last}`, units: range(closed + 1, src.last) }, where: `trang ${src.last}` };
  }
  // EPUB: gom chương liên tiếp tới khi đủ BLOCK_BYTES (theo dung lượng file, không phụ thuộc chỗ đang đọc nên ranh giới cố định).
  const groups = [];
  let g = [];
  let size = 0;
  src.sizes.forEach((sz, i) => {
    g.push(i); size += sz;
    if (size >= BLOCK_BYTES) { groups.push(g); g = []; size = 0; }
  });
  if (g.length) groups.push(g);
  const gi = groups.findIndex((x) => x.includes(src.cur));
  const blocks = groups.slice(0, gi).map((x) => ({ key: `s${x[0]}-${x[x.length - 1]}`, label: `chương ${x[0] + 1}–${x[x.length - 1] + 1} (theo file sách)`, units: x }));
  const tailUnits = groups[gi].filter((i) => i <= src.cur);
  return { blocks, tail: { label: 'phần đang đọc dở', units: tailUnits }, where: `trang quy đổi ${src.page}` };
}

// Gọi Gemini lấy chữ (không phải JSON). Thử lần lượt các model; lỗi tạm thời thì sang model kế tiếp.
export async function generate(key, prompt, { timeout = 90_000 } = {}) {
  if (!key) throw new Error('Chưa nhập Gemini API key (vào Cài đặt để nhập)');
  if (!navigator.onLine) throw new Error('Đang offline, cần mạng để tóm tắt');
  const models = await pickGeminiModels(key);
  const notes = [];
  for (const model of models.slice(0, 4)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    const body = (thinking) => JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, ...(thinking ? { thinkingConfig: thinking } : {}) },
    });
    const send = (thinking) => gem(`models/${model}:generateContent`, key, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body(thinking), signal: ctrl.signal });
    try {
      let res = await send(/^gemini-2\./.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: 'low' });
      if (res.status === 400) {
        const t = await res.text();
        if (/thinking/i.test(t)) res = await send(null);
        else throw Object.assign(new Error(`Gemini từ chối yêu cầu: ${t.slice(0, 160)}`), { fatal: true });
      }
      if (res.status === 403) throw Object.assign(new Error('Gemini API key không hợp lệ hoặc chưa được phép dùng từ app này'), { fatal: true });
      if (res.status === 402) throw Object.assign(new Error('Gemini báo hết tiền trả trước (lỗi 402)'), { fatal: true });
      if (res.status === 404) { await markDead(model); throw new Error('404'); }
      if (!res.ok) throw new Error(String(res.status));
      const j = await res.json();
      const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
      if (!text) throw new Error('trống');
      return { text, model };
    } catch (e) {
      if (e.fatal) throw e;
      notes.push(`${model.replace('gemini-', '')}: ${e.name === 'AbortError' ? 'quá giờ' : e.message}`);
    } finally { clearTimeout(timer); }
  }
  throw new Error(`Gemini chưa tóm tắt được (${notes.join(' · ')}). Thử lại sau.`);
}

export async function loadRecaps() { return (await db.get('kv', 'recaps')) || {}; }
export async function saveRecap(bookId, rec) {
  const m = await loadRecaps();
  m[bookId] = rec;
  await db.set('kv', 'recaps', m);
  return rec;
}

/**
 * Tạo bản tóm tắt. src từ reader.recapSource(). prev = bản tóm tắt đã lưu của tập trước (bộ nhiều tập) hoặc null.
 * onStep(text) báo tiến độ. Trả về bản ghi đã lưu.
 */
export async function makeRecap({ key, bookId, title, src, prev, onStep = () => {}, gen = generate }) {
  const pl = plan(src);
  const textOf = async (units) => {
    const out = [];
    for (const u of units) {
      const t = src.kind === 'pdf' ? await src.pageText(u) : await src.sectionText(u);
      if (t) out.push(t);
    }
    return out.join('\n');
  };
  const cache = (await db.get('kv', 'recapNotes')) || {};
  const notes = [];
  let usedModel = '';
  for (let i = 0; i < pl.blocks.length; i += 1) {
    const b = pl.blocks[i];
    onStep(`Đang đọc ${b.label} (${i + 1}/${pl.blocks.length + 1})…`);
    const text = await textOf(b.units);
    if (!text) continue;
    const ck = `${bookId}|${b.key}`;
    const h = hash(text);
    if (cache[ck]?.h === h) { notes.push(`Ghi chú ${b.label}:\n${cache[ck].notes}`); continue; }
    onStep(`Đang ghi chú ${b.label} (${i + 1}/${pl.blocks.length + 1})…`);
    const r = await gen(key, notesPrompt(title, b.label, text));
    usedModel = r.model;
    cache[ck] = { h, notes: r.text, at: Date.now() };
    await db.set('kv', 'recapNotes', cache);
    notes.push(`Ghi chú ${b.label}:\n${r.text}`);
  }
  onStep(`Đang đọc ${pl.tail.label}…`);
  let tail = await textOf(pl.tail.units);
  if (tail.length > TAIL_MAX) tail = `[…]${tail.slice(-TAIL_MAX)}`;
  if (!notes.length && !tail.trim()) throw new Error('Không lấy được chữ trong sách để tóm tắt');
  onStep('Đang viết bản tóm tắt…');
  const parts = [];
  if (prev?.text) parts.push(`--- TÓM TẮT CÁC TẬP TRƯỚC (đã làm từ trước, tới ${prev.where}) ---\n${prev.text}`);
  if (notes.length) parts.push(`--- GHI CHÚ CÁC PHẦN ĐÃ ĐỌC ---\n${notes.join('\n\n')}`);
  parts.push(`--- VĂN BẢN NGUYÊN GỐC ${pl.tail.label.toUpperCase()} (tới chỗ đang dừng) ---\n${tail}`);
  const r = await gen(key, finalPrompt(title, pl.where, parts));
  return saveRecap(bookId, { pos: posKey(src), where: pl.where, text: r.text, model: r.model || usedModel, at: Date.now(), usedPrev: Boolean(prev?.text) });
}

// Khoá vị trí: tóm tắt đã lưu đúng chỗ đang đọc thì mở lại ngay, không gọi Gemini.
export const posKey = (src) => (src.kind === 'pdf' ? `p${src.last}` : `e${src.page}`);
