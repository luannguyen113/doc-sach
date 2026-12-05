// Giọng Google (Cloud Text-to-Speech): đổi một nhóm câu thành file MP3 để phát bằng thẻ <audio>.
// Phát bằng <audio> thì Chrome Android vẫn chạy khi tắt màn hình (giọng của máy thì không).
// Mỗi câu có một <mark> trong SSML -> Google trả mốc thời gian từng câu, dùng để tô câu đang đọc và lưu đúng chỗ.

const API = 'https://texttospeech.googleapis.com';
export const FREE_CHARS = 4_000_000; // mức miễn phí mỗi tháng của giọng WaveNet/Standard
export const WARN_CHARS = 3_600_000;
const MAX_BYTES = 4500; // Google giới hạn 5.000 byte mỗi lần gửi

export const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const LANG_CODE = { vi: 'vi-VN', en: 'en-US' };
export const DEFAULT_VOICE = { vi: 'vi-VN-Wavenet-A', en: 'en-US-Wavenet-F' };

const escXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export class CloudError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; } // kind: offline | auth | quota | other
}

// SSML cho một nhóm câu. Ký tự tính phí = SSML trừ các thẻ <mark> (Google không tính <mark>).
export function buildSsml(texts) {
  const body = texts.map((t, i) => `<mark name="s${i}"/>${escXml(t)} `).join('');
  const ssml = `<speak>${body}</speak>`;
  const chars = ssml.replace(/<mark name="s\d+"\/>/g, '').length;
  return { ssml, chars, bytes: new TextEncoder().encode(ssml).length };
}

// Chọn bao nhiêu câu cho một đoạn âm thanh: tối đa maxChars ký tự và không quá giới hạn byte của Google.
export function clipEnd(texts, start, maxChars) {
  let end = start;
  let n = 0;
  while (end < texts.length) {
    const t = texts[end];
    if (end > start && n + t.length > maxChars) break;
    const probe = buildSsml(texts.slice(start, end + 1));
    if (end > start && probe.bytes > MAX_BYTES) break;
    n += t.length;
    end += 1;
  }
  return end;
}

async function call(path, key, init) {
  if (!navigator.onLine) throw new CloudError('offline', 'Mất mạng');
  let res;
  try {
    res = await fetch(`${API}${path}${path.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`, init);
  } catch {
    throw new CloudError('offline', 'Không kết nối được tới Google');
  }
  if (res.ok) return res.json();
  let msg = '';
  try { msg = (await res.json())?.error?.message || ''; } catch { /* bỏ qua */ }
  if (res.status === 401 || res.status === 403) throw new CloudError('auth', msg || 'API key không dùng được');
  if (res.status === 429) throw new CloudError('quota', msg || 'Vượt giới hạn của Google');
  throw new CloudError('other', msg || `Lỗi ${res.status}`);
}

// Đổi các câu thành âm thanh. Trả về { url, marks: [giây bắt đầu từng câu], chars }.
export async function synth({ key, voice, lang, texts }) {
  const { ssml, chars } = buildSsml(texts);
  const j = await call('/v1beta1/text:synthesize', key, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      input: { ssml },
      voice: { languageCode: LANG_CODE[lang] || lang, name: voice || DEFAULT_VOICE[lang] },
      audioConfig: { audioEncoding: 'MP3', speakingRate: 1 },
      enableTimePointing: ['SSML_MARK'],
    }),
  });
  const bin = atob(j.audioContent || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
  const marks = texts.map(() => null);
  for (const tp of j.timepoints || []) {
    const i = Number(String(tp.markName).slice(1));
    if (i >= 0 && i < marks.length) marks[i] = Number(tp.timeSeconds) || 0;
  }
  // Câu thiếu mốc (hiếm): lấy mốc của câu trước.
  for (let i = 0; i < marks.length; i += 1) if (marks[i] == null) marks[i] = i ? marks[i - 1] : 0;
  return { url, marks, chars };
}

// Danh sách giọng WaveNet/Standard của một ngôn ngữ (cho màn Cài đặt).
export async function listVoices(key, lang) {
  const j = await call(`/v1/voices?languageCode=${LANG_CODE[lang] || lang}`, key, { method: 'GET' });
  return (j.voices || [])
    .filter((v) => /-(Wavenet|Standard)-/.test(v.name))
    .map((v) => ({ name: v.name, gender: v.ssmlGender }))
    .sort((a, b) => (a.name.includes('Wavenet') === b.name.includes('Wavenet') ? a.name.localeCompare(b.name) : a.name.includes('Wavenet') ? -1 : 1));
}

export const voiceLabel = (v) => `${v.name.replace(/^[a-z]{2}-[A-Z]{2}-/, '').replace('-', ' ')} · ${{ FEMALE: 'nữ', MALE: 'nam' }[v.gender] || 'giọng'}`;
