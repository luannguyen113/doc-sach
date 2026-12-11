// Đánh giá khi đọc xong (điểm nguyên 1–10 + nhận xét) (tách từ app.js, v1.28.0).
import { esc, toast } from './ui.js';
import { activePaper } from './paper.js';
import { loadRatings, saveRating, markPending, deleteRating, ratingOf, rKey } from './ratings.js';
import { info, nextVolume } from './app-model.js';
import { fmtDay } from './app-paper.js';
import { app, S } from './app-state.js';
import { notifyUpdate, renderView } from './app.js';

// ---------------- Đánh giá (điểm nguyên 1–10 + nhận xét) ----------------
// Bộ nhiều tập: chấm cho cả bộ. Sách lẻ: chấm cho cuốn đó.
function pdfTarget(b) {
  const x = info(b);
  return x.series
    ? { key: rKey.pdfSeries(b.genre, x.series), title: x.series, scope: 'series', source: 'pdf' }
    : { key: rKey.pdfBook(b.id), title: x.title, scope: 'book', source: 'pdf' };
}
function paperTarget(b) {
  return b.series
    ? { key: rKey.paperSeries(b.series), title: b.series, scope: 'series', source: 'paper' }
    : { key: rKey.paperBook(b.id), title: b.title, scope: 'book', source: 'paper' };
}
const paperHasNextVol = (b) => activePaper(S.paper).some((o) => o.series === b.series && (o.volume || 0) > (b.volume || 0));

// Nhãn trên đầu thẻ bộ truyện (không bấm được vì nằm trong nút mở/thu bộ).
function ratePill(key) {
  const r = ratingOf(S.ratings, key);
  if (!r) return '';
  return r.score
    ? `<span class="pill rate tnum" aria-label="Điểm ${r.score} trên 10">${r.score}/10</span>`
    : '<span class="pill rate pending">Chưa đánh giá</span>';
}
// Nút trên thẻ sách lẻ: điểm (bấm để sửa) / "Chưa đánh giá" / "Đánh giá" khi đã đọc xong.
function rateBadge(src, id, key, finished) {
  const r = ratingOf(S.ratings, key);
  const attrs = `data-action="rate" data-src="${src}" data-id="${esc(id)}"`;
  if (r?.score) return `<button type="button" class="pill rate tnum" ${attrs} aria-label="Điểm ${r.score} trên 10 – bấm để sửa">${r.score}/10</button>`;
  if (r?.pending) return `<button type="button" class="pill rate pending" ${attrs}>Chưa đánh giá</button>`;
  return finished ? `<button type="button" class="btn ghost sm" ${attrs}>Đánh giá</button>` : '';
}
// Dòng đánh giá cả bộ, hiện khi mở rộng thẻ bộ truyện.
function seriesRateRow(src, anyId, key) {
  const r = ratingOf(S.ratings, key);
  const label = r?.score ? 'Sửa đánh giá bộ' : 'Đánh giá bộ';
  const note = r?.score ? `Cả bộ: <strong class="tnum">${r.score}/10</strong>${r.comment ? ` · ${esc(r.comment.slice(0, 80))}${r.comment.length > 80 ? '…' : ''}` : ''}` : 'Chấm điểm cho cả bộ';
  return `<div class="row-end rate-row"><span class="muted sm">${note}</span><button type="button" class="btn ghost sm" data-action="rate" data-src="${src}" data-id="${esc(anyId)}">${label}</button></div>`;
}
// Thẻ điểm trong trang chi tiết sách giấy.
function rateCard(b) {
  const t = paperTarget(b);
  const r = ratingOf(S.ratings, t.key);
  if (!r?.score) return '';
  return `<section class="card rate-card" aria-label="Đánh giá">
    <div class="rate-head"><span class="big tnum">${r.score}<span class="muted sm">/10</span></span>
      <span class="muted sm">${t.scope === 'series' ? `Đánh giá cả bộ ${esc(t.title)}` : 'Đánh giá của anh'} · ${fmtDay(r.ratedAt || r.updatedAt)}</span>
      <button type="button" class="btn ghost sm" data-action="rate" data-src="paper" data-id="${esc(b.id)}">Sửa</button></div>
    ${r.comment ? `<p class="rate-comment">${esc(r.comment)}</p>` : ''}
  </section>`;
}

// Đọc xong: sách lẻ → hỏi chấm điểm; tập truyện mà thư viện chưa có tập sau → hỏi "tập cuối?"; còn tập sau → không hỏi.
function finishPrompt(target, isVolume, hasNext) {
  if (isVolume && hasNext) return null;
  return { target, askLast: isVolume };
}
// PDF: đánh dấu chờ ngay (phòng khi tắt app giữa chừng), hỏi khi lật quá trang cuối hoặc khi về thư viện.
function queuePdfFinished(b) {
  const p = finishPrompt(pdfTarget(b), Boolean(info(b).series), Boolean(nextVolume(b)));
  if (!p) return;
  S.pendingRate = p;
  if (!p.askLast) markPending(p.target).then((m) => { S.ratings[m.key] = m; }).catch(() => {});
}
function showPendingRate() {
  const p = S.pendingRate;
  S.pendingRate = null;
  if (p) openRatingDialog(p.target, { fromFinish: true, askLast: p.askLast });
}
function promptPaperFinished(b) {
  const p = b && finishPrompt(paperTarget(b), Boolean(b.series), paperHasNextVol(b));
  if (p) setTimeout(() => openRatingDialog(p.target, { fromFinish: true, askLast: p.askLast }), 150);
}

function openRatingDialog(target, { fromFinish = false, askLast = false } = {}) {
  const had = ratingOf(S.ratings, target.key);
  let score = had?.score || 0;
  let stage = askLast ? 'ask' : 'rate';
  let settled = false; // đã Lưu / Xoá / trả lời "còn tập sau"
  document.querySelector('dialog.sheet')?.remove();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet';
  dlg.setAttribute('aria-label', 'Đánh giá');
  const askHtml = () => `
    <div class="sheet-body">
      <h2 class="sheet-title">Đã đọc xong tập này</h2>
      <p>Đây có phải tập cuối của bộ <strong>${esc(target.title)}</strong>?</p>
      <div class="sheet-actions">
        <button type="button" class="btn ghost" data-x="not-last">Chưa, còn tập sau</button>
        <button type="button" class="btn primary" data-x="is-last">Đúng, đánh giá bộ</button>
      </div>
    </div>`;
  const nums = Array.from({ length: 10 }, (_, i) => i + 1);
  const rateHtml = () => `
    <form class="sheet-body" novalidate>
      <h2 class="sheet-title">${fromFinish ? 'Đọc xong rồi – anh chấm mấy điểm?' : had?.score ? 'Sửa đánh giá' : 'Đánh giá'}</h2>
      <p class="muted sm">${esc(target.title)}${target.scope === 'series' ? ' · cả bộ' : ''}${had?.score && fromFinish ? ` · lần trước ${had.score}/10` : ''}</p>
      <fieldset class="score-pick">
        <legend>Điểm từ 1 đến 10 *</legend>
        <div class="score-grid">${nums.map((n) => `<button type="button" class="score tnum" data-score="${n}" aria-pressed="${n === score}">${n}</button>`).join('')}</div>
      </fieldset>
      <label for="rt-comment">Nhận xét</label>
      <textarea id="rt-comment" placeholder="Không bắt buộc">${esc(had?.comment || '')}</textarea>
      <p class="form-err" role="alert"></p>
      <div class="sheet-actions">
        ${had?.score && !fromFinish ? '<button type="button" class="btn ghost danger rate-del" data-x="del">Xoá đánh giá</button>' : ''}
        <button type="button" class="btn ghost" data-x="later">${fromFinish ? 'Để sau' : 'Huỷ'}</button>
        <button type="submit" class="btn primary">Lưu</button>
      </div>
    </form>`;
  const draw = () => {
    dlg.innerHTML = stage === 'ask' ? askHtml() : rateHtml();
    const form = dlg.querySelector('form');
    if (form) form.addEventListener('submit', onSubmit);
  };
  const after = async () => {
    S.ratings = await loadRatings();
    if (!S.reader) renderView();
  };
  async function onSubmit(e) {
    e.preventDefault();
    if (!score) { dlg.querySelector('.form-err').textContent = 'Chọn điểm từ 1 đến 10.'; return; }
    await saveRating(target, score, dlg.querySelector('#rt-comment').value);
    settled = true;
    dlg.close();
    toast(`Đã lưu đánh giá ${score}/10`);
  }
  dlg.addEventListener('click', async (e) => {
    const sc = e.target.closest('[data-score]');
    if (sc) {
      score = Number(sc.dataset.score);
      dlg.querySelectorAll('[data-score]').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.score) === score)));
      dlg.querySelector('.form-err').textContent = '';
      return;
    }
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'not-last') { settled = true; dlg.close(); }
    else if (x === 'is-last') { stage = 'rate'; draw(); dlg.querySelector('[data-score]')?.focus(); }
    else if (x === 'later') dlg.close();
    else if (x === 'del') { await deleteRating(target.key); settled = true; dlg.close(); toast('Đã xoá đánh giá'); }
  });
  // Đóng mà chưa lưu (Để sau, vuốt/bấm ra ngoài) sau khi đọc xong → gắn nhãn "Chưa đánh giá".
  dlg.addEventListener('close', async () => {
    dlg.remove();
    if (fromFinish && !settled && stage === 'rate') await markPending(target);
    await after();
    if (S.pendingReload && !S.reader) setTimeout(notifyUpdate, 300);
  });
  draw();
  document.body.appendChild(dlg);
  dlg.showModal();
}

export { pdfTarget, paperTarget, paperHasNextVol, ratePill, rateBadge, seriesRateRow, rateCard, finishPrompt, queuePdfFinished, showPendingRate, promptPaperFinished, openRatingDialog };
