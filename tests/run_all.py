"""Bộ kiểm thử tự động của app Đọc sách (chạy trước khi đẩy code).

Cách chạy (từ thư mục gốc repo):  python3 tests/run_all.py
Cần: Python 3, Playwright (pip install playwright) và Google Chrome / Chromium.
Giọng đọc được giả lập (tests/fake_speech.js) vì Chrome không giao diện không có giọng thật.
"""
import functools, http.server, json, os, shutil, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TESTS = os.path.join(ROOT, 'tests')
PORT = 8799
BASE = f'http://127.0.0.1:{PORT}'

Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
FAKE_SPEECH = open(os.path.join(TESTS, 'fake_speech.js'), encoding='utf-8').read()
FAKE_DRIVE = open(os.path.join(TESTS, 'fake_drive.js'), encoding='utf-8').read()
FAKE_AUTH = "export async function getToken() { return 'test-token'; }\n"
fails = []
errs = []


def check(name, cond, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name, extra if not cond or extra else '')
    if not cond:
        fails.append(name)


def chrome_path():
    for p in ('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'):
        if os.path.exists(p):
            return p
    return shutil.which('google-chrome') or shutil.which('chromium')


def open_reader(ctx, kind):
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'{kind}: {e}'))
    pg.goto(f'{BASE}/tests/harness.html?k={kind}')
    pg.wait_for_function('window.ready === true', timeout=20000)
    pg.wait_for_timeout(800)
    return pg


def spoken(pg):
    return [s['text'] for s in pg.evaluate('window.__spoken')]


def last_spoken(pg):
    sp = pg.evaluate('window.__spoken')
    return sp[-1]['text'] if sp else ''


def select_pdf(pg, needle, start, end):
    pg.evaluate("""([needle, a, b]) => { const sp=[...document.querySelectorAll('.textLayer span')].find(s=>s.textContent.includes(needle));
      const t=sp.firstChild; const r=document.createRange(); r.setStart(t, Math.min(a, t.length)); r.setEnd(t, Math.min(b, t.length));
      const sel=getSelection(); sel.removeAllRanges(); sel.addRange(r); }""", [needle, start, end])
    pg.wait_for_timeout(500)


def test_pdf(ctx):
    pg = open_reader(ctx, 'pdf')
    # ---- Thao tác đọc cơ bản ----
    pg.evaluate("R.showChrome(60000)")
    pg.click('.rd-bm')
    pg.wait_for_timeout(200)
    check('PDF: dấu trang', pg.evaluate('marks.length') == 1 and pg.get_attribute('.rd-bm', 'aria-pressed') == 'true')
    pg.click('.rd-bm')
    pg.wait_for_timeout(200)
    check('PDF: bỏ dấu trang', pg.evaluate('marks.length') == 0)
    pg.evaluate("R.hideChrome()")
    box = pg.evaluate("(() => { const r = R.stage.getBoundingClientRect(); return [r.left + r.width * 0.9, r.top + r.height * 0.8]; })()")
    pg.mouse.click(box[0], box[1])
    pg.wait_for_timeout(60)
    check('PDF (A1): chạm cạnh phải lật trang ngay, không chờ', pg.evaluate('R.page') == 2, f"page={pg.evaluate('R.page')}")
    pg.evaluate('R.goTo(1)')
    pg.wait_for_timeout(500)
    select_pdf(pg, 'Gió thổi', 0, 8)
    pg.click('.rd-selbar [data-sel="highlight"]')
    pg.wait_for_timeout(200)
    check('PDF: highlight đoạn chọn', ['sel', 'highlight', 'Gió thổi'] in pg.evaluate('log'))

    # ---- Nghe sách: đọc liền từ đầu tới hết ----
    check('PDF: nút nghe hiện với sách chữ', pg.is_visible('.rd-tts-btn'))
    pg.evaluate("window.__dur = 400")
    pg.evaluate("document.querySelector('.rd-tts-btn').click()")
    pg.wait_for_timeout(250)
    check('PDF: thanh nghe hiện', pg.is_visible('.rd-tts'))
    check('PDF (A4): nút tai nghe báo đang nghe', pg.get_attribute('.rd-tts-btn', 'aria-pressed') == 'true')
    hl = pg.evaluate("CSS.highlights.has('tts') ? [...CSS.highlights.get('tts')][0].toString() : null")
    check('PDF: tô sáng câu đang đọc', bool(hl) and hl.startswith('Chương một'), repr(hl))
    pg.evaluate("window.__dur = 40")
    pg.wait_for_timeout(2500)
    sp = spoken(pg)
    check('PDF: bỏ tiêu đề đầu trang và số trang', not any('thử nghiệm' in s or s.strip() in ('1', '2', '3') for s in sp), json.dumps(sp, ensure_ascii=False))
    check('PDF: ghép câu bị cắt ngang qua trang', any('cắt ngang sang trang thứ hai' in s for s in sp))
    check('PDF: tự lật và đọc tới trang cuối', any('giấc mơ đẹp' in s for s in sp))
    check('PDF: không lặp câu', len(sp) == len(set(sp)))
    log = pg.evaluate('log')
    check('PDF: hết sách gọi onEnd', ['end'] in log)
    check('PDF: báo bật/tắt nghe cho phiên đọc', ['listen', True] in log and ['listen', False] in log)
    raw = pg.evaluate('window.__spoken')
    check('PDF: tốc độ nhớ từ lần trước (1,2×)', all(abs(s['rate'] - 1.2) < 1e-9 for s in raw))
    check('PDF: giọng tiếng Việt', all(s['voice'] == 'vi1' and s['lang'] == 'vi-VN' for s in raw))

    # ---- Điều khiển ----
    pg.evaluate("window.__spoken = []; window.__dur = 100000; R.goTo(1)")
    pg.wait_for_timeout(600)
    pg.click('.rd-tts [data-tts="play"]')
    pg.wait_for_timeout(300)
    pg.click('.rd-tts [data-tts="rate"]')
    pg.click('.rd-tts [data-tts="faster"]')
    pg.wait_for_timeout(200)
    raw = pg.evaluate('window.__spoken')
    check('PDF: đổi tốc độ thì đọc lại câu hiện tại', abs(raw[-1]['rate'] - 1.3) < 1e-9 and raw[-1]['text'] == raw[0]['text'])
    check('PDF: lưu tốc độ mới', ['rate', 1.3] in pg.evaluate('log'))
    pg.click('.rd-tts [data-tts="fwd"]')
    pg.wait_for_timeout(200)
    check('PDF: tiến 1 câu', last_spoken(pg).startswith('Mặt trời'), last_spoken(pg))
    pg.click('.rd-tts [data-tts="back"]')
    pg.wait_for_timeout(200)
    check('PDF: lùi 1 câu', last_spoken(pg).startswith('Chương một'))
    pos = pg.evaluate("""(() => { const sp=[...document.querySelectorAll('.textLayer span')].find(s=>s.textContent.includes('Gió thổi'));
        const r=sp.getBoundingClientRect(); return [r.left + r.width*0.6, r.top + r.height/2]; })()""")
    pg.mouse.click(pos[0], pos[1])
    pg.wait_for_timeout(400)
    check('PDF: chạm vào câu thì đọc từ câu đó', last_spoken(pg).startswith('Gió thổi'), last_spoken(pg))
    pg.evaluate('R.next()')
    pg.wait_for_timeout(900)
    check('PDF: tự lật trang thì đọc từ đầu trang mới', last_spoken(pg).startswith('sang trang thứ hai'), last_spoken(pg))
    pg.evaluate('R.goTo(1)')
    pg.wait_for_timeout(900)
    select_pdf(pg, 'Cậu bé', 7, 18)
    check('PDF: thanh chọn chữ có nút Nghe', pg.is_visible('.rd-selbar [data-sel="listen"]'))
    pg.click('.rd-selbar [data-sel="listen"]')
    pg.wait_for_timeout(500)
    check('PDF: bấm Nghe thì đọc từ đầu câu đã chọn', last_spoken(pg).startswith('Cậu bé'), last_spoken(pg))
    check('PDF: bỏ vùng chọn sau khi bấm Nghe', pg.evaluate('getSelection().isCollapsed'))
    pg.click('.rd-tts [data-tts="timer"]')
    pg.wait_for_timeout(200)
    check('PDF: PDF không mục lục thì khoá "Hết chương"', pg.is_disabled('dialog.tts-timer [data-v="chapter"]'))
    pg.click('dialog.tts-timer [data-v="15"]')
    pg.wait_for_timeout(200)
    check('PDF: hiện số phút hẹn giờ', '15' in pg.inner_text('.rd-tts [data-tts="timer"]'))
    pg.evaluate("R.tts.timer.until = Date.now() - 1; window.speechSynthesis.cancel(); R.tts.afterSentence()")
    pg.wait_for_timeout(200)
    check('PDF: hết giờ thì dừng', pg.evaluate('R.tts.playing') is False)
    pg.click('.rd-tts [data-tts="close"]')
    pg.wait_for_timeout(200)
    check('PDF: tắt thanh nghe', not pg.is_visible('.rd-tts') and not pg.evaluate("CSS.highlights.has('tts')"))
    check('PDF (A4): nút tai nghe về trạng thái thường', pg.get_attribute('.rd-tts-btn', 'aria-pressed') == 'false')
    pg.evaluate("R.setOption('kind','manga')")
    pg.wait_for_timeout(300)
    check('PDF: chế độ truyện tranh ẩn nút nghe', not pg.is_visible('.rd-tts-btn'))
    pg.close()


def test_epub(ctx):
    pe = open_reader(ctx, 'epub')
    pe.evaluate("window.__dur = 60")
    pe.evaluate("document.querySelector('.rd-tts-btn').click()")
    pe.wait_for_timeout(2500)
    sp = spoken(pe)
    check('EPUB: đọc tiêu đề và đoạn chương 1', sp[:2] == ['Chương 1', 'Câu thứ nhất của chương một.'], json.dumps(sp, ensure_ascii=False))
    check('EPUB: câu có chữ nghiêng liền mạch', 'Câu thứ hai có chữ nghiêng ở giữa.' in sp)
    check('EPUB: tách câu theo ! và ?', 'Đoạn hai bắt đầu ở đây!' in sp and 'Có thật không?' in sp)
    check('EPUB: tự sang chương sau', 'Chương hai chỉ có một câu.' in sp)
    check('EPUB: hết sách gọi onEnd', ['end'] in pe.evaluate('log'))
    pe.evaluate("window.__spoken = []; window.__dur = 100000; R.view.goTo(0)")
    pe.wait_for_timeout(800)
    pe.click('.rd-tts [data-tts="play"]')
    pe.wait_for_timeout(400)
    hl = pe.evaluate("(() => { const d = R.ttsContents().doc; const h = d.defaultView.CSS.highlights.get('tts'); return h ? [...h][0].toString() : null; })()")
    check('EPUB: tô sáng câu trong trang sách', hl == 'Chương 1', repr(hl))
    pos = pe.evaluate("""(() => { const d=R.ttsContents().doc; const p=[...d.querySelectorAll('p')][1];
        const fr=d.defaultView.frameElement.getBoundingClientRect(); const W=window.innerWidth;
        for (let i=0;i<p.firstChild.length-1;i++){ const r=d.createRange(); r.setStart(p.firstChild,i); r.setEnd(p.firstChild,i+1); const rc=r.getBoundingClientRect(); const x=fr.left+rc.left+rc.width/2;
          if (x/W>0.35 && x/W<0.65 && i<22) return [x, fr.top+rc.top+rc.height/2]; } return null; })()""")
    pe.mouse.click(pos[0], pos[1])
    pe.wait_for_timeout(500)
    check('EPUB: chạm vào câu thì đọc từ câu đó', last_spoken(pe) == 'Đoạn hai bắt đầu ở đây!', last_spoken(pe))
    pe.click('.rd-tts [data-tts="timer"]')
    pe.wait_for_timeout(200)
    pe.click('dialog.tts-timer [data-v="chapter"]')
    pe.wait_for_timeout(200)
    pe.evaluate("window.__dur = 50; window.speechSynthesis.cancel(); R.tts.afterSentence()")
    pe.wait_for_timeout(1500)
    sp = spoken(pe)
    check('EPUB: hẹn "hết chương" thì dừng trước chương 2', 'Chương 2' not in sp and pe.evaluate('R.tts.playing') is False)
    pe.click('.rd-tts [data-tts="close"]')
    pe.evaluate("R.view.goTo(0)")
    pe.wait_for_timeout(800)
    pe.evaluate("""(() => { window.__spoken = []; window.__dur = 100000; const d=R.ttsContents().doc; const p=[...d.querySelectorAll('p')][0];
      const t=p.firstChild; const r=d.createRange(); r.setStart(t, 31); r.setEnd(t, 38); const sel=d.getSelection(); sel.removeAllRanges(); sel.addRange(r); })()""")
    pe.wait_for_timeout(600)
    check('EPUB: thanh chọn chữ có nút Nghe', pe.is_visible('.rd-selbar [data-sel="listen"]'))
    pe.click('.rd-selbar [data-sel="listen"]')
    pe.wait_for_timeout(600)
    check('EPUB: bấm Nghe thì đọc từ đầu câu đã chọn', last_spoken(pe) == 'Câu thứ hai có chữ nghiêng ở giữa.', last_spoken(pe))
    pe.click('.rd-tts [data-tts="close"]')
    pe.evaluate("""(() => { const d=R.ttsContents().doc; const p=[...d.querySelectorAll('p')][0];
      const t=p.firstChild; const r=d.createRange(); r.setStart(t, 0); r.setEnd(t, 12); const sel=d.getSelection(); sel.removeAllRanges(); sel.addRange(r); })()""")
    pe.wait_for_timeout(600)
    pe.click('.rd-selbar [data-sel="highlight"]')
    pe.wait_for_timeout(200)
    check('EPUB: highlight đoạn chọn', ['sel', 'highlight', 'Câu thứ nhất'] in pe.evaluate('log'))
    pe.evaluate("R.showChrome(60000)")
    pe.click('.rd-bm')
    pe.wait_for_timeout(200)
    check('EPUB: dấu trang', pe.evaluate('marks.length') == 1 and pe.evaluate('!!marks[0].cfi'))
    pe.close()


def test_settings(ctx):
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'settings: {e}'))
    pg.goto(f'{BASE}/index.html#/settings')
    pg.wait_for_timeout(2500)
    check('Cài đặt: danh sách giọng Việt', pg.query_selector('#tts-vi') is not None and 'Giọng Việt' in pg.inner_text('#tts-vi'))
    pg.click('[data-action="tts-test"][data-lang="vi"]')
    pg.wait_for_timeout(300)
    check('Cài đặt: nghe thử', len(pg.evaluate('window.__spoken')) == 1)
    pg.close()


def test_library(ctx):
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'library: {e}'))
    pg.goto(f'{BASE}/index.html#/settings')
    pg.wait_for_timeout(1500)
    pg.evaluate("""import('/js/db.js').then(({ db }) => db.set('kv', 'library', { scannedAt: Date.now(),
      books: [{ id: 'b1', name: 'Sach A.pdf', genre: 'Văn học', size: 2000000 }, { id: 'b2', name: 'Bo X-V1.pdf', genre: 'Truyện tranh', size: 3000000 }] }))""")
    pg.goto(f'{BASE}/index.html#/')
    pg.reload()
    pg.wait_for_timeout(2000)
    slots = pg.evaluate("[...document.querySelectorAll('[data-dl]')].map((e) => e.dataset.dl + '=' + e.textContent.trim())")
    check('Thư viện (A3): huy hiệu tải nằm trong khung cập nhật tại chỗ', len(slots) == 2 and all('Tải' in x for x in slots), str(slots))
    pg.close()


def test_sync(b):
    ctx = b.new_context()
    ctx.route('**/js/drive.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body=FAKE_DRIVE))
    ctx.route('**/js/auth.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body=FAKE_AUTH))
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'sync: {e}'))
    pg.goto(f'{BASE}/tests/sync.html')
    pg.wait_for_function('window.ready === true', timeout=10000)
    R = lambda: pg.evaluate('({ d: __remote.downloads, w: __remote.writes })')
    pg.evaluate("db.set('progress', 'b1', { page: 3, total: 10, updatedAt: 1000 })")
    pg.evaluate('syncNow()')
    check('Đồng bộ: lần đầu tạo file trên Drive', R()['w'] == 1 and pg.evaluate("__remote.file.data.progress.b1.page") == 3)
    r0 = R()
    pg.evaluate('syncNow()')
    r1 = R()
    check('Đồng bộ (B1): không có gì mới thì không tải, không ghi', r1 == r0, f'{r0} -> {r1}')
    pg.evaluate("db.set('progress', 'b1', { page: 5, total: 10, updatedAt: 2000 })")
    pg.evaluate('syncNow()')
    r2 = R()
    check('Đồng bộ (B1): sửa trên máy thì chỉ ghi lên, không tải về', r2['d'] == r1['d'] and r2['w'] == r1['w'] + 1 and pg.evaluate("__remote.file.data.progress.b1.page") == 5)
    pg.evaluate("remoteEdit((d) => { d.progress.b2 = { page: 7, total: 9, updatedAt: 3000 }; })")
    pg.evaluate('syncNow()')
    r3 = R()
    check('Đồng bộ: máy khác sửa thì tải về và gộp', r3['d'] == r2['d'] + 1 and pg.evaluate("db.get('progress', 'b2').then((x) => x && x.page)") == 7)
    pg.evaluate("db.clear('progress')")
    pg.evaluate('syncNow()')
    r4 = R()
    remote_ok = pg.evaluate("Object.keys(__remote.file.data.progress).sort().join(',')") == 'b1,b2'
    local_ok = pg.evaluate("db.get('progress', 'b1').then((x) => x && x.page)") == 5
    check('Đồng bộ (B1): dữ liệu máy bị xoá thì tải đủ về, không ghi đè mất dữ liệu', r4['d'] == r3['d'] + 1 and remote_ok and local_ok)
    ctx.close()


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=chrome_path(), args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx.add_init_script(FAKE_SPEECH)
    test_pdf(ctx)
    test_epub(ctx)
    test_settings(ctx)
    test_library(ctx)
    ctx.close()
    test_sync(b)
    b.close()
srv.shutdown()

check('Không có lỗi JavaScript', not errs, '\n'.join(errs[:5]))
print('\nKẾT QUẢ:', 'ĐẠT HẾT' if not fails else f'{len(fails)} lỗi: {fails}')
sys.exit(1 if fails else 0)
