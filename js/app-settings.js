// Màn Thống kê và Cài đặt, giọng Google (tách từ app.js, v1.28.0).
import { CONFIG } from './config.js';
import { db } from './db.js';
import * as auth from './auth.js';
import { netType, storageUsage } from './storage.js';
import { lastSyncAt, getPref, setPref } from './sync.js';
import { esc, icon, fmtMB, fmtTime, toast, themeSegHtml, markThemeSeg } from './ui.js';
import { computeStats, renderStatsHtml } from './stats.js';
import { computeDna, dnaHtml } from './dna.js';
import { withArticles } from './articles.js';
import { activePaper, paperTitle } from './paper.js';
import { loadBookmarks, addBookmark, deleteBookmarks, bookmarksOf } from './bookmarks.js';
import { hasWall, wallUrl, wallLevel, LEVELS as WALL_LEVELS } from './wallpaper.js';
import { ttsSupported, getVoices, voicesFor, pickVoice, saveVoice, langLabel } from './tts.js';
import { FONTS, FONT_KEYS, fontPref } from './fonts.js';
import { listVoices, voiceLabel, monthKey, FREE_CHARS, WARN_CHARS, DEFAULT_VOICE } from './cloudtts.js';
import { bar, continueBook, level, nav } from './app-library.js';
import { info, displayTitle, isFinished, ACCENTS, pctOf } from './app-model.js';
import { paperPct } from './app-paper.js';
import { app, S } from './app-state.js';
import { readlogMeta, autoOn, FOLDER_NAME, LOG_NAME } from './readlog.js';
import { sessListen, deviceName } from './app.js';

// ---------------- Màn Thống kê ----------------
function renderStats() {
  const all = withArticles(S.sessions, S.articles); // v1.34.0: phút Substack tính như phiên đọc
  const st = computeStats({
    sessions: all, progress: S.progress, books: S.books, articles: S.articles, paper: S.paper, period: S.statsPeriod,
  });
  // Đang đọc: gom theo bộ, mới nhất ở trên.
  const reading = S.books
    .filter((b) => S.progress[b.id] && !isFinished(b.id))
    .sort((a, b) => S.progress[b.id].updatedAt - S.progress[a.id].updatedAt);
  const seen = new Set();
  const rows = [];
  for (const b of reading) {
    const x = info(b);
    const key = x.series ? `s:${b.genre}/${x.series}` : `b:${b.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (x.series) {
      const vols = S.books.map(info).filter((o) => o.series === x.series && o.genre === b.genre).sort((m, n) => m.vol - n.vol);
      const done = vols.filter((v) => isFinished(v.id)).length;
      rows.push(`<div class="gbar"><div class="gbar-head"><span>${esc(x.series)}</span><span class="muted tnum">${done} / ${vols.length} tập</span></div>
        <div class="segs" style="grid-template-columns:repeat(${vols.length},minmax(0,1fr))">${vols.map((v) => `<i class="${isFinished(v.id) ? 'done' : S.progress[v.id] ? 'cur' : ''}" title="Tập ${v.vol}"></i>`).join('')}</div></div>`);
    } else {
      const p = S.progress[b.id];
      const pct = pctOf(p);
      rows.push(`<div class="gbar"><div class="gbar-head"><span>${esc(x.title)}</span><span class="muted tnum">${pct}%</span></div>${bar(pct)}</div>`);
    }
    if (rows.length >= 6) break;
  }
  for (const pb of activePaper(S.paper).filter((x) => x.status === 'reading').sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0))) {
    if (rows.length >= 8) break;
    const pct = paperPct(pb);
    rows.push(`<div class="gbar"><div class="gbar-head"><span>${esc(paperTitle(pb))} <span class="pill">Sách giấy</span></span><span class="muted tnum">${pct}%</span></div>${bar(pct)}</div>`);
  }
  const cb = continueBook();
  const cont = cb ? { href: `#/read/${encodeURIComponent(cb.id)}`, title: displayTitle(cb) } : null;
  app.innerHTML = `<div class="page wide">${renderStatsHtml(st, { readingRows: rows.join(''), cont, dna: dnaHtml(computeDna({ sessions: all, progress: S.progress, paper: S.paper, range: st.r }), { week: 'tuần này', month: 'tháng này', year: 'năm nay' }[S.statsPeriod]) })}${nav('stats')}</div>`;
}

// ---------------- Màn Cài đặt ----------------
// Tóm tắt nhóm Giao diện khi đang thu gọn: Nền · Màu · Font · Hình nền.
function refreshUiSummary() {
  const el = app.querySelector('details.grp[data-grp="ui"] .grp-head .muted');
  if (el) el.textContent = uiSummary();
}

function uiSummary() {
  const TH = { system: 'Theo máy', light: 'Sáng', sepia: 'Kem', mist: 'Xám xanh', dark: 'Tối' };
  const acc = ACCENTS.find(([v]) => v === (window.accentPref?.() || 'aqua'))?.[1] || 'Aqua Splash';
  return [`Nền ${TH[window.themePref?.() || 'system'] || 'Theo máy'}`, acc, FONTS[fontPref()]?.label || 'Có chân', hasWall() ? 'Có hình nền' : 'Không hình nền'].join(' · ');
}

async function renderSettings() {
  const [usage, last] = await Promise.all([storageUsage(), lastSyncAt()]);
  const localBooks = S.books.filter((b) => S.local.has(b.id));
  const localSize = localBooks.reduce((a, b) => a + b.size, 0);
  const signed = await auth.everSignedIn();
  app.innerHTML = `
    <div class="page">
      <header class="top"><div class="top-left"><a class="icon-btn" href="#/" aria-label="Về thư viện">${icon('back')}</a><h1>Cài đặt</h1></div></header>
      <main class="main">
        <details class="grp card" data-grp="ui"${S.grpOpen.has('ui') ? ' open' : ''}>
          <summary><span class="grp-head"><strong>Giao diện &amp; trải nghiệm</strong><span class="muted sm">${esc(uiSummary())}</span></span>${icon('chevron', 20)}</summary>
          <div class="grp-body">
        <section class="card form">
          ${themeSegHtml()}
          <p class="muted xs">Riêng từng máy. Kem dịu mắt khi đọc lâu; Xám xanh giảm chói khi đọc ban ngày; Theo máy chỉ đổi giữa Sáng và Tối. Trang PDF sách chữ đổi theo màu nền (Tối thì đảo màu); truyện tranh giữ nguyên màu.</p>
        </section>
        <section class="card form" aria-label="Màu chủ đạo">
          <p><strong>Màu chủ đạo</strong></p>
          <div class="acc-grid" role="radiogroup" aria-label="Màu chủ đạo">${ACCENTS.map(([v, l, d]) => `<button type="button" role="radio" class="acc-opt" data-action="accent-set" data-v="${v}" data-acc="${v}" aria-checked="${(window.accentPref?.() || 'aqua') === v}"><span class="acc-cup" aria-hidden="true"><i></i></span><span class="acc-name">${l}</span><span class="muted xs">${d}</span></button>`).join('')}</div>
          <p class="muted xs">Chỉ tô phần tiến độ: mực nước, thanh tiến độ, tab đang chọn. Cảnh báo giữ màu riêng. Riêng từng máy.</p>
        </section>
        <section class="card form" aria-label="Font chữ">
          <p><strong>Font chữ</strong></p>
          <div class="font-list" role="radiogroup" aria-label="Font chữ">${FONT_KEYS.map((k) => `<button type="button" role="radio" class="font-opt" data-action="font-set" data-v="${k}" aria-checked="${fontPref() === k}" style="font-family:${FONTS[k].stack.replace(/"/g, "'")}"><span class="font-name">${FONTS[k].label}</span><span class="font-sample">Đọc sách mỗi ngày – Ấn tượng, dữ dội</span></button>`).join('')}</div>
          <p class="muted xs">Đổi cả màn ngoài lẫn trang sách EPUB, MOBI, PRC. PDF giữ font trong file. Literata, Be Vietnam Pro, Bitter có sẵn trong app, đọc được offline. Riêng từng máy.</p>
        </section>
        <section class="card form" aria-label="Hình nền">
          <p><strong>Hình nền</strong></p>
          ${hasWall() ? `<img class="wall-thumb" src="${wallUrl()}" alt="Hình nền đang dùng">
          <div class="seg" role="group" aria-label="Độ rõ hình"><span class="seg-label">Độ rõ</span>${WALL_LEVELS.map(([v, l]) => `<button type="button" data-action="wall-level" data-v="${v}" aria-pressed="${wallLevel() === v}">${l}</button>`).join('')}</div>` : ''}
          <div class="inline-btns"><label class="btn ghost">${icon('plus', 18)}${hasWall() ? 'Đổi ảnh' : 'Chọn ảnh'}<input type="file" accept="image/*" class="visually-hidden" data-wall-file></label>
          ${hasWall() ? '<button type="button" class="btn ghost" data-action="wall-clear">Bỏ hình nền</button>' : ''}</div>
          <p class="muted xs">Chỉ hiện ở Thư viện, Ghi chép, Thống kê và Cài đặt; khi đọc sách vẫn dùng nền màu ở trên. Riêng từng máy.</p>
        </section>
          </div>
        </details>
        <details class="grp card" data-grp="app"${S.grpOpen.has('app') ? ' open' : ''}>
          <summary><span class="grp-head"><strong>Cài đặt</strong><span class="muted sm">Nghe sách · Nhật ký cho Claude · Thư mục Drive · Gemini · Tải offline · Bộ nhớ · Đồng bộ · Tài khoản</span></span>${icon('chevron', 20)}</summary>
          <div class="grp-body">
        <section class="card form" aria-label="Nghe sách">
          <p><strong>Nghe sách</strong></p>
          <div class="seg tts-engine" role="radiogroup" aria-label="Giọng đọc">
            <button type="button" role="radio" data-action="tts-engine" data-v="cloud">Giọng Google</button>
            <button type="button" role="radio" data-action="tts-engine" data-v="device">Giọng của máy</button>
          </div>
          <p class="muted xs tts-engine-note"></p>
          <div class="tts-cloud">
            <label for="tts-key">API key giọng Google (Cloud Text-to-Speech)</label>
            <div class="inline"><input id="tts-key" type="password" placeholder="AIza…" autocomplete="off" spellcheck="false"><button type="button" class="btn" data-action="save-tts-key">Lưu & thử</button></div>
            <label for="gtts-vi">Giọng Google tiếng Việt</label>
            <select id="gtts-vi" class="gtts-voice" data-lang="vi"><option>Nhập API key để tải danh sách giọng</option></select>
            <label for="gtts-en">Giọng Google tiếng Anh</label>
            <select id="gtts-en" class="gtts-voice" data-lang="en"><option>Nhập API key để tải danh sách giọng</option></select>
            <div class="inline-btns"><button type="button" class="btn ghost" data-action="gtts-test" data-lang="vi">Nghe thử tiếng Việt</button><button type="button" class="btn ghost" data-action="gtts-test" data-lang="en">Nghe thử tiếng Anh</button></div>
            <p class="tts-usage tnum"></p>
            <label class="switch-row tts-over" hidden><span><strong>Cho dùng tiếp tháng này</strong><br><span class="muted xs">Đã hết 4 triệu ký tự miễn phí. Bật thì Google tính phí 4 USD cho mỗi 1 triệu ký tự (giọng WaveNet).</span></span><input type="checkbox" data-action="tts-over"></label>
            <p class="muted xs">Giọng Google đọc được khi tắt màn hình và khoá máy, có nút phát/dừng trên màn hình khoá. Chữ trong sách được gửi lên Google để đổi thành âm thanh. Mất mạng thì tự chuyển sang giọng của máy.</p>
          </div>
          <p class="muted xs" style="margin-top:12px"><strong>Giọng của máy</strong> (dùng khi chọn “Giọng của máy” hoặc khi mất mạng)</p>
          <label for="tts-vi">Giọng tiếng Việt</label>
          <select id="tts-vi" class="tts-voice" data-lang="vi"><option>Đang tải danh sách giọng…</option></select>
          <label for="tts-en">Giọng tiếng Anh</label>
          <select id="tts-en" class="tts-voice" data-lang="en"><option>Đang tải danh sách giọng…</option></select>
          <p class="muted xs tts-voice-note" hidden></p>
          <div class="inline-btns"><button type="button" class="btn ghost" data-action="tts-test" data-lang="vi">Nghe thử tiếng Việt</button><button type="button" class="btn ghost" data-action="tts-test" data-lang="en">Nghe thử tiếng Anh</button></div>
          <p class="muted xs">Giọng của máy lưu riêng từng máy và cần bật màn hình trong lúc nghe. Tốc độ chỉnh ngay trên thanh nghe khi đọc sách. Chỉ dùng cho sách chữ (PDF có chữ, EPUB/MOBI), không dùng cho truyện tranh và PDF scan.</p>
        </section>
        <section class="card form readlog" aria-label="Nhật ký đọc cho Claude Duet">
          <label class="switch-row"><span><strong>Nhật ký đọc cho Claude Duet</strong><br><span class="muted xs">Tự ghi bài đã đọc, đoạn hay và gu đọc vào file <span class="tnum">${esc(FOLDER_NAME)}/${esc(LOG_NAME)}</span> trên Drive mỗi khi có thay đổi.</span></span><input type="checkbox" data-action="readlog-auto"></label>
          <p class="muted sm readlog-status">Đang kiểm tra…</p>
          <div class="inline-btns"><button type="button" class="btn ghost" data-action="readlog-now">Ghi ngay</button><button type="button" class="btn ghost" data-action="readlog-copy">Copy nhật ký</button><button type="button" class="btn" data-action="readlog-grant" hidden>Cấp quyền</button><a class="btn ghost readlog-open" target="_blank" rel="noopener" hidden>Mở file trên Drive</a></div>
          <p class="muted xs">Chỉ có bài viết và podcast, không có sách. App dùng quyền drive.file: chỉ chạm vào file do app tạo, không đọc/sửa file khác. “Copy nhật ký” để dán tay khi chưa ghi được lên Drive.</p>
        </section>
        <section class="card form">
          <label for="root">Thư mục sách trên Google Drive</label>
          <div class="inline"><input id="root" type="text" value="${esc(S.settings.rootFolder)}" autocomplete="off"><button type="button" class="btn" data-action="save-root">Lưu & quét lại</button></div>
          <p class="muted xs">Mỗi thư mục con là một thể loại, ví dụ “${esc(S.settings.rootFolder)}/Truyện tranh”.</p>
        </section>
        <section class="card form">
          <label for="gem-key">Gemini API key (đọc ảnh bìa sách giấy)</label>
          <div class="inline"><input id="gem-key" type="password" value="${esc(S.settings.geminiKey || '')}" placeholder="AIza…" autocomplete="off" spellcheck="false"><button type="button" class="btn" data-action="save-gem">Lưu & thử</button></div>
          <p class="muted xs">Key chỉ lưu trên máy này và trong thư mục ẩn trên Google Drive của bạn (để máy khác tự có), không nằm trong mã nguồn app.</p>
        </section>
        <section class="card form">
          <label class="switch-row"><span><strong>Cho phép tải offline bằng 4G</strong><br><span class="muted xs">Tắt: dùng 4G thì app hỏi trước khi tải. Wi-Fi luôn tự tải.</span></span><input type="checkbox" data-setting="allowCellular" ${S.settings.allowCellular ? 'checked' : ''}></label>
          ${S.settings.cellularSeries.length ? `<p class="xs muted">Các bộ luôn được tải bằng 4G:</p><ul class="chips">${S.settings.cellularSeries.map((s) => `<li><span>${esc(s)}</span><button type="button" class="icon-btn sm" data-action="unallow" data-series="${esc(s)}" aria-label="Bỏ ${esc(s)}">×</button></li>`).join('')}</ul>` : ''}
          <p class="xs muted">Mạng hiện tại: <strong>${{ wifi: 'Wi-Fi', cellular: 'Dữ liệu di động', offline: 'Offline' }[netType()]}</strong></p>
        </section>
        <section class="card form">
          <p><strong>Bộ nhớ offline</strong></p>
          <p class="muted sm tnum">${localBooks.length} cuốn · ${fmtMB(localSize)}${usage?.quota ? ` · máy còn trống khoảng ${fmtMB(usage.quota - usage.usage)}` : ''}</p>
          <button type="button" class="btn ghost" data-action="clear-local" ${localBooks.length ? '' : 'disabled'}>Xoá tất cả bản offline</button>
        </section>
        <section class="card form">
          <p><strong>Đồng bộ giữa các máy</strong></p>
          <p class="muted sm">${last ? `Lần cuối: ${fmtTime(last)}` : 'Chưa đồng bộ'}</p>
          <button type="button" class="btn ghost" data-action="sync">Đồng bộ ngay</button>
        </section>
        <section class="card form">
          <p><strong>Tài khoản Google</strong></p>
          ${signed ? '<button type="button" class="btn ghost" data-action="signout">Đăng xuất</button>' : '<button type="button" class="btn" data-action="signin">Đăng nhập Google</button>'}
        </section>
          </div>
        </details>
        <p class="muted xs center">Đọc sách · phiên bản ${CONFIG.version}</p>
      </main>
    </div>`;
  // Nhóm thu gọn mặc định; nhớ nhóm đang mở trong phiên (đổi hình nền… vẽ lại màn không bị gập lại).
  app.querySelectorAll('details.grp').forEach((d) => d.addEventListener('toggle', () => { if (d.open) S.grpOpen.add(d.dataset.grp); else S.grpOpen.delete(d.dataset.grp); }));
  markThemeSeg(app);
  fillVoiceSelects();
  fillCloudSettings();
  fillReadlog();
}

// Phần Nhật ký đọc cho Claude Duet: công tắc tự ghi, lần ghi cuối, lỗi thiếu quyền.
async function fillReadlog() {
  const box = app.querySelector('.readlog');
  if (!box) return;
  const [m, on] = await Promise.all([readlogMeta(), autoOn()]);
  box.querySelector('[data-action="readlog-auto"]').checked = on;
  const scope = m.error === 'scope';
  const st = box.querySelector('.readlog-status');
  st.textContent = scope ? 'Chưa ghi được: app cần thêm quyền ghi file nhật ký. Bấm “Cấp quyền” (chỉ cần một lần).'
    : m.error === 'other' && (m.errorAt || 0) > (m.at || 0) ? `Lần ghi gần nhất lỗi (${fmtTime(m.errorAt)}), app sẽ thử lại ở lần đồng bộ sau.`
    : m.at ? `Đã ghi lúc ${fmtTime(m.at)}` : 'Chưa ghi lần nào.';
  box.querySelector('[data-action="readlog-grant"]').hidden = !scope;
  const a = box.querySelector('.readlog-open');
  a.hidden = !m.link;
  if (m.link) a.href = m.link;
}

// Phần giọng Google trong Cài đặt: chọn bộ đọc, key, danh sách giọng, số ký tự đã dùng.
async function fillCloudSettings({ reloadVoices = true } = {}) {
  const box = app.querySelector('.tts-cloud');
  if (!box) return;
  const key = (await getPref('ttsKey')) || '';
  const engine = (await getPref('ttsEngine')) || 'cloud';
  app.querySelectorAll('.tts-engine [data-v]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === engine)));
  const note = app.querySelector('.tts-engine-note');
  note.textContent = engine === 'cloud'
    ? (key ? 'Đang dùng giọng Google: tắt màn hình vẫn nghe.' : 'Cần API key giọng Google (xem hướng dẫn trong tài liệu dự án). Chưa có key thì app dùng giọng của máy.')
    : 'Đang dùng giọng của máy: cần bật màn hình trong lúc nghe.';
  box.hidden = engine !== 'cloud';
  const inp = app.querySelector('#tts-key');
  if (inp && document.activeElement !== inp) inp.value = key;
  const used = await cloudUsage();
  const allow = (await getPref('ttsAllowOver')) === monthKey();
  app.querySelector('.tts-usage').innerHTML = `<span class="big tnum">${fmtChars(used)}</span> <span class="muted xs">/ 4 triệu ký tự miễn phí tháng ${new Date().getMonth() + 1} (cộng mọi máy)</span>`;
  const over = app.querySelector('.tts-over');
  over.hidden = used < FREE_CHARS;
  over.querySelector('input').checked = allow;
  if (!reloadVoices || !key) return;
  for (const el of app.querySelectorAll('.gtts-voice')) {
    const lang = el.dataset.lang;
    const prefKey = lang === 'vi' ? 'ttsVoiceVi' : 'ttsVoiceEn';
    try {
      const vs = await listVoices(key, lang);
      const cur = (await getPref(prefKey)) || DEFAULT_VOICE[lang];
      el.innerHTML = vs.map((v) => `<option value="${esc(v.name)}"${v.name === cur ? ' selected' : ''}>${esc(voiceLabel(v))}</option>`).join('') || '<option value="">Không có giọng</option>';
      el.disabled = !vs.length;
      el.onchange = () => setPref(prefKey, el.value);
    } catch (err) {
      el.innerHTML = `<option value="">${esc(err.kind === 'auth' ? 'Key bị từ chối' : 'Chưa tải được danh sách giọng')}</option>`;
      el.disabled = true;
    }
  }
}

// Danh sách giọng của máy cho từng ngôn ngữ; chọn xong lưu ngay (riêng máy này).
async function fillVoiceSelects() {
  const note = app.querySelector('.tts-voice-note');
  if (!ttsSupported()) {
    app.querySelectorAll('.tts-voice').forEach((el) => { el.innerHTML = '<option>Không hỗ trợ</option>'; el.disabled = true; });
    if (note) note.textContent = 'Trình duyệt này không hỗ trợ đọc to.';
    return;
  }
  const list = await getVoices();
  const missing = [];
  app.querySelectorAll('.tts-voice').forEach((el) => {
    const lang = el.dataset.lang;
    const vs = voicesFor(lang, list);
    const cur = pickVoice(lang, list);
    if (!vs.length) missing.push(langLabel(lang));
    el.innerHTML = vs.length
      ? vs.map((v) => `<option value="${esc(v.voiceURI)}"${cur && v.voiceURI === cur.voiceURI ? ' selected' : ''}>${esc(v.name)}${v.localService ? '' : ' (cần mạng)'}</option>`).join('')
      : '<option value="">Máy chưa có giọng này</option>';
    el.disabled = !vs.length;
    el.onchange = () => saveVoice(lang, el.value);
  });
  if (note) {
    note.textContent = missing.length ? `Máy chưa có giọng ${missing.join(', ')}. Tải thêm trong phần “Chuyển văn bản thành giọng nói” của Cài đặt Android, rồi mở lại màn này.` : '';
    note.hidden = !missing.length;
  }
}

async function saveSettings() {
  await db.set('kv', 'settings', S.settings);
}

// Dấu trang: các hàm truyền cho trình đọc (dùng chung PDF và sách dàn chữ).
function bookmarkHooks(id) {
  return {
    bookmarks: () => bookmarksOf(S.bookmarks, id),
    addBookmark: async (rec) => { await addBookmark({ ...rec, bookId: id }); S.bookmarks = await loadBookmarks(); },
    removeBookmarks: async (ids) => { await deleteBookmarks(ids); S.bookmarks = await loadBookmarks(); },
  };
}

// Nghe sách: tốc độ nhớ theo lần trước (đồng bộ giữa các máy); bật/tắt nghe báo cho phiên đọc.
async function listenHooks() {
  return {
    ttsRate: (await getPref('ttsRate')) || 1,
    onTtsRate: (v) => setPref('ttsRate', v),
    onListen: sessListen,
    ttsCloudConfig: cloudConfig,
    onTtsCloudUsage: addCloudUsage,
  };
}

// ---------- Giọng Google: cấu hình và đếm ký tự ----------
// Ký tự đã dùng trong tháng lưu riêng từng máy (pref "ttsUsage:<máy>") rồi cộng lại, để hai máy không ghi đè số của nhau.
const usageKey = () => `ttsUsage:${deviceName()}`;
async function cloudUsage() {
  const prefs = (await db.get('kv', 'prefs')) || {};
  const m = monthKey();
  let n = 0;
  for (const [k, v] of Object.entries(prefs)) if (k.startsWith('ttsUsage:') && v?.value?.month === m) n += v.value.chars || 0;
  return n;
}
async function cloudConfig() {
  const key = (await getPref('ttsKey')) || '';
  const engine = (await getPref('ttsEngine')) || 'cloud';
  if (!key || engine !== 'cloud') return null;
  const used = await cloudUsage();
  const allow = (await getPref('ttsAllowOver')) === monthKey();
  const blocked = used >= FREE_CHARS && !allow;
  return {
    key,
    voices: { vi: (await getPref('ttsVoiceVi')) || DEFAULT_VOICE.vi, en: (await getPref('ttsVoiceEn')) || DEFAULT_VOICE.en },
    blocked,
    blockMsg: 'Đã dùng hết 4 triệu ký tự miễn phí giọng Google tháng này',
  };
}
async function addCloudUsage(chars) {
  const m = monthKey();
  const before = await cloudUsage();
  const mine = await getPref(usageKey());
  const cur = mine?.month === m ? mine.chars || 0 : 0;
  await setPref(usageKey(), { month: m, chars: cur + chars });
  const after = before + chars;
  const allow = (await getPref('ttsAllowOver')) === m;
  if (before < WARN_CHARS && after >= WARN_CHARS && after < FREE_CHARS) toast(`Giọng Google: tháng này đã dùng ${fmtChars(after)} / 4 triệu ký tự miễn phí`);
  if (after >= FREE_CHARS && !allow) return { blocked: true, blockMsg: 'Đã dùng hết 4 triệu ký tự miễn phí giọng Google tháng này' };
  return { blocked: false };
}
const fmtChars = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2).replace('.', ',')} triệu` : Math.round(n).toLocaleString('vi-VN'));

export { renderStats, refreshUiSummary, uiSummary, renderSettings, fillCloudSettings, fillReadlog, fillVoiceSelects, saveSettings, bookmarkHooks, listenHooks, usageKey, cloudUsage, cloudConfig, addCloudUsage, fmtChars };
