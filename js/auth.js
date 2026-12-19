// Đăng nhập Google bằng Google Identity Services (token client, chạy hoàn toàn trên trình duyệt).
import { CONFIG } from './config.js';
import { db } from './db.js';

let tokenClient = null;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Không tải được thư viện đăng nhập Google'));
    document.head.appendChild(s);
  });
}

export async function getToken() {
  const t = await db.get('kv', 'token');
  if (t && t.expiresAt > Date.now() + 30_000) return t.accessToken;
  return null;
}

export async function everSignedIn() {
  return Boolean(await db.get('kv', 'signedInOnce'));
}

// iPhone/iPad (Safari và app thêm ra màn hình chính): cửa sổ đăng nhập (popup) không trả kết quả
// về app được, nên đi đường chuyển hướng: sang trang Google rồi quay lại đúng địa chỉ app.
// iPadOS tự nhận là "Macintosh" nên nhận thêm theo màn cảm ứng.
export function useRedirect() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

const redirectUri = () => location.origin + location.pathname;

async function signInRedirect(first) {
  const state = crypto.getRandomValues(new Uint32Array(4)).join('-');
  // Lưu trong IndexedDB (không dùng sessionStorage) vì app màn hình chính trên iOS có thể mất sessionStorage khi rời sang Google.
  await db.set('kv', 'authState', { state, route: location.hash || '#/', at: Date.now() });
  const q = new URLSearchParams({
    client_id: CONFIG.clientId,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: CONFIG.scopes,
    include_granted_scopes: 'true',
    state,
  });
  if (first) q.set('prompt', 'consent');
  // Báo rõ đang chuyển trang (Safari có lúc mất vài giây mới sang được trang Google).
  const ov = document.createElement('div');
  ov.className = 'auth-leaving';
  ov.setAttribute('role', 'status');
  ov.textContent = 'Đang mở trang đăng nhập Google…';
  document.body.appendChild(ov);
  window.addEventListener('pageshow', () => ov.remove(), { once: true }); // bấm quay lại từ trang Google
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
  return new Promise(() => {}); // trang sẽ chuyển đi
}

// Gọi đầu tiên khi mở app: nếu vừa quay về từ Google thì lấy token trong địa chỉ, rồi trả lại địa chỉ cũ.
// Trả về null (không phải lượt quay về), { ok: true } hoặc { ok: false, message }.
export async function handleRedirect() {
  const h = location.hash || '';
  if (!/[#&](access_token|error)=/.test(h)) return null;
  const p = new URLSearchParams(h.slice(1));
  const saved = await db.get('kv', 'authState');
  await db.del('kv', 'authState');
  history.replaceState(null, '', location.pathname + location.search + (saved?.route || '#/'));
  if (!saved || saved.state !== p.get('state')) return { ok: false, message: 'Đăng nhập không thành công (phiên không khớp), bấm đăng nhập lại' };
  if (p.get('error')) return { ok: false, message: p.get('error') === 'access_denied' ? 'Đã huỷ đăng nhập' : `Đăng nhập không thành công (${p.get('error')})` };
  const granted = (p.get('scope') || '').split(' ');
  if (!CONFIG.requiredScopes.split(' ').every((s) => granted.includes(s))) return { ok: false, message: 'Cần cấp đủ 2 quyền Google Drive để app hoạt động' };
  await db.set('kv', 'token', {
    accessToken: p.get('access_token'),
    expiresAt: Date.now() + (Number(p.get('expires_in')) || 3600) * 1000,
  });
  await db.set('kv', 'signedInOnce', true);
  return { ok: true };
}

export async function signIn() {
  const first = !(await everSignedIn());
  if (useRedirect()) return signInRedirect(first);
  await loadGis();
  return new Promise((resolve, reject) => {
    if (!tokenClient) {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CONFIG.clientId,
        scope: CONFIG.scopes,
        callback: () => {},
      });
    }
    tokenClient.callback = async (resp) => {
      if (resp.error) return reject(new Error(resp.error));
      if (!google.accounts.oauth2.hasGrantedAllScopes(resp, ...CONFIG.requiredScopes.split(' '))) {
        return reject(new Error('Cần cấp đủ 2 quyền Google Drive để app hoạt động'));
      }
      await db.set('kv', 'token', {
        accessToken: resp.access_token,
        expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000,
      });
      await db.set('kv', 'signedInOnce', true);
      resolve(resp.access_token);
    };
    tokenClient.error_callback = (err) => {
      // Trình duyệt chặn cửa sổ đăng nhập: chuyển sang đường chuyển hướng.
      if (err?.type === 'popup_failed_to_open') { signInRedirect(first); return; }
      reject(new Error(err?.type === 'popup_closed' ? 'Đã đóng cửa sổ đăng nhập' : `Đăng nhập không thành công${err?.type ? ` (${err.type})` : ''}`));
    };
    tokenClient.requestAccessToken({ prompt: first ? 'consent' : '' });
  });
}

export async function clearToken() {
  await db.del('kv', 'token');
}

export async function signOut() {
  const t = await getToken();
  try {
    if (t) {
      await loadGis();
      google.accounts.oauth2.revoke(t, () => {});
    }
  } catch { /* bỏ qua */ }
  await db.del('kv', 'token');
  await db.del('kv', 'signedInOnce');
}
