// Tóm tắt tới đây (v1.33.0): bảng hiển thị trong trình đọc + gợi ý khi mở lại cuốn lâu chưa đọc.
import { esc, toast, fmtTime } from './ui.js';
import { info, isReflow } from './app-model.js';
import { S } from './app-state.js';
import { makeRecap, loadRecaps, posKey, SUGGEST_DAYS } from './recap.js';

const HEADS = ['Nhân vật đã xuất hiện', 'Diễn biến chính', 'Đang dừng ở đâu'];

// Đổi chữ Gemini trả về thành HTML an toàn: 3 tiêu đề, gạch đầu dòng, đoạn văn.
export function recapHtml(text) {
  const out = [];
  let ul = false;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim();
    if (!line) continue;
    const head = HEADS.find((h) => line.replace(/[:：]$/, '').toLowerCase() === h.toLowerCase());
    const li = /^[-•*]\s+/.test(line);
    if (!li && ul) { out.push('</ul>'); ul = false; }
    if (head) out.push(`<h3>${esc(head)}</h3>`);
    else if (li) { if (!ul) { out.push('<ul>'); ul = true; } out.push(`<li>${esc(line.replace(/^[-•*]\s+/, ''))}</li>`); }
    else out.push(`<p>${esc(line)}</p>`);
  }
  if (ul) out.push('</ul>');
  return out.join('');
}

// Bản tóm tắt đã lưu của tập ngay trước (bộ nhiều tập), để nối mạch câu chuyện.
function prevVolumeRecap(b, recaps) {
  const x = info(b);
  if (!x.series) return null;
  const pv = S.books.map(info).find((o) => o.series === x.series && o.genre === x.genre && o.vol === x.vol - 1);
  return pv && recaps[pv.id] ? { ...recaps[pv.id], where: `${recaps[pv.id].where} của tập ${pv.vol}` } : null;
}

export async function openRecap(b) {
  const reader = S.reader;
  if (!reader?.recapSource) return;
  const key = S.settings.geminiKey;
  if (!key) { toast('Cần Gemini API key: vào Cài đặt → Gemini để nhập'); return; }
  const src = await reader.recapSource();
  if (!src) { toast('Tóm tắt chỉ dành cho sách chữ (không áp cho truyện tranh)'); return; }
  if (src.scanned) { toast('PDF dạng ảnh scan chưa có lớp chữ nên chưa tóm tắt được'); return; }
  const recaps = await loadRecaps();
  const cur = recaps[b.id];
  const pos = posKey(src);

  document.querySelector('dialog.recap')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet recap';
  dlg.setAttribute('aria-label', 'Tóm tắt tới đây');
  dlg.innerHTML = `<div class="sheet-body"><h2 class="sheet-title">Tóm tắt tới đây</h2><div class="recap-body" aria-live="polite"></div>
    <div class="sheet-actions"><button type="button" class="btn ghost" data-close>Đóng</button><button type="button" class="btn primary" data-make hidden></button></div></div>`;
  const body = dlg.querySelector('.recap-body');
  const make = dlg.querySelector('[data-make]');
  let busy = false;
  const showRec = (r, stale) => {
    body.innerHTML = `${stale ? `<p class="banner">Bản này tóm tắt tới ${esc(r.where)}. Anh đang ở chỗ khác.</p>` : ''}
      <div class="recap-text">${recapHtml(r.text)}</div>
      <p class="muted xs">Tới ${esc(r.where)} · ${esc(fmtTime(r.at))}${r.usedPrev ? ' · có nối tóm tắt tập trước' : ''}. Chỉ gửi phần đã đọc. Với truyện nổi tiếng, Gemini có thể đã biết trước cốt truyện nên vẫn có rủi ro lộ tình tiết.</p>`;
    make.hidden = false;
    make.textContent = stale ? 'Tóm tắt tới chỗ này' : 'Tạo lại';
  };
  const run = async () => {
    if (busy) return;
    busy = true;
    make.hidden = true;
    body.innerHTML = '<p class="recap-step muted">Đang chuẩn bị…</p>';
    try {
      const rec = await makeRecap({
        key, bookId: b.id, title: info(b).series || info(b).title, src, prev: prevVolumeRecap(b, recaps),
        onStep: (t) => { const el = body.querySelector('.recap-step'); if (el) el.textContent = t; },
      });
      recaps[b.id] = rec;
      showRec(rec, false);
    } catch (e) {
      body.innerHTML = `<p class="banner warn">${esc(e.message || 'Không tóm tắt được')}</p>`;
      make.hidden = false;
      make.textContent = 'Thử lại';
    }
    busy = false;
  };
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) dlg.close();
    else if (e.target.closest('[data-make]')) run();
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  if (cur && cur.pos === pos) showRec(cur, false);
  else if (cur) showRec(cur, true);
  else run();
}

// R1: mở lại cuốn sách chữ đang đọc dở mà hơn 7 ngày chưa mở → gợi ý một chạm, không tự gọi Gemini.
export function maybeSuggestRecap(b, prevProgress, kind) {
  if (!S.settings.geminiKey || !prevProgress || prevProgress.finished) return;
  if (!(isReflow(b) || kind === 'text')) return;
  if (!(prevProgress.updatedAt < Date.now() - SUGGEST_DAYS * 864e5)) return;
  const days = Math.floor((Date.now() - prevProgress.updatedAt) / 864e5);
  setTimeout(() => {
    if (S.readingId !== b.id) return;
    toast(`${days} ngày rồi chưa mở cuốn này`, { label: 'Tóm tắt tới đây', fn: () => openRecap(b) });
  }, 1800);
}
