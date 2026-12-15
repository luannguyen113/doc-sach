// Nếp đọc (v1.32.0): khung giờ, độ dài phiên, ngày trong tuần, kênh đọc, nhịp hoàn thành và chân dung một dòng.
// Thuần (không đụng DOM) để kiểm thử. Chân dung sinh theo ngưỡng cố định ở đây, không dùng Gemini, để không có suy diễn.
import { CONFIG } from './config.js';
import { esc } from './ui.js';

export const MIN_SESSIONS = 10; // D7: dưới số phiên này thì chưa vẽ
export const HUNG_DAYS = 30; // giống kệ "Bỏ quên"
const DAY = 864e5;

// D1: 6 khung giờ, tính theo giờ BẮT ĐẦU phiên. Sách giấy không có giờ bắt đầu thật nên không tính vào đây.
export const SLOTS = [
  ['dawn', 'Sáng sớm', '4–7h', (h) => h >= 4 && h < 7],
  ['morning', 'Sáng', '7–11h', (h) => h >= 7 && h < 11],
  ['noon', 'Trưa', '11–14h', (h) => h >= 11 && h < 14],
  ['afternoon', 'Chiều', '14–18h', (h) => h >= 14 && h < 18],
  ['evening', 'Tối', '18–22h', (h) => h >= 18 && h < 22],
  ['night', 'Khuya', '22–4h', (h) => h >= 22 || h < 4],
];
// D2: độ dài phiên (phút)
export const LENS = [['<10′', 0, 10], ['10–30′', 10, 30], ['30–60′', 30, 60], ['≥60′', 60, Infinity]];
const WD = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

const median = (arr) => {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

// Chân dung theo ngưỡng (D6). Trả về mảng nhãn.
export function portrait(d) {
  const tags = [];
  const topSlot = [...d.slots].sort((a, b) => b.min - a.min)[0];
  const slotTotal = d.slots.reduce((a, s) => a + s.min, 0);
  if (slotTotal > 0) tags.push(topSlot.min / slotTotal >= 0.4 ? `Đọc ${topSlot.label.toLowerCase()}` : 'Đọc rải rác các khung giờ');
  tags.push(d.medianMin >= 30 ? 'phiên dài' : d.medianMin <= 10 ? 'phiên ngắn' : 'phiên vừa');
  if (d.topGenre) tags.push(d.topGenre.share >= 0.5 ? `nghiêng ${d.topGenre.name.toLowerCase()}` : 'đa thể loại');
  if (d.channel.listen >= 0.4) tags.push('nghe nhiều');
  if (d.channel.paper >= 0.4) tags.push('chuộng sách giấy');
  if ((d.channel.article || 0) >= 0.4) tags.push('đọc nhiều Substack');
  return tags;
}

/**
 * sessions: phiên đọc (cả sách giấy kind 'paper'); progress: map id -> tiến độ; paper: map sách giấy.
 * range: { start, end } của kỳ đang chọn (từ periodRange).
 */
export function computeDna({ sessions, progress = {}, paper = {}, range, now = Date.now() }) {
  const all = sessions.filter((s) => !s.deleted && (s.activeSec || 0) >= CONFIG.minSessionSec);
  const list = all.filter((s) => s.start >= range.start && s.start <= range.end);
  const n = list.length;
  const out = { n, need: Math.max(0, MIN_SESSIONS - n), enough: n >= MIN_SESSIONS };
  if (!out.enough) return out;

  const minOf = (s) => s.activeSec / 60;
  // D1
  out.slots = SLOTS.map(([id, label, hours]) => ({ id, label, hours, min: 0 }));
  for (const s of list) {
    if (s.kind === 'paper') continue;
    const h = new Date(s.start).getHours();
    const i = SLOTS.findIndex((x) => x[3](h));
    out.slots[i].min += minOf(s);
  }
  // D2
  const lens = list.map(minOf);
  out.lens = LENS.map(([label, a, b]) => ({ label, count: lens.filter((m) => m >= a && m < b).length }));
  out.medianMin = Math.round(median(lens));
  // D3
  out.weekdays = WD.map((label) => ({ label, min: 0 }));
  for (const s of list) out.weekdays[(new Date(s.start).getDay() + 6) % 7].min += minOf(s);
  // D4: nghe nằm trong phiên màn hình (listenSec); sách giấy là phiên kind 'paper'; còn lại là đọc bằng mắt trên màn hình.
  // v1.34.0: thêm kênh Substack (phiên ảo kind 'article').
  let paperMin = 0; let listenMin = 0; let articleMin = 0; let total = 0;
  for (const s of list) {
    const m = minOf(s);
    total += m;
    if (s.kind === 'paper') paperMin += m;
    else if (s.kind === 'article') articleMin += m;
    else listenMin += Math.min(s.listenSec || 0, s.activeSec) / 60;
  }
  out.channel = { paper: paperMin / total, listen: listenMin / total, article: articleMin / total, screen: (total - paperMin - listenMin - articleMin) / total, total };
  // Thể loại nổi bật (cho chân dung)
  const g = new Map();
  for (const s of list) g.set(s.genre || 'Khác', (g.get(s.genre || 'Khác') || 0) + minOf(s));
  const top = [...g.entries()].sort((a, b) => b[1] - a[1])[0];
  out.topGenre = top && g.size > 1 ? { name: top[0], share: top[1] / total } : top ? { name: top[0], share: 1 } : null;

  // D5: nhịp hoàn thành = số ngày từ phiên đầu tiên của cuốn/tập tới ngày xong (cuốn xong trong kỳ).
  const first = new Map();
  const lastTs = new Map();
  for (const s of all) {
    if (s.kind === 'article') continue; // bài viết không có "đọc xong", không vào nhịp hoàn thành/tỷ lệ treo
    if (!first.has(s.bookId) || s.start < first.get(s.bookId)) first.set(s.bookId, s.start);
    lastTs.set(s.bookId, Math.max(lastTs.get(s.bookId) || 0, s.end || s.start));
  }
  const paces = [];
  const doneAt = (id) => {
    const p = progress[id];
    if (p?.finished) return p.finishedAt || p.updatedAt;
    const pb = paper[id];
    if (pb && !pb.deleted && pb.status === 'done') return pb.finishedAt || 0;
    return 0;
  };
  for (const [id, f] of first) {
    const t = doneAt(id);
    if (t && t >= range.start && t <= range.end) paces.push(Math.max(1, Math.round((t - f) / DAY) + 1));
  }
  out.pace = { n: paces.length, days: paces.length ? Math.round(median(paces)) : 0 };
  // Tỷ lệ treo: trong các cuốn/tập BẮT ĐẦU trong kỳ, bao nhiêu đang treo (sách giấy Bỏ dở, hoặc chưa xong và hơn 30 ngày chưa mở).
  let started = 0; let hung = 0; let finished = 0;
  for (const [id, f] of first) {
    if (f < range.start || f > range.end) continue;
    started += 1;
    if (doneAt(id)) { finished += 1; continue; }
    const pb = paper[id];
    if ((pb && pb.status === 'dropped') || (lastTs.get(id) || 0) < now - HUNG_DAYS * DAY) hung += 1;
  }
  out.started = { n: started, hung, finished };
  out.tags = portrait(out);
  return out;
}

// ---------- Hiển thị ----------
const pctS = (x) => `${Math.round(x * 100)}%`;
const fmtMin = (m) => (m >= 60 ? `${(m / 60).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giờ` : `${Math.round(m)} phút`);

function hbars(rows, unit) {
  const max = Math.max(1, ...rows.map((r) => r.v));
  return `<div class="dna-bars">${rows.map((r) => `<div class="dna-row"><span class="dna-lbl">${esc(r.label)}${r.sub ? ` <small class="muted">${esc(r.sub)}</small>` : ''}</span>
    <span class="dna-track"><i style="width:${Math.round((r.v / max) * 100)}%"${r.top ? ' class="top"' : ''}></i></span><span class="tnum xs dna-val">${unit(r.v)}</span></div>`).join('')}</div>`;
}

export function dnaHtml(d, periodLabel) {
  if (!d.enough) {
    return `<section class="card dna" aria-label="Nếp đọc"><h2 class="h3">Nếp đọc · ${esc(periodLabel)}</h2>
      <p class="muted sm">Cần thêm <strong class="tnum">${d.need}</strong> phiên đọc trong kỳ này để vẽ Nếp đọc (đang có ${d.n}/${MIN_SESSIONS}). Chọn Tháng hoặc Năm để xem sớm hơn.</p></section>`;
  }
  const slotTop = Math.max(...d.slots.map((s) => s.min));
  const slotTotal = d.slots.reduce((a, s) => a + s.min, 0);
  const topSlot = d.slots.find((s) => s.min === slotTop);
  const slotRead = slotTotal ? `${topSlot.label} (${topSlot.hours}) chiếm ${pctS(slotTop / slotTotal)} phút đọc màn hình -> ${slotTop / slotTotal >= 0.4 ? `khung giờ đọc chính là ${topSlot.label.toLowerCase()}` : 'giờ đọc rải đều, chưa có khung cố định'}.` : 'Kỳ này chỉ có sách giấy nên chưa có khung giờ.';
  const lenTop = [...d.lens].sort((a, b) => b.count - a.count)[0];
  const wdTop = [...d.weekdays].sort((a, b) => b.min - a.min)[0];
  const wdLow = [...d.weekdays].sort((a, b) => a.min - b.min)[0];
  const ch = d.channel;
  const chRead = ch.article >= 0.4 ? 'Substack chiếm phần lớn thời gian đọc' : ch.listen + ch.paper + ch.article < 0.2 ? 'đọc bằng mắt trên màn hình vẫn là chính' : ch.listen >= ch.paper ? 'nghe đã thành một kênh đọc đáng kể' : 'sách giấy chiếm phần đáng kể';
  const st = d.started;
  const paceRead = d.pace.n ? `Trung vị ${d.pace.days} ngày từ lần mở đầu tới khi xong (${d.pace.n} tập/cuốn xong trong kỳ).` : 'Chưa có tập/cuốn nào xong trong kỳ.';
  const hungRead = st.n >= 3 ? `Bắt đầu ${st.n} tập/cuốn trong kỳ: ${st.finished} đã xong, ${st.hung} đang treo (${pctS(st.hung / st.n)}) -> ${st.hung / st.n >= 0.3 ? 'nhiều cuốn bị bỏ giữa chừng, xem kệ ✦ Bỏ quên' : 'ít bỏ dở'}.` : '';
  return `<section class="card dna" aria-label="Nếp đọc">
    <div class="sec-head"><h2 class="h3">Nếp đọc · ${esc(periodLabel)}</h2><span class="muted xs tnum">${d.n} phiên</span></div>
    <p class="dna-tags">${d.tags.map((t) => `<span class="pill">${esc(t)}</span>`).join('')}</p>
    <div class="dna-grid">
      <div><h3 class="dna-h">Khung giờ</h3>${hbars(d.slots.map((s) => ({ label: s.label, sub: s.hours, v: s.min, top: s.min === slotTop && slotTop > 0 })), fmtMin)}<p class="read">${slotRead}</p></div>
      <div><h3 class="dna-h">Độ dài phiên</h3>${hbars(d.lens.map((l) => ({ label: l.label, v: l.count, top: l === lenTop })), (v) => `${v} phiên`)}<p class="read">Trung vị ${d.medianMin} phút/phiên, nhiều nhất nhóm ${lenTop.label} -> ${d.medianMin >= 30 ? 'quen đọc sâu một mạch' : d.medianMin <= 10 ? 'đọc tranh thủ, nhiều phiên ngắn' : 'phiên vừa phải'}.</p></div>
      <div><h3 class="dna-h">Ngày trong tuần</h3>${hbars(d.weekdays.map((w) => ({ label: w.label, v: w.min, top: w === wdTop })), fmtMin)}<p class="read">${wdTop.label} đọc nhiều nhất (${fmtMin(wdTop.min)}), ${wdLow.label} ít nhất (${fmtMin(wdLow.min)}).</p></div>
      <div><h3 class="dna-h">Kênh đọc</h3>
        <div class="dna-stack" role="img" aria-label="Màn hình ${pctS(ch.screen)}, nghe ${pctS(ch.listen)}, sách giấy ${pctS(ch.paper)}, Substack ${pctS(ch.article)}"><i class="c1" style="width:${ch.screen * 100}%"></i><i class="c2" style="width:${ch.listen * 100}%"></i><i class="c3" style="width:${ch.paper * 100}%"></i><i class="c4" style="width:${ch.article * 100}%"></i></div>
        <p class="dna-legend xs"><span><i class="c1"></i>Màn hình ${pctS(ch.screen)}</span><span><i class="c2"></i>Nghe ${pctS(ch.listen)}</span><span><i class="c3"></i>Sách giấy ${pctS(ch.paper)}</span><span><i class="c4"></i>Substack ${pctS(ch.article)}</span></p>
        <p class="read">Tổng ${fmtMin(ch.total)} -> ${chRead}.</p>
        <h3 class="dna-h">Nhịp hoàn thành</h3><p class="read">${paceRead}</p>${hungRead ? `<p class="read">${hungRead}</p>` : ''}
      </div>
    </div>
    <p class="muted xs">Khung giờ tính theo giờ bắt đầu phiên và không gồm sách giấy (chỉ có giờ ghi lần đọc). Substack tính theo giờ lưu bài/đoạn hay: bài 3′, đoạn 1′. Chân dung do app gán theo ngưỡng cố định, không dùng AI.</p>
  </section>`;
}
