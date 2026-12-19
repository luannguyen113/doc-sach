// Nghe sách: đọc to bằng giọng có sẵn trên máy (Web Speech API), hết trang tự lật và đọc tiếp.
// Chỉ dùng cho sách chữ có lớp chữ (PDF chữ, EPUB/MOBI); không dùng cho truyện tranh và PDF scan.
//
// Chia việc:
// - Trình đọc (reader.js / ebook.js) cung cấp "đoạn đọc": danh sách câu của phần đang hiện, cách tô sáng câu,
//   cách lật sang phần sau, khoá chương (cho hẹn giờ "hết chương").
// - Module này lo: đọc từng câu, tốc độ, tạm dừng, lùi/tiến câu, hẹn giờ tắt, thanh điều khiển.
//
// Giao diện trình đọc cần có:
//   root                         phần tử .rd để gắn thanh điều khiển
//   ttsPrepare()                 (tuỳ chọn) chuẩn bị trước khi nghe, vd nạp mục lục PDF
//   ttsChunk(mode)               mode 'view' = từ đầu phần đang hiện, 'start' = phần vừa lật tới
//                                -> { sentences: [{ text, ... }], carry: bool, lang?, noText? }
//   ttsAdvance()                 lật sang phần sau -> true / false (hết sách)
//   ttsShow(sentence)            tô sáng câu và đưa vào vùng nhìn thấy
//   ttsClear()                   bỏ tô sáng
//   ttsChapterKey()              khoá chương hiện tại (null = không biết chương)
//   ttsHit(target, chunk)        vị trí câu tại chỗ chạm (-1 nếu không trúng câu nào)
//   ttsFind(hint, chunk)         vị trí câu chứa điểm { node, offset } (đầu đoạn chữ đã chọn), -1 nếu không thấy
//   ttsPeek()                    (tuỳ chọn) đoạn đọc kế tiếp chỉ có chữ, không lật trang — để chuẩn bị trước âm thanh
//
// Hai bộ đọc (engine):
//   'device' giọng có sẵn của máy (speechSynthesis): miễn phí, không cần mạng, nhưng phải bật màn hình.
//   'cloud'  giọng Google (cloudtts.js): đọc từng nhóm câu thành MP3 phát bằng <audio>, tắt màn hình vẫn nghe,
//            có nút trên màn hình khoá (Media Session). Mất mạng / key lỗi / hết mức miễn phí -> tự về 'device'.
import { icon, toast } from './ui.js';
import { synth as cloudSynth, clipEnd, CloudError } from './cloudtts.js';

export const RATE_MIN = 0.5;
export const RATE_MAX = 2;
export const RATE_STEP = 0.1;
const REPLAY_MS = 2000; // ⏮ sau chừng này thời gian thì đọc lại câu hiện tại thay vì lùi câu
const MAX_LEN = 220; // câu dài hơn thì cắt ở dấu phẩy: máy đọc câu quá dài hay bị ngắt giữa chừng
const END_PUNCT = /[.!?…:;]["”’»)\]]*$/;

export const ttsSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
export const fmtRate = (r) => `${r.toFixed(1).replace('.', ',')}×`;
const clampRate = (r) => Math.round(Math.min(RATE_MAX, Math.max(RATE_MIN, Number(r) || 1)) * 10) / 10;
// v1.35.1: giọng Google gặp lỗi mạng tạm thời khi đang tắt màn hình thì thử lại (sau 2, 5, 10 giây) thay vì đổi sang giọng của máy
// (giọng của máy không đọc được khi tắt màn hình nên trước đây sẽ im luôn).
const CLOUD_RETRY_MS = [2000, 5000, 10000];

// Một giây im lặng (WAV) phát lặp trong lúc chờ tạo/tải đoạn âm thanh kế tiếp, để Android vẫn coi app đang phát
// (giữ thông báo phát nhạc, máy không dừng app chạy nền giữa hai đoạn).
let silentUrl = null;
function silentWav() {
  if (silentUrl) return silentUrl;
  const sr = 8000;
  const n = sr;
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, t) => { for (let i = 0; i < t.length; i += 1) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  silentUrl = URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' }));
  return silentUrl;
}
const hhmm = (t) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

// ---------- Ngôn ngữ & giọng đọc ----------
const VI_CHARS = /[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/giu;

// Đoán ngôn ngữ theo chữ: có dấu tiếng Việt -> 'vi', toàn chữ Latin không dấu -> 'en'.
export function detectLang(text, fallback = 'vi') {
  const s = String(text || '').slice(0, 5000);
  const letters = (s.match(/\p{L}/gu) || []).length;
  if (letters < 30) return fallback;
  const vi = (s.match(VI_CHARS) || []).length;
  if (vi / letters > 0.02) return 'vi';
  const latin = (s.match(/[a-z]/gi) || []).length;
  return latin / letters > 0.85 ? 'en' : fallback;
}

export const langLabel = (l) => ({ vi: 'tiếng Việt', en: 'tiếng Anh' }[l] || l);
const langTag = (l) => ({ vi: 'vi-VN', en: 'en-US' }[l] || l);
const normLang = (l) => String(l || '').toLowerCase().replace('_', '-').split('-')[0];

let voices = [];
function refreshVoices() {
  try { voices = window.speechSynthesis.getVoices() || []; } catch { voices = []; }
  return voices;
}
// Danh sách giọng của máy (Chrome nạp không đồng bộ nên chờ tối đa 2 giây).
export async function getVoices() {
  if (!ttsSupported()) return [];
  if (refreshVoices().length) return voices;
  await new Promise((res) => {
    const t = setTimeout(res, 2000);
    window.speechSynthesis.addEventListener('voiceschanged', () => { clearTimeout(t); res(); }, { once: true });
  });
  return refreshVoices();
}
export const voicesFor = (lang, list = voices) => list.filter((v) => normLang(v.lang) === lang);

// Giọng đã chọn lưu riêng từng máy (mỗi máy có bộ giọng khác nhau).
const VKEY = (lang) => `ttsVoice:${lang}`;
export function savedVoice(lang) { try { return localStorage.getItem(VKEY(lang)) || ''; } catch { return ''; } }
export function saveVoice(lang, uri) {
  try { if (uri) localStorage.setItem(VKEY(lang), uri); else localStorage.removeItem(VKEY(lang)); } catch { /* bỏ qua */ }
}
export function pickVoice(lang, list = voices) {
  const cand = voicesFor(lang, list);
  if (!cand.length) return null;
  const uri = savedVoice(lang);
  return cand.find((v) => v.voiceURI === uri) || cand.find((v) => v.default) || cand.find((v) => v.localService) || cand[0];
}

// Nghe thử một câu (màn Cài đặt).
export function speakSample(lang, rate = 1) {
  if (!ttsSupported()) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(lang === 'en'
    ? 'This is how your books will sound.'
    : 'Đây là giọng đọc sách của anh. Tốc độ chỉnh được ngay khi đang nghe.');
  u.lang = langTag(lang);
  const v = pickVoice(lang);
  if (v) u.voice = v;
  u.rate = clampRate(rate);
  synth.speak(u);
}

// ---------- Tách câu ----------
const segCache = new Map();
function segmenter(lang) {
  if (!segCache.has(lang)) {
    let s = null;
    try { s = new Intl.Segmenter(lang, { granularity: 'sentence' }); } catch { /* trình duyệt cũ */ }
    segCache.set(lang, s);
  }
  return segCache.get(lang);
}

// Trả về các đoạn [start, end) trong text, mỗi đoạn là một câu (đã bỏ khoảng trắng hai đầu).
// '\n' là ranh giới đoạn văn do trình đọc chèn vào; câu quá dài được cắt tiếp ở dấu phẩy hoặc khoảng trắng.
export function splitSentences(text, lang = 'vi') {
  const out = [];
  const add = (a, b) => {
    while (a < b && /\s/.test(text[a])) a += 1;
    while (b > a && /\s/.test(text[b - 1])) b -= 1;
    if (b <= a || !/[\p{L}\p{N}]/u.test(text.slice(a, b))) return;
    while (b - a > MAX_LEN) {
      const win = text.slice(a, a + MAX_LEN);
      let cut = Math.max(win.lastIndexOf(', '), win.lastIndexOf('; '), win.lastIndexOf(': '), win.lastIndexOf(' – '), win.lastIndexOf(' - '));
      if (cut < MAX_LEN * 0.4) cut = win.lastIndexOf(' ');
      cut = cut < 20 ? MAX_LEN : cut + 1;
      let e = a + cut;
      while (e > a && /\s/.test(text[e - 1])) e -= 1;
      out.push([a, e]);
      a += cut;
      while (a < b && /\s/.test(text[a])) a += 1;
    }
    if (b > a && /[\p{L}\p{N}]/u.test(text.slice(a, b))) out.push([a, b]);
  };
  const seg = segmenter(lang);
  const re = /[^\n]+/g;
  let m;
  while ((m = re.exec(text))) {
    const off = m.index;
    const para = m[0];
    if (seg) {
      for (const s of seg.segment(para)) add(off + s.index, off + s.index + s.segment.length);
    } else {
      const r2 = /[^.!?…]+(?:[.!?…]+["”’»)\]]*)?/g;
      let x;
      while ((x = r2.exec(para))) add(off + x.index, off + x.index + x[0].length);
    }
  }
  return out;
}

// ---------- Đoạn đọc từ trang HTML (EPUB/MOBI) ----------
const BLOCK_SEL = 'p,div,li,h1,h2,h3,h4,h5,h6,blockquote,dd,dt,td,th,pre,section,article,figcaption,caption,tr,body';
const SKIP_SEL = 'script,style,noscript,rt,rp,template';

// Gom chữ trong tài liệu (một chương) từ điểm `from` (Range, có thể null = từ đầu) tới hết, tách câu,
// mỗi câu kèm Range để tô sáng và chạm-để-đọc.
export function buildDomChunk(doc, from, lang) {
  const body = doc?.body;
  if (!body) return { sentences: [] };
  let start = null;
  if (from && from.startContainer?.ownerDocument === doc) {
    start = doc.createRange();
    try { start.setStart(from.startContainer, from.startOffset); start.collapse(true); } catch { start = null; }
  }
  const hidden = new Map();
  const isHidden = (el) => {
    if (!hidden.has(el)) hidden.set(el, el.getClientRects().length === 0);
    return hidden.get(el);
  };
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const segs = []; // { node, nodeOff, at, len }
  let text = '';
  let lastBlock = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const p = n.parentElement;
    if (!p || p.closest(SKIP_SEL)) continue;
    const v = n.nodeValue;
    if (!v) continue;
    let nodeOff = 0;
    if (start) {
      try {
        if (start.comparePoint(n, v.length) <= 0) continue; // cả nút nằm trước điểm bắt đầu
        if (n === start.startContainer) nodeOff = start.startOffset;
      } catch { /* bỏ qua */ }
    }
    if (!v.trim()) { if (text && !/\s$/.test(text)) { segs.push({ node: n, nodeOff, at: text.length, len: 0 }); text += ' '; } continue; }
    if (isHidden(p)) continue;
    const block = p.closest(BLOCK_SEL);
    if (lastBlock && block !== lastBlock && text && !text.endsWith('\n')) text += '\n';
    lastBlock = block;
    const piece = v.slice(nodeOff).replace(/[\n\r\t]/g, ' ');
    segs.push({ node: n, nodeOff, at: text.length, len: piece.length });
    text += piece;
  }
  const lng = lang || detectLang(text);
  const locate = (pos, isEnd) => {
    // isEnd: vị trí ngay sau ký tự cuối (pos - 1 nằm trong đoạn)
    const q = isEnd ? pos - 1 : pos;
    let lo = 0;
    let hi = segs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const s = segs[mid];
      if (q < s.at) hi = mid - 1;
      else if (q >= s.at + Math.max(1, s.len)) lo = mid + 1;
      else return [s.node, s.nodeOff + (q - s.at) + (isEnd ? 1 : 0)];
    }
    return null;
  };
  const sentences = [];
  for (const [a, b] of splitSentences(text, lng)) {
    const p0 = locate(a, false);
    const p1 = locate(b, true);
    let range = null;
    if (p0 && p1) {
      try { range = doc.createRange(); range.setStart(p0[0], p0[1]); range.setEnd(p1[0], p1[1]); } catch { range = null; }
    }
    sentences.push({ text: text.slice(a, b).replace(/\s+/g, ' '), range });
  }
  return { sentences, lang: lng, carry: false };
}

// ---------- Bộ điều khiển nghe ----------
export class Listener {
  /**
   * reader: xem đầu file.
   * o: { rate, onRate(v), onListen(on, engine), onActivity(), onEnd(), title,
   *      cloudConfig() -> { key, voices: { vi, en }, blocked, blockMsg } | null, onCloudUsage(chars) -> { blocked } }
   */
  constructor(reader, o = {}) {
    this.r = reader;
    this.o = o;
    this.rate = clampRate(o.rate || 1);
    this.active = false;
    this.playing = false;
    this.chunk = null;
    this.idx = 0;
    this.tok = 0;
    this.carry = '';
    this.timer = null;
    this.errors = 0;
    this.emptyRun = 0;
    this.warned = new Set();
    this.engine = 'device';
    this.cfg = null;
    this.clips = new Map(); // bộ nhớ đệm âm thanh giọng Google: khoá -> Promise<{ url, marks }>
    this.clip = null; // đoạn âm thanh đang phát: { url, marks, start, end, tok, cur }
    this.fast = true; // đoạn đầu sau một thao tác của người dùng thì ngắn cho nhanh có tiếng
    this.retries = 0; // số lần thử lại giọng Google liên tiếp (lỗi mạng tạm thời)
    this.stopNote = null; // lý do dừng khi đang tắt màn hình: { reason, at } — báo lại khi mở màn hình
    this.build();
  }

  get synth() { return window.speechSynthesis; }

  // ---------- Thanh điều khiển ----------
  build() {
    const el = document.createElement('div');
    el.className = 'rd-tts';
    el.hidden = true;
    el.setAttribute('role', 'toolbar');
    el.setAttribute('aria-label', 'Nghe sách');
    el.innerHTML = `
      <div class="rd-tts-rate" hidden>
        <button type="button" data-tts="slower" aria-label="Đọc chậm hơn">−</button>
        <input type="range" min="${RATE_MIN}" max="${RATE_MAX}" step="${RATE_STEP}" aria-label="Tốc độ đọc">
        <button type="button" data-tts="faster" aria-label="Đọc nhanh hơn">+</button>
      </div>
      <div class="rd-tts-row">
        <button type="button" data-tts="back" aria-label="Câu trước">${icon('skipback', 20)}</button>
        <button type="button" data-tts="play" class="primary" aria-label="Tạm dừng">${icon('pause', 22)}</button>
        <button type="button" data-tts="fwd" aria-label="Câu sau">${icon('skipfwd', 20)}</button>
        <button type="button" data-tts="rate" class="tnum" aria-label="Tốc độ đọc" aria-expanded="false"></button>
        <button type="button" data-tts="timer" aria-label="Hẹn giờ tắt">${icon('timer', 20)}<span class="tnum"></span></button>
        <button type="button" data-tts="close" aria-label="Tắt nghe sách">${icon('close', 20)}</button>
      </div>`;
    this.r.root.appendChild(el);
    this.el = el;
    this.ratePanel = el.querySelector('.rd-tts-rate');
    this.rateInput = el.querySelector('input[type="range"]');
    // Chạm vào thanh không làm thanh công cụ của trình đọc bật/tắt.
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('pointerup', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = e.target.closest('[data-tts]');
      if (!b) return;
      const a = b.dataset.tts;
      if (a === 'play') { if (this.playing) this.pause(); else this.play(); }
      else if (a === 'back') this.step(-1);
      else if (a === 'fwd') this.step(1);
      else if (a === 'rate') this.toggleRate();
      else if (a === 'slower') this.setRate(this.rate - RATE_STEP);
      else if (a === 'faster') this.setRate(this.rate + RATE_STEP);
      else if (a === 'timer') this.openTimer();
      else if (a === 'close') this.close();
    });
    this.rateInput.addEventListener('input', () => this.setRate(Number(this.rateInput.value), { live: true }));
    this.rateInput.addEventListener('change', () => this.setRate(Number(this.rateInput.value)));
    this.onVis = () => {
      if (document.visibilityState === 'visible' && this.reportStop()) return;
      if (this.engine === 'cloud') {
        // Giọng Google phát tiếp khi tắt màn hình; mở màn hình lên thì tô lại câu đang đọc.
        if (document.visibilityState === 'visible' && this.chunk?.sentences[this.idx]) this.r.ttsShow(this.chunk.sentences[this.idx]);
        return;
      }
      if (document.visibilityState === 'hidden' && this.playing) { this.pause(); this.pausedByHide = true; }
      else if (document.visibilityState === 'visible' && this.pausedByHide) {
        this.pausedByHide = false;
        toast('Đã tạm dừng khi màn hình tắt (giọng của máy cần bật màn hình). Bấm ▶ để nghe tiếp.');
      }
    };
    document.addEventListener('visibilitychange', this.onVis);
    this.renderBar();
  }

  renderBar() {
    if (!this.el) return;
    const play = this.el.querySelector('[data-tts="play"]');
    play.innerHTML = icon(this.playing ? 'pause' : 'play', 22);
    play.setAttribute('aria-label', this.playing ? 'Tạm dừng' : 'Nghe tiếp');
    const rb = this.el.querySelector('[data-tts="rate"]');
    rb.textContent = fmtRate(this.rate);
    rb.setAttribute('aria-expanded', String(!this.ratePanel.hidden));
    this.rateInput.value = String(this.rate);
    this.ratePanel.querySelector('[data-tts="slower"]').disabled = this.rate <= RATE_MIN;
    this.ratePanel.querySelector('[data-tts="faster"]').disabled = this.rate >= RATE_MAX;
    const tb = this.el.querySelector('[data-tts="timer"]');
    const t = this.timer;
    let lab = '';
    if (t?.mode === 'min') lab = `${Math.max(1, Math.ceil((t.until - Date.now()) / 60000))}′`;
    else if (t?.mode === 'chapter') lab = 'Chương';
    tb.querySelector('span').textContent = lab;
    tb.classList.toggle('on', Boolean(t));
    tb.setAttribute('aria-label', t ? `Hẹn giờ tắt: ${t.mode === 'min' ? `còn ${lab.replace('′', ' phút')}` : 'hết chương'}` : 'Hẹn giờ tắt');
  }

  toggleRate() {
    this.ratePanel.hidden = !this.ratePanel.hidden;
    this.renderBar();
  }

  // ---------- Mở / đóng ----------
  // hint: { node, offset } = đọc từ câu chứa điểm này (nút "Nghe" trên thanh chọn chữ); bỏ trống = từ đầu phần đang hiện.
  async open(hint) {
    if (this.active) { if (hint) this.startAt(hint); else if (!this.playing) this.play(); return; }
    this.cfg = (await this.o.cloudConfig?.()) || null;
    this.engine = this.pickEngine();
    if (this.engine === 'device' && !ttsSupported()) { toast('Trình duyệt này không hỗ trợ đọc to'); return; }
    this.active = true;
    this.fast = true;
    this.el.hidden = false;
    this.r.root.classList.add('tts-on');
    this.r.root.querySelector('.rd-tts-btn')?.setAttribute('aria-pressed', 'true');
    this.renderBar();
    this.watch = setInterval(() => this.tickWatch(), 1500);
    await Promise.all([getVoices(), this.r.ttsPrepare?.()]);
    if (!this.active) return;
    this.playing = true;
    this.o.onListen?.(true, this.engine);
    this.renderBar();
    await this.load('view');
    if (hint) this.seek(hint);
    if (this.active && this.playing) this.speakCurrent();
  }

  seek(hint) {
    if (!this.chunk || !hint) return;
    let i = -1;
    try { i = this.r.ttsFind?.(hint, this.chunk) ?? -1; } catch { i = -1; }
    if (i < 0) return;
    this.idx = i;
    const s = this.chunk.sentences[i];
    if (s?.tail) s.tail = false;
  }

  // Đang nghe mà chọn chữ rồi bấm "Nghe": đọc lại từ câu đã chọn.
  async startAt(hint) {
    this.stopSpeech();
    this.carry = '';
    this.setPlaying(true);
    const ok = await this.load('view');
    if (!ok) return;
    this.seek(hint);
    if (this.active && this.playing) this.speakCurrent();
  }

  close() {
    if (!this.active) return;
    this.active = false;
    this.stopSpeech();
    this.setPlaying(false);
    this.chunk = null;
    this.carry = '';
    this.timer = null;
    clearInterval(this.watch);
    this.r.ttsClear?.();
    this.el.hidden = true;
    this.ratePanel.hidden = true;
    this.r.root.classList.remove('tts-on');
    this.r.root.querySelector('.rd-tts-btn')?.setAttribute('aria-pressed', 'false');
    if (this.audio) { this.audio.removeAttribute('src'); this.audio.load(); }
    this.holdOff();
    this.clearMedia();
  }

  destroy() {
    this.close();
    for (const p of this.clips.values()) p.then((c) => URL.revokeObjectURL(c.url)).catch(() => {});
    this.clips.clear();
    document.removeEventListener('visibilitychange', this.onVis);
    this.el?.remove();
    this.el = null;
  }

  setPlaying(on) {
    if (!on) { clearTimeout(this.retryT); this.holdOff(); }
    if (this.playing === on) { this.renderBar(); this.updateMedia(); return; }
    this.playing = on;
    this.o.onListen?.(on, this.engine);
    this.renderBar();
    this.updateMedia();
  }

  stopSpeech() {
    this.tok += 1;
    this.waiting = null;
    this.fast = true;
    try { if (ttsSupported()) this.synth.cancel(); } catch { /* bỏ qua */ }
    if (this.audio && !this.audio.paused) { this.ownPause = true; this.audio.pause(); }
    this.clip = null;
  }

  // ---------- Nạp đoạn đọc ----------
  setChunk(ch) {
    const lang = ch.lang || detectLang(ch.sentences.map((s) => s.text).join(' '), this.lang || 'vi');
    this.lang = lang;
    ch.lang = lang;
    const n = ch.sentences.length;
    if (ch.carry && n && !END_PUNCT.test(ch.sentences[n - 1].text)) ch.sentences[n - 1].tail = true;
    if (this.carry && n) { ch.sentences[0].speak = `${this.carry} ${ch.sentences[0].text}`; this.carry = ''; }
    this.chunk = ch;
    this.idx = 0;
    if (n) this.emptyRun = 0;
    this.checkVoice(lang);
  }

  checkVoice(lang) {
    if (this.engine !== 'device' || this.warned.has(lang) || !voices.length || pickVoice(lang)) return;
    this.warned.add(lang);
    toast(`Máy chưa có giọng ${langLabel(lang)}. Tải giọng trong phần “Chuyển văn bản thành giọng nói” của Cài đặt Android; tạm thời máy đọc bằng giọng mặc định.`);
  }

  async load(mode) {
    const tok = ++this.tok;
    this.busy = true;
    let ch = null;
    try { ch = await this.r.ttsChunk(mode); } catch { ch = null; }
    this.busy = false;
    if (tok !== this.tok || !this.active) return false;
    if (ch?.noText && !ch.sentences?.length) { this.emptyRun += 1; toast('Trang này không có chữ để đọc'); }
    this.setChunk(ch && ch.sentences ? ch : { sentences: [], carry: false });
    return true;
  }

  async nextChunk() {
    if (this.busy) return;
    this.holdOn();
    const tok = ++this.tok;
    this.busy = true;
    this.busyTok = tok;
    // Bị ngắt giữa chừng (tạm dừng, tự lật trang): bỏ đoạn cũ, lần nghe sau đọc từ phần đang hiện.
    const stale = () => { if (tok === this.tok && this.active) return false; if (this.active) this.chunk = null; return true; };
    try {
      for (let guard = 0; guard < 80; guard += 1) {
        const more = await this.r.ttsAdvance();
        if (stale()) return;
        if (!more) {
          if (this.carry) {
            // Hết sách mà còn nửa câu ở trang cuối: đọc nốt rồi mới dừng.
            this.chunk = { sentences: [{ text: this.carry }], lang: this.lang || 'vi' };
            this.carry = '';
            this.idx = 0;
            break;
          }
          this.finishBook();
          return;
        }
        if (this.timer?.mode === 'chapter' && this.r.ttsChapterKey?.() !== this.timer.key) { this.carry = ''; this.stopByTimer(); return; }
        const ch = await this.r.ttsChunk('start');
        if (stale()) return;
        if (ch?.sentences?.length) { this.setChunk(ch); break; }
        if (ch?.noText) {
          this.emptyRun += 1;
          if (this.emptyRun >= 3) { this.pause(); toast('Mấy trang liền là ảnh scan, không có chữ. Đã dừng đọc.'); return; }
        }
      }
    } finally { if (this.busyTok === tok) this.busy = false; }
    if (tok === this.tok && this.active && this.playing) this.speakCurrent();
  }

  // ---------- Đọc ----------
  speakCurrent() {
    if (!this.active || !this.playing) return;
    const ch = this.chunk;
    const s = ch?.sentences?.[this.idx];
    if (!s) { this.nextChunk(); return; }
    if (s.tail) {
      // Câu cuối trang bị cắt ngang: để dành, ghép với đầu trang sau cho liền câu.
      this.carry = s.speak || s.text;
      this.nextChunk();
      return;
    }
    if (this.engine === 'cloud') { this.playCloud(); return; }
    if (!ttsSupported()) { this.pause(); toast('Trình duyệt này không hỗ trợ đọc to'); return; }
    try { this.r.ttsShow(s); } catch { /* bỏ qua */ }
    this.o.onActivity?.();
    this.sentAt = Date.now();
    const u = new SpeechSynthesisUtterance(s.speak || s.text);
    u.lang = langTag(ch.lang || 'vi');
    const v = pickVoice(ch.lang || 'vi');
    if (v) u.voice = v;
    u.rate = this.rate;
    const tok = ++this.tok;
    this.waiting = { tok, at: Date.now() };
    u.onend = () => { if (tok !== this.tok) return; this.errors = 0; this.afterSentence(); };
    u.onerror = (e) => {
      if (tok !== this.tok || e.error === 'interrupted' || e.error === 'canceled') return;
      this.errors += 1;
      if (this.errors >= 3) { this.pause(); toast('Máy không đọc được. Kiểm tra giọng đọc trong Cài đặt của app.'); return; }
      this.afterSentence();
    };
    this.u = u; // giữ tham chiếu: Chrome có lúc bỏ sự kiện "end" nếu câu bị dọn bộ nhớ
    const go = () => {
      if (tok !== this.tok || !this.playing) return;
      try { if (this.synth.paused) this.synth.resume(); this.synth.speak(u); } catch { this.afterSentence(); }
    };
    if (this.synth.speaking || this.synth.pending) { this.synth.cancel(); setTimeout(go, 80); } else go();
  }

  afterSentence() {
    this.waiting = null;
    if (!this.active || !this.playing) return;
    if (this.timerDue()) { this.stopByTimer(); return; }
    this.idx += 1;
    this.speakCurrent();
  }

  // Máy đọc xong mà không báo (lỗi hay gặp trên Chrome): coi như xong câu để đọc tiếp.
  tickWatch() {
    if (this.timer?.mode === 'min') this.renderBar();
    const w = this.waiting;
    if (this.engine !== 'device' || !this.playing || this.busy || !w || w.tok !== this.tok) return;
    if (Date.now() - w.at < 2500) return;
    if (this.synth.speaking || this.synth.pending) return;
    this.afterSentence();
  }

  play() {
    if (!this.active) { this.open(); return; }
    this.setPlaying(true);
    // Giọng Google đang tạm dừng giữa đoạn: phát tiếp đúng chỗ, không phải tạo lại âm thanh.
    if (this.engine === 'cloud' && this.clip && this.audio?.src && !this.audio.ended) {
      this.ownPause = false;
      this.audio.playbackRate = this.rate;
      this.audio.play().catch(() => { this.clip = null; this.speakCurrent(); });
      return;
    }
    if (!this.chunk) { this.load('view').then((ok) => { if (ok && this.playing) this.speakCurrent(); }); return; }
    this.speakCurrent();
  }

  pause() {
    clearTimeout(this.retryT);
    this.holdOff();
    if (this.engine === 'cloud' && this.clip) {
      this.ownPause = true;
      this.audio?.pause();
      this.setPlaying(false);
      return;
    }
    this.stopSpeech();
    this.setPlaying(false);
  }

  // Lùi/tiến 1 câu (tiến quá câu cuối thì sang trang sau; lùi quá câu đầu thì về trang/chương trước — v1.28.0).
  step(d) {
    if (!this.chunk) return;
    if (d < 0) { this.stepBack(); return; }
    const n = this.chunk.sentences.length;
    this.stopSpeech();
    if (d > 0 && this.idx + 1 >= n) { this.carry = ''; if (this.playing) this.nextChunk(); return; }
    this.idx = Math.min(Math.max(0, this.idx + d), Math.max(0, n - 1));
    const s = this.chunk.sentences[this.idx];
    if (s?.tail && !this.playing) s.tail = false;
    if (this.playing) this.speakCurrent();
    else if (s) this.r.ttsShow(s);
  }

  // ⏮: câu đang đọc đã chạy hơn 2 giây thì đọc lại từ đầu câu; vừa sang câu thì lùi về câu trước (như app nghe nhạc).
  stepBack() {
    const cur = this.chunk?.sentences?.[this.idx];
    if (this.playing && cur && this.sentAt && Date.now() - this.sentAt > REPLAY_MS) {
      this.stopSpeech();
      this.speakCurrent();
      return;
    }
    if (this.idx > 0) {
      this.stopSpeech();
      this.idx -= 1;
      if (this.playing) this.speakCurrent();
      else this.r.ttsShow(this.chunk.sentences[this.idx]);
      return;
    }
    this.retreat();
  }

  // Lùi qua đầu phần đang đọc: trình đọc lật về trang (PDF) hoặc chương (EPUB) trước và trả về đoạn đọc mới.
  async retreat() {
    if (!this.r.ttsRetreat || this.busy) return;
    this.stopSpeech();
    const tok = ++this.tok;
    this.busy = true;
    let res = null;
    try { res = await this.r.ttsRetreat(this.chunk); } catch { res = null; } finally { this.busy = false; }
    if (tok !== this.tok || !this.active) return;
    const n = res?.chunk?.sentences?.length || 0;
    if (!n) {
      toast('Đang ở câu đầu tiên của sách');
      if (this.playing) this.speakCurrent();
      return;
    }
    this.carry = '';
    this.setChunk(res.chunk);
    let i = Math.min(Math.max(0, res.idx ?? n - 1), n - 1);
    // Câu cuối trang bị cắt ngang (đọc liền với đầu trang sau): lùi thêm một câu để không đọc lại câu vừa nghe.
    if (this.chunk.sentences[i]?.tail) { if (i > 0) i -= 1; else this.chunk.sentences[i].tail = false; }
    this.idx = i;
    if (this.playing) this.speakCurrent();
    else this.r.ttsShow(this.chunk.sentences[i]);
  }

  setRate(v, { live = false } = {}) {
    const r = clampRate(v);
    const changed = r !== this.rate;
    this.rate = r;
    this.renderBar();
    if (this.engine === 'cloud') {
      // Giọng Google: đổi tốc độ phát ngay, không tạo lại âm thanh (không tốn thêm phí).
      if (this.audio) { this.audio.playbackRate = r; this.audio.defaultPlaybackRate = r; }
      if (!live && changed) this.o.onRate?.(r);
      return;
    }
    if (live || !changed) return;
    this.o.onRate?.(r);
    // Đổi tốc độ khi đang đọc: đọc lại câu hiện tại với tốc độ mới.
    if (this.playing && this.chunk) { this.stopSpeech(); this.speakCurrent(); }
  }

  // Người dùng tự lật trang / nhảy chương: đọc lại từ đầu phần mới.
  viewChanged() {
    if (!this.active) return;
    clearTimeout(this.vcTimer);
    this.stopSpeech();
    this.carry = '';
    this.vcTimer = setTimeout(async () => {
      if (!this.active) return;
      this.r.ttsClear?.();
      const ok = await this.load('view');
      if (ok && this.playing) this.speakCurrent();
    }, 300);
  }

  // Trang được vẽ lại (gập/mở máy, xoay màn): dựng lại câu, giữ chỗ đang đọc, không ngắt giọng.
  async relayout() {
    if (!this.active || !this.chunk || this.busy) return;
    const old = this.chunk;
    let ch = null;
    try { ch = await this.r.ttsChunk('view'); } catch { return; }
    if (!this.active || this.chunk !== old || !ch?.sentences) return;
    if (ch.sentences.length === old.sentences.length) {
      ch.sentences.forEach((s, i) => { s.speak = old.sentences[i].speak; s.tail = old.sentences[i].tail; });
      ch.lang = old.lang;
      this.chunk = ch;
      const s = ch.sentences[this.idx];
      if (s) this.r.ttsShow(s);
    }
  }

  // Chạm vào một câu khi đang nghe: đọc từ câu đó. Trả về false nếu không trúng câu nào hoặc trúng câu đang đọc.
  tapTarget(target) {
    if (!this.active || !this.chunk) return false;
    let i = -1;
    try { i = this.r.ttsHit(target, this.chunk); } catch { i = -1; }
    if (i < 0 || i === this.idx) return false;
    this.stopSpeech();
    this.idx = i;
    this.carry = '';
    const s = this.chunk.sentences[i];
    if (s?.tail) s.tail = false;
    this.setPlaying(true);
    this.speakCurrent();
    return true;
  }

  finishBook() {
    this.stopSpeech();
    this.setPlaying(false);
    this.r.ttsClear?.();
    toast('Đã nghe hết sách');
    this.o.onEnd?.();
  }

  // ---------- Giọng Google ----------
  pickEngine() {
    const c = this.cfg;
    if (!c?.key) return 'device';
    if (c.blocked) { toast(c.blockMsg || 'Đã dùng hết mức miễn phí giọng Google tháng này. Tạm dùng giọng của máy (cần bật màn hình).'); return 'device'; }
    if (!navigator.onLine) { toast('Mất mạng: tạm dùng giọng của máy (cần bật màn hình).'); return 'device'; }
    return 'cloud';
  }

  ensureAudio() {
    if (this.audio) return this.audio;
    const a = new Audio();
    a.preload = 'auto';
    a.addEventListener('timeupdate', () => this.onClipTime());
    a.addEventListener('ended', () => {
      const c = this.clip;
      if (!c || c.tok !== this.tok) return;
      this.idx = c.end;
      this.clip = null;
      if (!this.active || !this.playing) return;
      if (this.timerDue()) { this.stopByTimer(); return; }
      this.speakCurrent();
    });
    // Hệ thống tự dừng (rút tai nghe, có cuộc gọi, app khác phát nhạc) -> cập nhật nút.
    a.addEventListener('pause', () => {
      if (this.ownPause || a.ended || this.engine !== 'cloud') { this.ownPause = false; return; }
      if (this.playing) {
        if (document.visibilityState === 'hidden') this.noteStop('máy tạm dừng âm thanh (ngắt tai nghe/Bluetooth, có cuộc gọi hoặc app khác phát nhạc)');
        this.holdOff();
        this.setPlaying(false);
      }
    });
    a.addEventListener('play', () => { if (this.engine === 'cloud' && this.clip && !this.playing) this.setPlaying(true); });
    this.audio = a;
    return a;
  }

  clipKey(lang, texts) { return `${lang}|${this.cfg?.voices?.[lang] || ''}|${texts.join('\u0001')}`; }

  getClip(lang, texts) {
    const k = this.clipKey(lang, texts);
    if (!this.clips.has(k)) {
      const p = (async () => {
        if (this.cfg?.blocked) throw new CloudError('quota', this.cfg.blockMsg || 'Đã dùng hết mức miễn phí giọng Google tháng này');
        const c = await cloudSynth({ key: this.cfg.key, voice: this.cfg.voices?.[lang], lang, texts });
        const st = await this.o.onCloudUsage?.(c.chars);
        if (st?.blocked) { this.cfg.blocked = true; this.cfg.blockMsg = st.blockMsg; }
        return c;
      })();
      p.catch(() => this.clips.delete(k));
      this.clips.set(k, p);
      // Giữ khoảng 40 đoạn gần nhất.
      while (this.clips.size > 40) {
        const [oldK, oldP] = this.clips.entries().next().value;
        this.clips.delete(oldK);
        oldP.then((c) => { if (this.clip?.url !== c.url) URL.revokeObjectURL(c.url); }).catch(() => {});
      }
    }
    return this.clips.get(k);
  }

  // Các câu của một đoạn âm thanh bắt đầu từ câu `start` (dừng trước câu bị cắt ngang cuối trang).
  clipRange(ch, start, maxChars) {
    const texts = ch.sentences.map((x) => x.speak || x.text);
    let lim = ch.sentences.findIndex((x, i) => i >= start && x.tail);
    if (lim < 0) lim = texts.length;
    return { texts, lim, end: clipEnd(texts.slice(0, lim), start, maxChars) };
  }

  async playCloud() {
    const ch = this.chunk;
    const start = this.idx;
    const { texts, lim, end } = this.clipRange(ch, start, this.fast ? 350 : 1500);
    this.fast = false;
    const tok = ++this.tok;
    let c;
    this.holdOn();
    try { c = await this.getClip(ch.lang || 'vi', texts.slice(start, end)); } catch (e) { if (tok === this.tok) this.cloudFailed(e); return; }
    if (tok !== this.tok || !this.active || !this.playing || this.chunk !== ch) return;
    this.retries = 0;
    this.clip = { url: c.url, marks: c.marks, start, end, tok, cur: -1 };
    const a = this.ensureAudio();
    this.ownPause = false;
    a.src = c.url;
    a.defaultPlaybackRate = this.rate;
    a.playbackRate = this.rate;
    try { await a.play(); } catch (e) {
      if (tok === this.tok) this.cloudFailed(new CloudError(e?.name === 'NotAllowedError' ? 'blocked' : 'other', 'Không phát được âm thanh'));
      return;
    }
    this.holdOff();
    if (tok !== this.tok) return;
    this.updateMedia();
    this.onClipTime();
    this.prefetch(ch, end, lim);
  }

  // Tô câu đang đọc theo mốc thời gian; hẹn giờ tới thì dừng ở đầu câu mới.
  onClipTime() {
    const c = this.clip;
    if (!c || c.tok !== this.tok || !this.audio) return;
    const t = this.audio.currentTime + 0.05;
    this.lastSound = Date.now();
    let k = 0;
    while (k + 1 < c.marks.length && c.marks[k + 1] <= t) k += 1;
    const i = c.start + k;
    if (i === c.cur) return;
    const first = c.cur < 0;
    c.cur = i;
    this.idx = i;
    this.sentAt = Date.now();
    const s = this.chunk?.sentences[i];
    if (s) { try { this.r.ttsShow(s); } catch { /* bỏ qua */ } }
    this.o.onActivity?.();
    if (!first && this.timerDue()) this.stopByTimer();
  }

  // Chuẩn bị trước đoạn âm thanh kế tiếp (trong trang/chương này, hoặc đầu trang sau với PDF).
  async prefetch(ch, end, lim) {
    const lang = ch.lang || 'vi';
    try {
      if (end < lim) {
        const nx = this.clipRange(ch, end, 1500);
        await this.getClip(lang, nx.texts.slice(end, nx.end));
        return;
      }
      if (!this.r.ttsPeek) return;
      const peek = await this.r.ttsPeek();
      if (!peek?.sentences?.length || !this.active) return;
      // Mô phỏng đúng cách setChunk ghép nửa câu cuối trang với đầu trang sau, để khoá âm thanh trùng nhau.
      const tail = ch.sentences[lim]?.tail ? (ch.sentences[lim].speak || ch.sentences[lim].text) : '';
      const sents = peek.sentences.map((x) => ({ text: x.text }));
      const n = sents.length;
      if (peek.carry && n && !END_PUNCT.test(sents[n - 1].text)) sents[n - 1].tail = true;
      if (tail) sents[0].speak = `${tail} ${sents[0].text}`;
      const nx = this.clipRange({ sentences: sents }, 0, 1500);
      if (nx.end > 0) await this.getClip(peek.lang || lang, nx.texts.slice(0, nx.end));
    } catch { /* chuẩn bị trước không được thì lúc phát sẽ tạo */ }
  }

  cloudFailed(e) {
    const kind = e?.kind || 'other';
    // Lỗi tạm thời (mạng chập chờn, Google trả lỗi lạ): thử lại vài lần, vẫn giữ giọng Google.
    if ((kind === 'offline' || kind === 'other') && this.retries < CLOUD_RETRY_MS.length && this.active && this.playing) {
      const wait = CLOUD_RETRY_MS[this.retries];
      this.retries += 1;
      this.holdOn();
      clearTimeout(this.retryT);
      const tok = this.tok;
      this.retryT = setTimeout(() => {
        if (tok !== this.tok || !this.active || !this.playing || this.engine !== 'cloud') return;
        this.clip = null;
        this.speakCurrent();
      }, wait);
      return;
    }
    this.retries = 0;
    this.holdOff();
    // Đang tắt màn hình: giọng của máy không đọc được khi tắt màn hình → dừng hẳn và báo lại lý do khi mở màn hình,
    // không đổi sang giọng của máy (đổi thì lần sau vẫn im). Mở màn hình bấm ▶ là nghe tiếp bằng giọng Google.
    if (document.visibilityState === 'hidden') {
      const why = { offline: 'mất mạng', auth: 'Google từ chối API key giọng đọc', quota: e?.message || 'giọng Google bị giới hạn', blocked: 'máy không cho phát âm thanh khi tắt màn hình' }[kind]
        || `giọng Google lỗi (${e?.message || 'không rõ'})`;
      this.noteStop(why);
      this.clip = null;
      this.setPlaying(false);
      return;
    }
    const msg = {
      offline: 'Mất mạng: chuyển sang giọng của máy (cần bật màn hình).',
      auth: 'Google từ chối API key giọng đọc. Tạm dùng giọng của máy; kiểm tra key trong Cài đặt.',
      quota: `${e?.message || 'Giọng Google bị giới hạn'}. Tạm dùng giọng của máy (cần bật màn hình).`,
      blocked: 'Máy không cho phát âm thanh giọng Google. Tạm dùng giọng của máy (cần bật màn hình).',
    }[kind] || `Giọng Google lỗi (${e?.message || 'không rõ'}). Tạm dùng giọng của máy (cần bật màn hình).`;
    toast(msg);
    this.engine = 'device';
    this.clip = null;
    this.clearMedia();
    if (!ttsSupported()) { this.setPlaying(false); return; }
    this.o.onListen?.(this.playing, 'device');
    if (this.playing) this.speakCurrent();
  }

  // Âm thanh im lặng giữ chỗ trong lúc chờ đoạn kế tiếp (chỉ giọng Google).
  holdOn() {
    if (this.engine !== 'cloud' || !this.playing || !this.active) return;
    if (!this.hold) {
      const h = new Audio();
      h.loop = true;
      h.preload = 'auto';
      h.src = silentWav();
      this.hold = h;
    }
    if (this.hold.paused) this.hold.play().catch(() => {});
  }

  holdOff() {
    if (this.hold && !this.hold.paused) { try { this.hold.pause(); } catch { /* bỏ qua */ } }
  }

  // Ghi lý do dừng khi đang tắt màn hình (lưu trên máy để chẩn đoán), báo lại khi mở màn hình.
  noteStop(reason) {
    this.stopNote = { reason, at: Date.now() };
    try { localStorage.setItem('ttsLastStop', JSON.stringify(this.stopNote)); } catch { /* bỏ qua */ }
  }

  // Mở màn hình lên: có lý do dừng thì báo; còn "đang nghe" mà âm thanh đứng im quá 60 giây
  // thì nhiều khả năng máy đã dừng app chạy nền (tiết kiệm pin). Trả về true nếu đã báo.
  reportStop() {
    if (!this.active) return false;
    let note = this.stopNote;
    this.stopNote = null;
    const a = this.audio;
    const stuck = !note && this.engine === 'cloud' && this.playing && a && (a.paused || a.ended) && !this.busy
      && this.lastSound && Date.now() - this.lastSound > 60000;
    if (stuck) {
      note = { reason: 'máy đã dừng app chạy nền (chế độ tiết kiệm pin)', at: this.lastSound };
      try { localStorage.setItem('ttsLastStop', JSON.stringify(note)); } catch { /* bỏ qua */ }
      this.stopSpeech();
      this.holdOff();
      this.setPlaying(false);
    }
    if (!note) return false;
    if (this.chunk?.sentences[this.idx]) { try { this.r.ttsShow(this.chunk.sentences[this.idx]); } catch { /* bỏ qua */ } }
    const tip = stuck ? ' Đặt pin của app/Chrome về "Không hạn chế" để nghe được lâu.' : '';
    toast(`Nghe sách đã dừng lúc ${hhmm(note.at)}: ${note.reason}.${tip}`, { label: 'Nghe tiếp', fn: () => this.play() });
    return true;
  }

  // Nút trên màn hình khoá / thanh thông báo (chỉ khi dùng giọng Google).
  updateMedia() {
    const ms = navigator.mediaSession;
    if (!ms || this.engine !== 'cloud' || !this.active) return;
    if (!this.mediaSet) {
      this.mediaSet = true;
      try {
        ms.metadata = new MediaMetadata({ title: this.o.title || 'Đọc sách', artist: 'Nghe sách', album: 'Đọc sách' });
        ms.setActionHandler('play', () => this.play());
        ms.setActionHandler('pause', () => this.pause());
        ms.setActionHandler('previoustrack', () => this.step(-1));
        ms.setActionHandler('nexttrack', () => this.step(1));
        ms.setActionHandler('seekbackward', () => this.step(-1));
        ms.setActionHandler('seekforward', () => this.step(1));
      } catch { /* trình duyệt cũ */ }
    }
    try { ms.playbackState = this.playing ? 'playing' : 'paused'; } catch { /* bỏ qua */ }
  }

  clearMedia() {
    const ms = navigator.mediaSession;
    if (!ms || !this.mediaSet) return;
    this.mediaSet = false;
    try {
      ['play', 'pause', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward'].forEach((x) => ms.setActionHandler(x, null));
      ms.metadata = null;
      ms.playbackState = 'none';
    } catch { /* bỏ qua */ }
  }

  // ---------- Hẹn giờ tắt ----------
  timerDue() {
    const t = this.timer;
    if (!t) return false;
    if (t.mode === 'min') return Date.now() >= t.until;
    return this.r.ttsChapterKey?.() !== t.key;
  }

  stopByTimer() {
    this.timer = null;
    this.pause();
    toast('Đã tắt theo hẹn giờ');
  }

  setTimer(v) {
    if (v === 'off') this.timer = null;
    else if (v === 'chapter') {
      const key = this.r.ttsChapterKey?.();
      if (key == null) { toast('Sách này không có mục lục nên không hẹn được theo chương'); return; }
      this.timer = { mode: 'chapter', key };
    } else this.timer = { mode: 'min', until: Date.now() + Number(v) * 60000, min: Number(v) };
    this.renderBar();
    if (this.timer) toast(this.timer.mode === 'min' ? `Sẽ tắt sau ${this.timer.min} phút` : 'Sẽ tắt khi hết chương này');
  }

  openTimer() {
    document.querySelector('dialog.tts-timer')?.remove();
    const t = this.timer;
    const cur = t ? (t.mode === 'chapter' ? 'chapter' : String(t.min)) : 'off';
    const noChapter = this.r.ttsChapterKey?.() == null;
    const opts = [['15', '15 phút'], ['30', '30 phút'], ['60', '60 phút'], ['chapter', 'Hết chương'], ['off', 'Không hẹn giờ']];
    const dlg = document.createElement('dialog');
    dlg.className = 'sheet tts-timer';
    dlg.setAttribute('aria-label', 'Hẹn giờ tắt');
    dlg.innerHTML = `<div class="sheet-body">
      <h2 class="sheet-title">Hẹn giờ tắt</h2>
      ${t?.mode === 'min' ? `<p class="muted sm tnum">Còn khoảng ${Math.max(1, Math.ceil((t.until - Date.now()) / 60000))} phút</p>` : ''}
      <div class="opt-list">${opts.map(([v, l]) => `<button type="button" class="opt" data-v="${v}" aria-pressed="${v === cur}"${v === 'chapter' && noChapter ? ' disabled' : ''}>${l}</button>`).join('')}</div>
      ${noChapter ? '<p class="muted xs">Sách này không có mục lục nên không hẹn được theo chương.</p>' : ''}
      <p class="muted xs">Tới giờ, app đọc hết câu đang đọc rồi mới dừng.</p>
      <div class="sheet-actions"><button type="button" class="btn ghost" data-x="close">Đóng</button></div>
    </div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-x="close"]')) { dlg.close(); return; }
      const b = e.target.closest('[data-v]');
      if (!b || b.disabled) return;
      this.setTimer(b.dataset.v);
      dlg.close();
    });
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
  }
}
