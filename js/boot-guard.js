// v1.35.1: Chống "màn trắng" khi khởi động.
// Script thường (không phải module) chạy trước app.js. Sau 10 giây mà app vẫn chưa dựng được màn nào
// (vd. iPad vừa quay về từ trang đăng nhập Google và bộ nhớ của trình duyệt bị treo, hoặc một file của app không tải được)
// thì hiện thẻ báo lỗi kèm nút Tải lại, thay vì để trống trơn. app.js ghi window.__bootStep để biết đang kẹt ở bước nào.
(function () {
  var WAIT_MS = 10000;
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function show(reason) {
    var app = document.getElementById('app');
    if (!app || app.children.length || window.__booted) return;
    var back = /[#&](access_token|error)=/.test(location.hash || '');
    app.innerHTML = '<div class="boot-fail" role="alert">'
      + '<h1>App chưa mở được</h1>'
      + '<p>' + (back ? 'Đã đăng nhập Google xong nhưng app chưa nhận được kết quả.' : 'App khởi động lâu hơn bình thường.') + ' Bấm <b>Tải lại</b> để thử lại.</p>'
      + '<p class="muted xs">Bước đang dừng: ' + esc(window.__bootStep || 'tải mã app') + (reason ? ' · ' + esc(reason) : '') + '</p>'
      + '<div class="boot-fail-actions">'
      + '<button type="button" class="btn primary" data-boot="reload">Tải lại</button>'
      + '<button type="button" class="btn" data-boot="home">Về thư viện</button>'
      + '</div></div>';
    app.querySelector('[data-boot="reload"]').addEventListener('click', function () { location.reload(); });
    app.querySelector('[data-boot="home"]').addEventListener('click', function () { location.replace(location.pathname); });
  }
  window.__bootFail = show;
  setTimeout(function () { show(''); }, WAIT_MS);
})();
