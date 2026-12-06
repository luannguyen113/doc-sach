// Nền: Theo hệ thống / Sáng / Kem / Xám xanh / Tối. Lưu riêng trên từng máy (localStorage).
// Chạy trước khi app khởi động (script thường trong <head>) để không bị nháy màu khi mở app.
// Gắn <html data-theme="light|sepia|mist|dark">; CSS đổi màu theo thuộc tính này. Đổi xong thì phát sự kiện 'themechange'.
(function () {
  var mq = window.matchMedia('(prefers-color-scheme: dark)');
  var BAR = { light: '#F7F8FA', sepia: '#F4ECD8', mist: '#EAEFF3', dark: '#0E0F11' };
  function pref() {
    try { return localStorage.getItem('theme') || 'system'; } catch (e) { return 'system'; }
  }
  function apply() {
    var t = pref();
    var eff = t === 'system' || !BAR[t] ? (mq.matches ? 'dark' : 'light') : t;
    var el = document.documentElement;
    if (el.getAttribute('data-theme') === eff) return;
    el.setAttribute('data-theme', eff);
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i += 1) {
      metas[i].removeAttribute('media');
      metas[i].setAttribute('content', BAR[eff]);
    }
    window.dispatchEvent(new Event('themechange'));
  }
  window.themePref = pref;
  window.setTheme = function (t) {
    try { localStorage.setItem('theme', t); } catch (e) { /* bỏ qua */ }
    apply();
  };
  mq.addEventListener('change', apply);
  apply();
})();
