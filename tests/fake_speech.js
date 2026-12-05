// Giả lập giọng đọc cho kiểm thử tự động (Chrome không giao diện không có giọng đọc thật).
window.__spoken = [];
class U { constructor(t) { this.text = t; } }
window.SpeechSynthesisUtterance = U;
const synth = {
  speaking: false, pending: false, paused: false, cur: null, t: null,
  getVoices() {
    return [
      { name: 'Giọng Việt', lang: 'vi-VN', voiceURI: 'vi1', localService: true, default: true },
      { name: 'English', lang: 'en-US', voiceURI: 'en1', localService: true },
    ];
  },
  addEventListener() {},
  speak(u) {
    this.cur = u; this.speaking = true;
    window.__spoken.push({ text: u.text, rate: u.rate, lang: u.lang, voice: u.voice && u.voice.voiceURI });
    this.t = setTimeout(() => { this.speaking = false; const c = this.cur; this.cur = null; if (c && c.onend) c.onend(); }, window.__dur || 60);
  },
  cancel() { clearTimeout(this.t); const c = this.cur; this.cur = null; this.speaking = false; if (c && c.onerror) c.onerror({ error: 'interrupted' }); },
  resume() {}, pause() {},
};
Object.defineProperty(window, 'speechSynthesis', { value: synth });
