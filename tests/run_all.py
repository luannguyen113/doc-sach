"""Bộ kiểm thử tự động của app Đọc sách (chạy trước khi đẩy code).

Cách chạy (từ thư mục gốc repo):  python3 tests/run_all.py
Cần: Python 3, Playwright (pip install playwright) và Google Chrome / Chromium. Không gọi Google thật: mọi yêu cầu tới Drive và giọng Google đều được trả lời giả.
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
# Cài đặt gom nhóm thu gọn (v1.20.0): trong kiểm thử luôn mở sẵn các nhóm để bấm được nút bên trong.
OPEN_GROUPS = "new MutationObserver(() => document.querySelectorAll('details.grp:not([data-t])').forEach((d) => { d.open = true; d.dataset.t = 1; })).observe(document, { childList: true, subtree: true });"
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


def open_reader(ctx, kind, extra=''):
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'{kind}: {e}'))
    pg.goto(f'{BASE}/tests/harness.html?k={kind}{extra}')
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


def test_cbz(ctx):
    pg = open_reader(ctx, 'cbz')
    color = "(() => { const c = document.querySelector('.rd-pg canvas'); const x = c.getContext('2d').getImageData(Math.floor(c.width/2), Math.floor(c.height/2), 1, 1).data; return [x[0], x[1], x[2]]; })()"
    check('CBZ: mở được, đếm đúng 12 trang ảnh (bỏ thư mục, ComicInfo.xml, rác __MACOSX)', pg.evaluate('R.total') == 12, f"total={pg.evaluate('R.total')}")
    c = pg.evaluate(color)
    check('CBZ: trang 1 (ảnh lưu thẳng) vẽ đúng ảnh', c[0] > 200 and c[1] < 60 and c[2] < 60, str(c))
    check('CBZ: chỉ đọc phần cần, không tải trọn file', pg.evaluate('bytesRead') < pg.evaluate('fileSize') * 0.6, f"{pg.evaluate('bytesRead')}/{pg.evaluate('fileSize')}")
    pg.evaluate('R.goTo(2)')
    pg.wait_for_timeout(600)
    c = pg.evaluate(color)
    check('CBZ: trang 2 (ảnh PNG nén deflate) vẽ đúng ảnh', c[1] > 100 and c[0] < 60 and c[2] < 60, str(c))
    pg.evaluate('R.goTo(10)')
    pg.wait_for_timeout(600)
    c = pg.evaluate(color)
    check('CBZ: xếp trang theo số tự nhiên (trang 10 là p10, không phải p2)', min(c) > 230, str(c))
    pg.evaluate("document.documentElement.dataset.theme = 'dark'")
    f = pg.evaluate("getComputedStyle(document.querySelector('.rd-pg canvas')).filter")
    check('CBZ: nền tối giữ nguyên màu ảnh, chỉ giảm sáng (không đảo màu)', 'invert' not in f and 'brightness' in f, f)
    pg.evaluate("delete document.documentElement.dataset.theme")
    check('CBZ: trang ảnh không có lớp chữ (như PDF scan)', pg.evaluate("document.querySelector('.rd-pg').dataset.notext === '1' && !document.querySelector('.textLayer')"))
    pg.close()
    pg = open_reader(ctx, 'cbz', '&kind=manga')
    check('CBZ: mở được ở chế độ truyện tranh', pg.evaluate('R.total') == 12 and pg.evaluate("Boolean(document.querySelector('.rd-pg canvas'))"))
    pg.close()

    pg = ctx.new_page()
    pg.goto(f'{BASE}/index.html')
    t = pg.evaluate("import('/js/ui.js').then((m) => [m.parseName('HBR Chien Luoc.cbz').title, m.parseName('Ninku-V3.CBZ').series])")
    check('CBZ: tên hiển thị bỏ đuôi .cbz', t == ['HBR Chien Luoc', 'Ninku'], str(t))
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
    # v1.23.0: không tự lật/trượt trang khi bôi chọn; nút "Cả câu" / "Cả đoạn"; phần chọn bằng tay cắt gọn trong trang.
    check('EPUB: tắt tự lật trang khi bôi chọn', pe.evaluate("R.view.renderer.hasAttribute('no-select-turn')"))
    sel_set = """(() => { const d=R.ttsContents().doc; const p=[...d.querySelectorAll('p')][0];
      const t=p.firstChild; const r=d.createRange(); r.setStart(t, 33); r.setEnd(t, 36); const sel=d.getSelection(); sel.removeAllRanges(); sel.addRange(r); })()"""
    pe.evaluate(sel_set)
    pe.wait_for_timeout(600)
    check('EPUB: thanh chọn chữ có nút Cả câu, Cả đoạn', pe.is_visible('.rd-selbar [data-grow="sentence"]') and pe.is_visible('.rd-selbar [data-grow="para"]'))
    pe.click('.rd-selbar [data-grow="sentence"]')
    pe.wait_for_timeout(400)
    got = pe.evaluate("R.ttsContents().doc.getSelection().toString()")
    check('EPUB: Cả câu chọn trọn câu (qua chữ nghiêng)', got == 'Câu thứ hai có chữ nghiêng ở giữa.', repr(got))
    check('EPUB: thanh vẫn hiện sau khi mở rộng', pe.is_visible('.rd-selbar [data-sel="highlight"]'))
    pe.click('.rd-selbar [data-sel="highlight"]')
    pe.wait_for_timeout(200)
    check('EPUB: highlight cả câu', ['sel', 'highlight', 'Câu thứ hai có chữ nghiêng ở giữa.'] in pe.evaluate('log'), json.dumps(pe.evaluate('log')[-2:], ensure_ascii=False))
    pe.evaluate(sel_set)
    pe.wait_for_timeout(600)
    pe.click('.rd-selbar [data-grow="para"]')
    pe.wait_for_timeout(400)
    got = pe.evaluate("R.ttsContents().doc.getSelection().toString()")
    check('EPUB: Cả đoạn chọn trọn đoạn', got == 'Câu thứ nhất của chương một. Câu thứ hai có chữ nghiêng ở giữa.', repr(got))
    pe.click('.rd-selbar [data-sel="copy"]')
    pe.wait_for_timeout(200)
    clip = pe.evaluate("""(() => { const d=R.ttsContents().doc; const ps=[...d.querySelectorAll('p')];
      const vis=d.createRange(); vis.setStart(ps[0].firstChild,0); vis.setEnd(ps[0].firstChild, 12); R.visRange=vis;
      const r=d.createRange(); r.setStart(ps[0].firstChild,0); r.setEnd(ps[1].firstChild, 5);
      const a=R.effSel({ doc:d, range:r, text:'x', grown:false }).text; const b=R.effSel({ doc:d, range:r, text:'x', grown:true }).text; return [a,b]; })()""")
    check('EPUB: chọn bằng tay thì cắt trong trang, Cả câu/Cả đoạn thì giữ trọn', clip == ['Câu thứ nhất', 'x'], repr(clip))
    pe.evaluate("R.showChrome(60000)")
    pe.click('.rd-bm')
    pe.wait_for_timeout(200)
    check('EPUB: dấu trang', pe.evaluate('marks.length') == 1 and pe.evaluate('!!marks[0].cfi'))
    pe.close()


def test_resume(ctx):
    """v1.24.0: Về chỗ đang đọc — logic, nút nổi, móc nhảy xa của 2 trình đọc."""
    pg = open_reader(ctx, 'pdf')
    r = pg.evaluate("""(async () => { const m = await import('/js/resume.js'); const out = {};
      const rp = new m.ReturnPoint(); const A = { page: 50, last: 50, total: 200 };
      out.start = rp.start('b', A); out.start2 = rp.start('b', { page: 9 });
      out.j1 = rp.decide('b', { page: 10, last: 10 }).save;            // tới chỗ highlight: không ghi đè
      out.j2 = rp.decide('b', { page: 11, last: 11 }).save;            // đọc tiếp vài trang: vẫn không ghi đè
      out.other = rp.decide('x', { page: 3, last: 3 }).save;           // sách khác: không liên quan
      out.big = rp.decide('b', { page: 60, last: 60 }).save;           // nhảy vọt qua chỗ cũ: chưa coi là đọc tới
      rp.decide('b', { page: 48, last: 48 });
      const c = rp.decide('b', { page: 50, last: 50 }); out.cross = c.save && c.cleared && !rp.active;   // lật dần qua chỗ cũ
      rp.start('b', A); const n = rp.decide('b', { page: 51, last: 51 }); out.near = n.save && n.cleared; // nhảy tới gần chỗ cũ
      rp.start('b', A); rp.decide('b', { page: 5 }); out.fin = rp.decide('b', { page: 200, finished: true }).save;
      out.noFin = rp.start('b', { page: 3, finished: true });
      const E = { page: 90, cfi: 'epubcfi(/6/4)', fraction: 0.30, chapter: 'Chương 3' };
      rp.clear(); rp.start('e', E); rp.decide('e', { page: 10, fraction: 0.05, cfi: 'x' });
      rp.decide('e', { page: 87, fraction: 0.29, cfi: 'y' }); out.ebefore = rp.active; rp.decide('e', { page: 89, fraction: 0.299, cfi: 'z' }); out.ecross = out.ebefore && !rp.active;
      out.label = [m.retLabel(E), m.retLabel(A)];
      return out; })()""")
    check('Về chỗ đang đọc: bắt đầu một lần, giữ chỗ cũ ban đầu', r['start'] and not r['start2'])
    check('Về chỗ đang đọc: xem lại / đọc thêm vài trang không ghi đè chỗ đang đọc', not r['j1'] and not r['j2'] and r['other'] and not r['big'])
    check('Về chỗ đang đọc: lật dần qua chỗ cũ thì tự bỏ nút', r['cross'], json.dumps(r))
    check('Về chỗ đang đọc: nhảy tới gần chỗ cũ thì không hiện nút', r['near'])
    check('Về chỗ đang đọc: đọc hết sách thì lưu, sách đã xong không nhớ', r['fin'] and not r['noFin'])
    check('Về chỗ đang đọc: sách dàn chữ lật dần qua chỗ cũ', r['ecross'])
    check('Về chỗ đang đọc: nhãn chương + % / số trang', r['label'] == ['Chương 3 · 30%', 'Trang 50'], json.dumps(r['label'], ensure_ascii=False))
    pg.evaluate("""(async () => { const m = await import('/js/resume.js'); window.__ret = [];
      m.mountPill(R.root, 'Trang 50', { onBack: () => __ret.push('back'), onKeep: () => __ret.push('keep') }); })()""")
    pg.wait_for_timeout(200)
    check('Về chỗ đang đọc: nút nổi hiện trong trình đọc', pg.is_visible('.ret-pill .ret-back') and 'Trang 50' in pg.inner_text('.ret-pill'))
    pg.screenshot(path='/tmp/ret_pill_pdf.png')
    pg.click('.ret-pill .ret-back'); pg.click('.ret-pill .ret-x')
    check('Về chỗ đang đọc: bấm quay về / Đọc tiếp từ đây', pg.evaluate('__ret') == ['back', 'keep'])
    pg.evaluate("R.showChrome(60000); log.length = 0; const s = R.slider; s.value = '3'; s.dispatchEvent(new Event('change'))")
    pg.wait_for_timeout(400)
    check('PDF: kéo thanh tiến độ báo nhảy xa', ['jump'] in pg.evaluate('log') and pg.evaluate('R.page') == 3)
    pg.evaluate("R.goToSaved({ page: 1 })")
    pg.wait_for_timeout(400)
    check('PDF: về chỗ đã lưu', pg.evaluate('R.page') == 1)
    pg.close()
    pe = open_reader(ctx, 'epub')
    cfi0 = pe.evaluate("R.loc.cfi")
    pe.evaluate("R.showChrome(60000); log.length = 0; const s = R.slider; s.value = '900'; s.dispatchEvent(new Event('change'))")
    pe.wait_for_timeout(800)
    check('EPUB: kéo thanh tiến độ báo nhảy xa', ['jump'] in pe.evaluate('log') and pe.evaluate('R.loc.chapter') == 'Chương 2')
    pe.evaluate(f"R.goToSaved({{ cfi: {json.dumps(cfi0)}, fraction: 0 }})")
    pe.wait_for_timeout(800)
    check('EPUB: về chỗ đã lưu', pe.evaluate('R.loc.cfi') == cfi0, str(pe.evaluate('R.loc.cfi')))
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


def test_theme(ctx):
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'theme: {e}'))
    pg.goto(f'{BASE}/index.html#/settings')
    pg.wait_for_timeout(2000)
    check('Nền: Cài đặt có đủ 5 lựa chọn', pg.evaluate("[...document.querySelectorAll('[data-theme-set]')].map(b=>b.dataset.themeSet).join(',')") == 'light,sepia,mist,dark,system')
    pg.click('[data-theme-set="sepia"]')
    bg = pg.evaluate("getComputedStyle(document.body).backgroundColor")
    check('Nền Kem: đổi nền app', pg.evaluate("document.documentElement.dataset.theme") == 'sepia' and bg == 'rgb(244, 236, 216)', bg)
    check('Nền Kem: nút được chọn', pg.get_attribute('[data-theme-set="sepia"]', 'aria-pressed') == 'true')
    check('Nền Kem: thanh trạng thái cùng màu', pg.evaluate("document.querySelector('meta[name=theme-color]').content") == '#F4ECD8')
    pg.reload(); pg.wait_for_timeout(1500)
    check('Nền Kem: giữ sau khi mở lại', pg.evaluate("document.documentElement.dataset.theme") == 'sepia')
    pg.click('[data-theme-set="mist"]')
    check('Nền Xám xanh: đổi nền app', pg.evaluate("getComputedStyle(document.body).backgroundColor") == 'rgb(234, 239, 243)')
    pg.evaluate("localStorage.setItem('theme', 'la')"); pg.reload(); pg.wait_for_timeout(1000)
    check('Nền: giá trị lạ thì về theo máy', pg.evaluate("document.documentElement.dataset.theme") in ('light', 'dark'))
    pg.evaluate("localStorage.setItem('theme', 'sepia')")
    pg.set_input_files('[data-wall-file]', os.path.join(TESTS, 'samples', 'wall.jpg'))
    pg.wait_for_timeout(800)
    w = pg.evaluate("(() => { const w=document.getElementById('wall'); return [!!w && !w.hidden, !!w && w.style.backgroundImage.includes('blob:'), getComputedStyle(document.body).backgroundColor]; })()")
    check('Hình nền: chọn ảnh thì hiện sau nội dung', w[0] and w[1] and w[2] == 'rgba(0, 0, 0, 0)', str(w))
    check('Hình nền: Cài đặt có ảnh xem trước và độ rõ', pg.is_visible('.wall-thumb') and pg.get_attribute('[data-action="wall-level"][data-v="mid"]', 'aria-pressed') == 'true')
    pg.click('[data-action="wall-level"][data-v="soft"]')
    op = pg.evaluate("getComputedStyle(document.getElementById('wall'), '::after').opacity")
    check('Hình nền: chỉnh độ rõ', op == '0.85', op)
    pg.screenshot(path='/tmp/wall_settings.png')
    pg.reload(); pg.wait_for_timeout(1500)
    check('Hình nền: giữ sau khi mở lại', pg.evaluate("!document.getElementById('wall').hidden && document.getElementById('wall').dataset.level === 'soft'"))
    pg.goto(f'{BASE}/index.html#/'); pg.wait_for_timeout(1200)
    pg.screenshot(path='/tmp/wall_lib.png')
    pg.goto(f'{BASE}/index.html#/settings'); pg.wait_for_timeout(1200)
    pg.click('[data-action="wall-clear"]'); pg.wait_for_timeout(400)
    check('Hình nền: bỏ hình nền', pg.evaluate("document.getElementById('wall').hidden") and not pg.is_visible('.wall-thumb'))
    pg.close()
    pr = open_reader(ctx, 'pdf')
    st = pr.evaluate("(() => { const p=document.querySelector('.rd-pg'); return [getComputedStyle(p).backgroundColor, getComputedStyle(p.querySelector('canvas')).mixBlendMode]; })()")
    check('Nền Kem: trang PDF sách chữ nhuộm màu giấy', st == ['rgb(244, 236, 216)', 'multiply'], str(st))
    pr.screenshot(path='/tmp/theme_pdf_sepia.png')
    pr.evaluate("window.setTheme('mist')"); pr.wait_for_timeout(300)
    pr.screenshot(path='/tmp/theme_pdf_mist.png')
    pr.close()
    pe = open_reader(ctx, 'epub')
    pe.evaluate("window.setTheme('sepia')"); pe.wait_for_timeout(500)
    col = pe.evaluate("getComputedStyle(R.ttsContents().doc.body).color")
    check('Nền Kem: chữ EPUB đổi theo nền', col == 'rgb(59, 47, 32)', col)
    pe.screenshot(path='/tmp/theme_epub_sepia.png')
    pe.evaluate("window.setTheme('system')")
    pe.close()


def test_library(ctx):
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'library: {e}'))
    pg.goto(f'{BASE}/index.html#/settings')
    pg.wait_for_timeout(1500)
    pg.evaluate("""import('/js/db.js').then(({ db }) => db.set('kv', 'library', { scannedAt: Date.now(),
      books: [{ id: 'b1', name: 'Sach A.pdf', genre: 'Văn học', size: 2000000 }, { id: 'b2', name: 'Bo X-V1.pdf', genre: 'Truyện tranh', size: 3000000 }] }))""")
    pg.evaluate("localStorage.setItem('libView', 'list')")
    pg.goto(f'{BASE}/index.html#/')
    pg.reload()
    pg.wait_for_timeout(2000)
    slots = pg.evaluate("[...document.querySelectorAll('[data-dl]')].map((e) => e.dataset.dl + '=' + e.textContent.trim())")
    check('Thư viện (A3): huy hiệu tải nằm trong khung cập nhật tại chỗ', len(slots) == 2 and all('Tải' in x for x in slots), str(slots))
    pg.close()

    # v1.21.0: Kệ sách + thanh thể loại
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'library2: {e}'))
    pg.goto(f'{BASE}/index.html#/'); pg.evaluate("localStorage.removeItem('libView')"); pg.reload(); pg.wait_for_timeout(1500)
    check('Thư viện: mặc định Kệ sách', pg.evaluate("document.querySelectorAll('.shelf-sec:not(.smart) .shelf-item').length") == 2 and pg.get_attribute('[data-action="lib-view"][data-v="shelf"]', 'aria-selected') == 'true')
    chips = pg.evaluate("[...document.querySelectorAll('.gchips button:not(.smart-chip)')].map(b => b.textContent.replace(/\\s+/g, ' ').trim())")
    check('Thư viện: thanh thể loại có Tất cả + từng thể loại kèm số', chips == ['Tất cả 2', 'Truyện tranh 1', 'Văn học 1'], str(chips))
    pg.screenshot(path='/tmp/v121_shelf.png', full_page=True)
    pg.click('[data-action="lib-view"][data-v="list"]'); pg.wait_for_timeout(300)
    check('Thư viện: đổi sang Danh sách và nhớ lựa chọn', pg.evaluate("document.querySelectorAll('.shelf-item').length === 0 && localStorage.getItem('libView') === 'list'"))
    pg.click('[data-action="lib-view"][data-v="shelf"]'); pg.wait_for_timeout(300)
    pg.click('[data-action="lib-seeall"][data-g="1"]'); pg.wait_for_timeout(300)
    check('Thư viện: Xem hết thì mở Danh sách', pg.evaluate("localStorage.getItem('libView')") == 'list' and pg.is_visible('#g-1'))
    pg.evaluate("localStorage.removeItem('libView')")
    pg.close()
    # v1.22.0: Sắp xếp kệ
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'shelfsort: {e}'))
    pg.goto(f'{BASE}/index.html#/'); pg.wait_for_timeout(1500)
    chips = lambda: pg.evaluate("[...document.querySelectorAll('.gchips [data-name]')].map(b => b.dataset.name)")
    check('Sắp xếp kệ: mặc định theo tên', chips() == ['Truyện tranh', 'Văn học'], str(chips()))
    pg.click('[data-action="shelf-sort"]'); pg.wait_for_timeout(200)
    check('Sắp xếp kệ: bảng có 3 chế độ, danh sách ẩn khi chưa chọn Tự sắp xếp', pg.evaluate("document.querySelectorAll('.ss-mode').length") == 3 and not pg.is_visible('.gl-list'))
    pg.click('.ss-mode[data-m="manual"]')
    pg.click('.gl-list [data-mv="-1"][data-i="1"]')
    pg.screenshot(path='/tmp/v122_sort.png')
    pg.click('[data-save]'); pg.wait_for_timeout(400)
    check('Sắp xếp kệ: đưa Văn học lên đầu (nút ↑)', chips() == ['Văn học', 'Truyện tranh'] and pg.evaluate("document.querySelector('.shelf-sec:not(.smart) h2').textContent").startswith('Văn học'), str(chips()))
    saved = pg.evaluate("import('/js/sync.js').then(m => m.getPref('shelfOrder'))")
    check('Sắp xếp kệ: lưu vào dữ liệu đồng bộ', saved == {'mode': 'manual', 'order': ['Văn học', 'Truyện tranh']}, str(saved))
    pg.evaluate("""import('/js/db.js').then(async ({ db }) => { const lib = await db.get('kv', 'library'); lib.books.push({ id: 'b9', name: 'Su Viet.pdf', genre: 'Lịch sử', size: 1000000 }); await db.set('kv', 'library', lib); })""")
    pg.reload(); pg.wait_for_timeout(1500)
    toast_txt = pg.evaluate("document.querySelector('.toast')?.textContent || ''")
    check('Sắp xếp kệ: kệ mới nằm cuối và có báo', chips() == ['Văn học', 'Truyện tranh', 'Lịch sử'] and 'Lịch sử' in toast_txt, str(chips()) + ' ' + toast_txt)
    pg.click('[data-action="shelf-sort"]'); pg.click('.ss-mode[data-m="name"]'); pg.click('[data-save]'); pg.wait_for_timeout(300)
    check('Sắp xếp kệ: quay lại theo tên', chips() == ['Lịch sử', 'Truyện tranh', 'Văn học'], str(chips()))
    pg.close()
    # v1.28.0: app tách nhiều file + bộ đọc PDF chỉ nạp khi mở sách
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'lazy: {e}'))
    loaded = []
    pg.on('request', lambda r: loaded.append(r.url))
    pg.goto(f'{BASE}/index.html#/'); pg.wait_for_timeout(1500)
    check('Nạp lười: mở app chưa tải bộ đọc PDF', not any('pdf.min.mjs' in u or '/js/reader.js' in u for u in loaded), str([u for u in loaded if 'pdf' in u]))
    pg.evaluate("""(async () => { const b = await (await fetch('/tests/samples/book.pdf')).blob(); const m = await import('/js/storage.js'); await m.saveLocal('b1', b); })()""")
    pg.evaluate("location.hash = '#/read/b1'"); pg.wait_for_timeout(2500)
    check('Nạp lười: mở sách PDF từ thư viện thì tải bộ đọc và hiện trang', any('pdf.min.mjs' in u for u in loaded) and pg.evaluate("document.querySelectorAll('.rd-pg canvas').length") >= 1)
    pg.close()
def test_quotes(ctx):
    """v1.29.0: nhiều đoạn hay cho cùng một bài Substack / tập podcast."""
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'quotes: {e}'))
    pg.goto(f'{BASE}/index.html#/articles'); pg.wait_for_timeout(1200)
    u = pg.evaluate("""import('/js/articles.js').then((m) => ({
      open: m.cleanUrl('https://open.substack.com/pub/hoquoctuan/p/ai-va-quan-ly?r=abc&utm_medium=android'),
      plain: m.cleanUrl('https://hoquoctuan.substack.com/p/ai-va-quan-ly'),
      q1: m.splitShared({ text: '“In many companies, AI is helping reduce the need for layers.” https://x.substack.com/p/a', url: 'https://x.substack.com/p/a' }),
      q2: m.splitShared({ title: 'AI và quản lý', text: 'https://x.substack.com/p/a', url: 'https://x.substack.com/p/a' }),
      q3: m.splitShared({ title: 'AI và quản lý', text: 'In many companies, AI is helping reduce layers https://x.substack.com/p/a' }),
      t1: m.linkTime('https://open.spotify.com/episode/abc?si=1&t=95'), t2: m.linkTime('https://open.spotify.com/episode/abc?t=1m35s'),
      c1: m.parseClock('12'), c2: m.parseClock('12:30'), c3: m.parseClock('1:02:03'), c4: m.parseClock('abc'), f: m.fmtClock(750) }))""")
    check('Đoạn hay: link open.substack.com/pub trùng với link thường', u['open'] == u['plain'] == 'https://hoquoctuan.substack.com/p/ai-va-quan-ly', str(u))
    check('Đoạn hay: tách đoạn trích khi Share quote', u['q1']['quote'].startswith('In many companies') and not u['q1']['quote'].endswith('”') and u['q3']['quote'] and u['q3']['title'] == 'AI và quản lý', str(u))
    check('Đoạn hay: chia sẻ cả bài thì không có đoạn trích', u['q2'] == {'title': 'AI và quản lý', 'quote': ''}, str(u['q2']))
    check('Đoạn hay: mốc giờ Spotify và ô mốc thời gian', u['t1'] == 95 and u['t2'] == 95 and u['c1'] == 720 and u['c2'] == 750 and u['c3'] == 3723 and u['c4'] is None and u['f'] == '12:30', str(u))

    # Lần chia sẻ đầu: bài mới, đoạn trích điền sẵn vào ô Đoạn hay
    share = 'title=AI%20v%C3%A0%20qu%E1%BA%A3n%20l%C3%BD&text=%E2%80%9CDoan%20mot%20rat%20hay%20ve%20quan%20ly%20va%20AI.%E2%80%9D%20https%3A%2F%2Fopen.substack.com%2Fpub%2Fhoquoctuan%2Fp%2Fai-va-quan-ly%3Fr%3Dx'
    pg.goto(f'{BASE}/index.html?{share}'); pg.wait_for_timeout(1500)
    check('Đoạn hay: chia sẻ lần đầu mở hộp lưu bài, có sẵn đoạn trích', pg.input_value('#art-title') == 'AI và quản lý' and pg.input_value('#art-quote') == 'Doan mot rat hay ve quan ly va AI.')
    pg.click('dialog.sheet button[type=submit]'); pg.wait_for_timeout(500)
    # Lần chia sẻ thứ hai cùng bài (link dạng khác): mở thẳng hộp Thêm đoạn hay
    share2 = 'text=%E2%80%9CDoan%20thu%20hai%20cung%20bai%20nay%20nhung%20o%20cho%20khac.%E2%80%9D%20https%3A%2F%2Fhoquoctuan.substack.com%2Fp%2Fai-va-quan-ly'
    pg.goto(f'{BASE}/index.html?{share2}'); pg.wait_for_timeout(1500)
    title = pg.text_content('dialog.sheet .sheet-title')
    check('Đoạn hay (D2): chia sẻ lại cùng bài thì mở hộp Thêm đoạn hay', title == 'Thêm đoạn hay' and pg.input_value('#q-text').startswith('Doan thu hai'), str(title))
    pg.fill('#q-note2', 'ghi chu doan 2')
    pg.click('dialog.sheet button[type=submit]'); pg.wait_for_timeout(500)
    a = pg.evaluate("import('/js/articles.js').then((m) => m.loadArticles()).then((x) => Object.values(x))")
    check('Đoạn hay (D1/D5): một bản ghi, 2 đoạn, điều tâm đắc không bị đụng', len(a) == 1 and len(a[0].get('quotes', [])) == 2 and a[0]['quotes'][1].get('note') == 'ghi chu doan 2' and 'note' not in a[0], json.dumps(a, ensure_ascii=False)[:300])
    # Thẻ bài: nút "2 đoạn hay" mở danh sách (D3)
    pg.goto(f'{BASE}/index.html#/articles'); pg.reload(); pg.wait_for_timeout(1200)
    tog = pg.text_content('[data-action="art-quotes"]') or ''
    pg.click('[data-action="art-quotes"]')
    check('Đoạn hay (D3): thẻ bài hiện số đoạn, chạm mở danh sách', '2' in tog and pg.evaluate("document.querySelectorAll('.art-q-list:not([hidden]) .art-q').length") == 2, tog)
    pg.fill('#art-q', 'thu hai'); pg.wait_for_timeout(200)
    check('Đoạn hay: ô tìm kiếm tìm cả trong đoạn hay', pg.evaluate("document.querySelectorAll('#art-list .card.art').length") == 1)
    pg.fill('#art-q', ''); pg.wait_for_timeout(200)
    pg.click('[data-action="art-quotes"]')
    # Xoá một đoạn rồi Hoàn tác
    pg.locator('.art-q [data-action="q-del"]').first.click(); pg.wait_for_timeout(400)
    n1 = pg.evaluate("import('/js/articles.js').then((m) => m.loadArticles()).then((x) => Object.values(x)[0].quotes.length)")
    pg.click('.toast button'); pg.wait_for_timeout(400)
    after = pg.evaluate("import('/js/articles.js').then((m) => m.loadArticles()).then((x) => Object.values(x)[0].quotes.map((q) => q.text.slice(0, 9)))")
    check('Đoạn hay (D3): xoá một đoạn và Hoàn tác đúng thứ tự', n1 == 1 and after == ['Doan mot ', 'Doan thu '], str(after))
    # Sửa thông tin bài không làm mất đoạn hay
    pg.click('[data-action="art-edit"]'); pg.wait_for_timeout(300)
    check('Đoạn hay: hộp sửa bài không có ô Đoạn hay', pg.locator('#art-quote').count() == 0)
    pg.fill('#art-note', 'tam dac chung'); pg.click('dialog.sheet button[type=submit]'); pg.wait_for_timeout(400)
    a = pg.evaluate("import('/js/articles.js').then((m) => m.loadArticles()).then((x) => Object.values(x)[0])")
    check('Đoạn hay: sửa điều tâm đắc vẫn giữ đủ đoạn hay', a.get('note') == 'tam dac chung' and len(a.get('quotes', [])) == 2)
    # Tab Highlight hiện đoạn hay (D4)
    pg.goto(f'{BASE}/index.html#/hl'); pg.wait_for_timeout(800)
    check('Đoạn hay (D4): tab Highlight có nhóm bài kèm 2 đoạn', pg.evaluate("document.querySelectorAll('#hl-list .hl-group .card.hl').length") == 2 and 'AI và quản lý' in (pg.text_content('#hl-list') or ''))
    pg.locator('#hl-list [data-action="q-edit"]').first.click(); pg.wait_for_timeout(300)
    check('Đoạn hay: chạm trong tab Highlight mở hộp sửa', pg.text_content('dialog.sheet .sheet-title') == 'Sửa đoạn hay')
    pg.click('dialog.sheet [data-x="cancel"]')
    # Podcast: mốc thời gian lấy từ link chia sẻ
    pg.evaluate("""import('/js/articles.js').then((m) => m.upsertArticle({ url: 'https://open.spotify.com/episode/ep1', title: 'Tap 1', show: 'Show', minutes: 30, tags: [] }))""")
    pg.goto(f'{BASE}/index.html?url=' + 'https%3A%2F%2Fopen.spotify.com%2Fepisode%2Fep1%3Fsi%3Dz%26t%3D754'); pg.wait_for_timeout(1500)
    check('Đoạn hay: podcast chia sẻ lại có mốc giờ thì điền sẵn', pg.text_content('dialog.sheet .sheet-title') == 'Thêm đoạn hay' and pg.input_value('#q-sec') == '12:34')
    pg.fill('#q-text', 'Y hay trong podcast'); pg.click('dialog.sheet button[type=submit]'); pg.wait_for_timeout(400)
    sec = pg.evaluate("import('/js/articles.js').then((m) => m.loadArticles()).then((x) => x['https://open.spotify.com/episode/ep1'].quotes[0].sec)")
    check('Đoạn hay: lưu mốc thời gian của podcast', sec == 754, str(sec))
    # v1.29.1: Share quote chỉ gửi link → tự điền đoạn vừa Copy khi đã có quyền clipboard
    ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE)
    pg.evaluate("navigator.clipboard.writeText('Doan vua copy tren Substack.')")
    pg.goto(f'{BASE}/index.html?url=' + 'https%3A%2F%2Fopen.substack.com%2Fpub%2Fhoquoctuan%2Fp%2Fai-va-quan-ly%3Fr%3Dx'); pg.wait_for_timeout(1500)
    check('Đoạn hay (v1.29.1): chia sẻ chỉ có link thì tự điền đoạn vừa Copy', pg.input_value('#q-text') == 'Doan vua copy tren Substack.' and pg.locator('.q-auto').count() == 1)
    pg.click('dialog.sheet button[type=submit]'); pg.wait_for_timeout(400)
    pg.goto(f'{BASE}/index.html?url=' + 'https%3A%2F%2Fhoquoctuan.substack.com%2Fp%2Fai-va-quan-ly'); pg.wait_for_timeout(1500)
    check('Đoạn hay (v1.29.1): đoạn trong clipboard đã lưu thì không điền lại', pg.input_value('#q-text') == '')
    ctx.clear_permissions()
    pg.close()


def test_ui_v119(ctx):
    """v1.19.0: màu chủ đạo, font chữ chung, ly tiến độ (bộ truyện tính cả bộ), ống streak, 7 ống ở Thống kê, tai nghe gợn sóng."""
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'ui119: {e}'))
    pg.goto(f'{BASE}/index.html#/settings'); pg.wait_for_timeout(1500)
    check('Màu chủ đạo: mặc định Aqua Splash', pg.evaluate("document.documentElement.dataset.accent") == 'aqua')
    check('Màu chủ đạo: đủ 4 lựa chọn', pg.evaluate("[...document.querySelectorAll('[data-action=accent-set]')].map(b=>b.dataset.v).join(',')") == 'aqua,blue,indigo,graphite')
    pg.click('[data-action="accent-set"][data-v="indigo"]')
    acc = pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()")
    check('Màu chủ đạo: đổi sang Chàm', acc.lower() == '#4f46e5' and pg.get_attribute('[data-action="accent-set"][data-v="indigo"]', 'aria-checked') == 'true', acc)
    check('Font: đủ 5 lựa chọn', pg.evaluate("[...document.querySelectorAll('[data-action=font-set]')].map(b=>b.dataset.v).join(',')") == 'serif,sans,literata,bevietnam,bitter')
    check('Font: lần đầu lấy theo font đọc cũ (Có chân)', pg.evaluate("localStorage.getItem('font')") == 'serif')
    pg.click('[data-action="font-set"][data-v="literata"]'); pg.wait_for_timeout(800)
    ff = pg.evaluate("getComputedStyle(document.body).fontFamily")
    loaded = pg.evaluate("document.fonts.ready.then(() => document.fonts.check('400 16px Literata', 'Đọc sách ấn tượng'))")
    check('Font: Literata áp cho cả app và tải được (đủ dấu)', 'Literata' in ff and loaded, ff)
    pg.reload(); pg.wait_for_timeout(1200)
    check('Màu chủ đạo + font: giữ sau khi mở lại', pg.evaluate("[document.documentElement.dataset.accent, document.documentElement.dataset.font].join()") == 'indigo,literata')
    pg.screenshot(path='/tmp/v119_settings.png', full_page=True)
    pg.evaluate("window.setAccent('aqua')")
    # Thư viện: bộ 2 tập, tập 1 xong, tập 2 đọc 50% -> cả bộ 75%. Phiên đọc hôm qua -> streak 1, hôm nay chưa đọc.
    pg.evaluate("""(async () => { const { db } = await import('/js/db.js'); const now = Date.now();
      await db.set('kv', 'library', { scannedAt: now, books: [
        { id: 'v1', name: 'Bo X-V1.pdf', genre: 'Truyện tranh', size: 3000000 }, { id: 'v2', name: 'Bo X-V2.pdf', genre: 'Truyện tranh', size: 3000000 },
        { id: 'b1', name: 'Sach A.pdf', genre: 'Văn học', size: 2000000 }] });
      await db.set('progress', 'v1', { page: 40, last: 40, total: 40, finished: true, updatedAt: now - 9e5 });
      await db.set('progress', 'v2', { page: 20, last: 20, total: 40, updatedAt: now });
      const y = now - 864e5; await db.set('sessions', null, { id: 's1', bookId: 'v2', start: y, end: y + 18e5, activeSec: 1800, kind: 'pdf' });
      await db.set('kv', 'articles', {}); // v1.34.0: bài viết các test trước lưu hôm nay sẽ tính phút đọc, xoá để giữ "hôm nay chưa đọc"
    })()""")
    pg.evaluate("localStorage.setItem('libView', 'list')")
    pg.goto(f'{BASE}/index.html#/'); pg.reload(); pg.wait_for_timeout(2000)
    v = pg.evaluate("(() => { const c=document.querySelector('.vessel'); return c ? [c.style.getPropertyValue('--p'), c.querySelector('.vessel-pct').textContent] : null; })()")
    check('Ly tiến độ: bộ truyện tính theo cả bộ (75%)', v == ['75%', '75%cả bộ'], str(v))
    check('Thẻ bộ: ghi % cả bộ', '75% cả bộ' in pg.inner_text('.series'))
    check('Ống streak: mức nước theo phút', pg.evaluate("[...document.querySelectorAll('.cells i')].some(i => i.style.getPropertyValue('--h') === '33%')"))
    pg.screenshot(path='/tmp/v119_lib.png', full_page=True)
    pg.click('[data-action="lib-view"][data-v="shelf"]'); pg.wait_for_timeout(400)
    check('Kệ sách: bộ truyện xếp chồng, ghi % cả bộ', pg.evaluate("[...document.querySelectorAll('.shelf-item.stack .shelf-m')].map(e => e.textContent).join()").startswith('75% cả bộ'))
    pg.screenshot(path='/tmp/v121_shelf_series.png', full_page=True)
    pg.goto(f'{BASE}/index.html#/stats'); pg.wait_for_timeout(1500)
    check('Thống kê: 7 ống phút đọc', pg.evaluate("document.querySelectorAll('.tubes .tube').length") == 7)
    check('Thống kê: hôm nay chưa đọc thì cảnh báo kèm nút Đọc tiếp', pg.is_visible('.streak-warn') and 'Đọc tiếp' in pg.inner_text('.streak-warn a'))
    pg.screenshot(path='/tmp/v119_stats.png', full_page=True)
    pg.evaluate("window.setTheme('dark')"); pg.wait_for_timeout(300)
    pg.screenshot(path='/tmp/v119_stats_dark.png', full_page=True)
    pg.goto(f'{BASE}/index.html#/'); pg.wait_for_timeout(1200)
    pg.screenshot(path='/tmp/v119_lib_dark.png', full_page=True)
    pg.evaluate("window.setTheme('system')")
    pg.close()
    pe = open_reader(ctx, 'epub')
    pe.evaluate("import('/js/fonts.js').then(m => m.setFont('bitter'))"); pe.wait_for_timeout(1200)
    eff = pe.evaluate("(() => { const d = R.ttsContents().doc; return d.fonts.ready.then(() => [getComputedStyle(d.body).fontFamily, d.fonts.check('400 16px Bitter', 'Ấn tượng')]); })()")
    check('Font: đổi font thì trang EPUB đổi theo (Bitter, đủ dấu)', 'Bitter' in eff[0] and eff[1], str(eff))
    check('Font: bảng Aa đánh dấu đúng font', pe.get_attribute('.rd-panel [data-font="bitter"]', 'aria-pressed') == 'true')
    pe.screenshot(path='/tmp/v119_epub.png')
    pe.evaluate("import('/js/fonts.js').then(m => m.setFont('serif'))")
    pe.close()
    pr = open_reader(ctx, 'pdf')
    pr.evaluate("document.querySelector('.rd').classList.add('tts-on')")
    an = pr.evaluate("getComputedStyle(document.querySelector('.rd-tts-btn'), '::after').animationName")
    check('Đang nghe: nút tai nghe gợn sóng', an == 'twave', an)
    pr.evaluate("document.querySelector('.rd').classList.remove('tts-on')")
    p = pr.evaluate("document.querySelector('.rd-slider').style.getPropertyValue('--p')")
    check('Trình đọc: thanh vị trí có mực theo tiến độ', p.endswith('%'), p)
    pr.screenshot(path='/tmp/v119_pdf.png')
    pr.close()


def test_groups(b):
    """v1.20.0: Cài đặt gom 2 nhóm lớn, mặc định thu gọn, bấm mới mở, nhớ nhóm đang mở khi màn vẽ lại."""
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx.add_init_script(FAKE_SPEECH)
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'groups: {e}'))
    pg.goto(f'{BASE}/index.html#/settings'); pg.wait_for_timeout(1500)
    st = pg.evaluate("[...document.querySelectorAll('details.grp')].map(d => d.dataset.grp + ':' + d.open)")
    check('Cài đặt: 2 nhóm, mặc định thu gọn', st == ['ui:false', 'app:false'], str(st))
    summ = pg.inner_text('details.grp[data-grp="ui"] summary')
    check('Cài đặt: nhóm Giao diện tóm tắt nền, màu, font, hình nền', 'Nền' in summ and 'Aqua Splash' in summ and 'hình nền' in summ, summ)
    h0 = pg.evaluate("document.documentElement.scrollHeight")
    check('Cài đặt: thu gọn thì vừa một màn', h0 <= 900, str(h0))
    pg.click('details.grp[data-grp="ui"] summary')
    check('Cài đặt: bấm thì mở nhóm', pg.evaluate("document.querySelector('details.grp[data-grp=ui]').open") and pg.is_visible('[data-action="accent-set"][data-v="indigo"]'))
    pg.click('[data-action="accent-set"][data-v="indigo"]')
    check('Cài đặt: đổi màu thì dòng tóm tắt cập nhật', 'Chàm' in pg.inner_text('details.grp[data-grp="ui"] summary'))
    pg.set_input_files('[data-wall-file]', os.path.join(TESTS, 'samples', 'wall.jpg')); pg.wait_for_timeout(800)
    check('Cài đặt: màn vẽ lại vẫn giữ nhóm đang mở', pg.evaluate("document.querySelector('details.grp[data-grp=ui]').open") and not pg.evaluate("document.querySelector('details.grp[data-grp=app]').open"))
    pg.screenshot(path='/tmp/v120_settings_open.png', full_page=True)
    pg.click('[data-action="wall-clear"]'); pg.wait_for_timeout(300)
    pg.evaluate("window.setAccent('aqua')")
    pg.goto(f'{BASE}/index.html#/'); pg.goto(f'{BASE}/index.html#/settings'); pg.wait_for_timeout(800)
    pg.screenshot(path='/tmp/v120_settings.png', full_page=True)
    ctx.close()


# ---------- Giọng Google (yêu cầu tới texttospeech.googleapis.com được trả lời giả) ----------
SILENCE_B64 = __import__('base64').b64encode(open(os.path.join(TESTS, 'samples', 'silence.mp3'), 'rb').read()).decode()
TTS = {'requests': [], 'fail': None}


def test_spread(b):
    """v1.27.0: Tự xoay 1/2 trang — cầm dọc 1 trang, cầm ngang 2 trang; chip tắt thì chọn tay; nhớ riêng từng máy."""
    ctx = b.new_context(viewport={'width': 884, 'height': 1000}, service_workers='block')  # Fold mở, cầm dọc
    ctx.add_init_script(FAKE_SPEECH)
    pg = open_reader(ctx, 'cbz', '&kind=manga&layout=device')
    n_pages = "document.querySelectorAll('.rd-spread .rd-pg').length"
    def settle(w, h):
        pg.set_viewport_size({'width': w, 'height': h})
        pg.wait_for_timeout(900)
    check('Tự xoay: mặc định bật (chưa chọn gì trên máy)', pg.evaluate("R.o.layout") == 'auto')
    pg.evaluate('R.goTo(4)')
    pg.wait_for_timeout(700)
    check('Tự xoay: Fold mở cầm dọc → 1 trang to', pg.evaluate(n_pages) == 1, str(pg.evaluate(n_pages)))
    settle(1000, 884)
    check('Tự xoay: Fold mở cầm ngang → 2 trang', pg.evaluate(n_pages) == 2, str(pg.evaluate(n_pages)))
    check('Tự xoay: xoay máy giữ đúng trang đang đọc', 4 in pg.evaluate('R.spreadFor(R.page)'), str(pg.evaluate('R.spreadFor(R.page)')))
    settle(820, 1180)
    check('Tự xoay: iPad cầm dọc → 1 trang', pg.evaluate(n_pages) == 1)
    check('Tự xoay: quay lại 1 trang vẫn đúng trang 4', pg.evaluate('R.page') == 4, str(pg.evaluate('R.page')))
    settle(1180, 820)
    check('Tự xoay: iPad cầm ngang → 2 trang', pg.evaluate(n_pages) == 2)
    settle(800, 360)
    check('Tự xoay: màn ngoài Fold cầm ngang vẫn 1 trang', pg.evaluate(n_pages) == 1)
    settle(1180, 820)
    pg.evaluate("document.querySelector('.rd-more').click()")
    vis = "[...document.querySelectorAll('.rd-panel .spread-fix')].filter((b) => !b.hidden).length"
    check('Chip: đang bật thì ẩn nút 1 trang / 2 trang', pg.evaluate(vis) == 0)
    pg.evaluate("document.querySelector('.rd-panel .spread-auto').click()")
    pg.wait_for_timeout(700)
    check('Chip: tắt Tự xoay giữ số trang đang thấy (2 trang) và lưu riêng máy',
          pg.evaluate("localStorage.getItem('spreadMode')") == 'double' and pg.evaluate(n_pages) == 2,
          str(pg.evaluate("localStorage.getItem('spreadMode')")))
    check('Chip: tắt thì hiện nút 1 trang / 2 trang', pg.evaluate(vis) == 2)
    check('Chip: nhãn ghi rõ Tắt', 'Tắt' in pg.evaluate("document.querySelector('.spread-auto').textContent"))
    settle(820, 1180)
    check('Chip tắt: xoay dọc vẫn giữ 2 trang', pg.evaluate(n_pages) == 2)
    pg.evaluate("document.querySelector('.rd-panel [data-spread=\"single\"]').click()")
    pg.wait_for_timeout(700)
    settle(1180, 820)
    check('Chip tắt: chọn 1 trang thì xoay ngang vẫn 1 trang', pg.evaluate(n_pages) == 1 and pg.evaluate("localStorage.getItem('spreadMode')") == 'single')
    pg.evaluate("document.querySelector('.rd-panel .spread-auto').click()")
    pg.wait_for_timeout(700)
    check('Chip: bật lại Tự xoay → cầm ngang 2 trang', pg.evaluate(n_pages) == 2 and pg.evaluate("localStorage.getItem('spreadMode')") == 'auto')
    check('Chế độ không ghi vào dữ liệu đồng bộ', pg.evaluate("import('/js/sync.js').then((m) => m.getPref('spreadMode'))") is None)
    pg.close()

    # PDF sách chữ cũng theo Tự xoay
    pg = open_reader(ctx, 'pdf', '&layout=device')
    pg.evaluate('R.goTo(2)')  # trang bìa đứng riêng nên xem từ trang 2
    pg.set_viewport_size({'width': 1180, 'height': 820})
    pg.wait_for_timeout(900)
    check('Tự xoay: PDF sách chữ cầm ngang → 2 trang', pg.evaluate(n_pages) == 2, str(pg.evaluate(n_pages)))
    pg.set_viewport_size({'width': 820, 'height': 1180})
    pg.wait_for_timeout(900)
    check('Tự xoay: PDF sách chữ cầm dọc → 1 trang', pg.evaluate(n_pages) == 1)
    pg.close()

    # EPUB: 2 cột khi cầm ngang, 1 cột khi cầm dọc
    pe = open_reader(ctx, 'epub', '&layout=device')
    cols = "R.view.renderer.getAttribute('column-count')"
    check('Tự xoay: EPUB iPad cầm dọc → 1 cột', pe.evaluate(cols) == '1', str(pe.evaluate(cols)))
    pe.set_viewport_size({'width': 1180, 'height': 820})
    pe.wait_for_timeout(900)
    check('Tự xoay: EPUB cầm ngang → 2 cột', pe.evaluate(cols) == '2', str(pe.evaluate(cols)))
    pe.set_viewport_size({'width': 800, 'height': 360})
    pe.wait_for_timeout(900)
    check('Tự xoay: EPUB màn ngoài Fold cầm ngang → 1 cột', pe.evaluate(cols) == '1')
    pe.set_viewport_size({'width': 884, 'height': 1000})
    pe.wait_for_timeout(500)
    pe.evaluate("document.querySelector('.rd-more').click()")
    pe.evaluate("document.querySelector('.rd-panel .spread-auto').click()")
    pe.evaluate("document.querySelector('.rd-panel [data-spread=\"double\"]').click()")
    pe.wait_for_timeout(900)
    check('Chip tắt: EPUB chọn 2 trang thì cầm dọc vẫn 2 cột', pe.evaluate(cols) == '2')
    pe.evaluate("document.querySelector('.rd-panel .spread-auto').click()")
    pe.close()
    ctx.close()


def test_crop(b):
    """v1.28.0: Tự cắt lề trắng (I2)."""
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'crop: {e}'))
    pg.goto(f'{BASE}/index.html'); pg.wait_for_timeout(500)
    r = pg.evaluate("""import('/js/crop.js').then((m) => {
      const mk = (fn) => { const c = document.createElement('canvas'); c.width = 600; c.height = 800; const x = c.getContext('2d'); fn(x); return c; };
      const white = (x) => { x.fillStyle = '#fff'; x.fillRect(0, 0, 600, 800); };
      const text = mk((x) => { white(x); x.fillStyle = '#000'; x.fillRect(120, 100, 300, 500); });
      const light = mk((x) => { white(x); x.fillStyle = '#ccc'; x.fillRect(150, 200, 200, 4); });
      const bleed = mk((x) => { const g = x.createLinearGradient(0, 0, 600, 800); g.addColorStop(0, '#f00'); g.addColorStop(1, '#00f'); x.fillStyle = g; x.fillRect(0, 0, 600, 800); });
      const speck = mk((x) => { white(x); x.fillStyle = '#000'; x.fillRect(200, 300, 200, 200); x.fillRect(10, 10, 2, 2); });
      const sepia = mk((x) => { x.fillStyle = '#f4ecd8'; x.fillRect(0, 0, 600, 800); x.fillStyle = '#222'; x.fillRect(60, 80, 480, 640); });
      const r = (b) => b && [b.l, b.t, b.r, b.b].map((v) => Math.round(v * 100) / 100);
      return { text: r(m.contentBox(text)), light: r(m.contentBox(light)), bleed: r(m.contentBox(bleed)), blank: m.contentBox(mk(white)),
        speck: r(m.contentBox(speck)), sepia: r(m.contentBox(sepia)), none: m.viewBox({ l: 0.01, t: 0.01, r: 0.99, b: 0.99 }),
        grow: [m.grows({ l: .1, t: .1, r: .9, b: .9 }, { l: .1, t: .1, r: .9, b: .9 }), m.grows({ l: .1, t: .1, r: .9, b: .9 }, { l: .05, t: .1, r: .9, b: .9 })] };
    })""")
    check('Cắt lề: dò đúng khung nội dung trên nền trắng', r['text'] and all(abs(x - y) <= 0.011 for x, y in zip(r['text'], [0.2, 0.125, 0.7, 0.75])), str(r['text']))
    check('Cắt lề: không bỏ sót dòng chữ nhạt', r['light'] is not None and r['light'][1] <= 0.25 and r['light'][0] <= 0.25, str(r['light']))
    check('Cắt lề: trang tràn viền (ảnh chạm mép) không cắt', r['bleed'] == [0, 0, 1, 1], str(r['bleed']))
    check('Cắt lề: trang trắng bỏ qua', r['blank'] is None)
    check('Cắt lề: bỏ qua hạt bụi lẻ ở lề', r['speck'] is not None and r['speck'][0] >= 0.3, str(r['speck']))
    check('Cắt lề: nền kem (scan ngả màu) vẫn dò đúng', r['sepia'] is not None and r['sepia'][0] == 0.1, str(r['sepia']))
    check('Cắt lề: lề quá mỏng thì không cắt', r['none'] is None)
    check('Cắt lề: khung chỉ nới ra, không thu vào', r['grow'] == [False, True], str(r['grow']))
    pg.close()

    pg = open_reader(ctx, 'pdf', '&ck=t1')
    pg.evaluate('R.goTo(2)'); pg.wait_for_timeout(1200)
    info = pg.evaluate("(() => { const f = document.querySelector('.rd-crop'); const p = f?.querySelector('.rd-pg'); return f && [f.getBoundingClientRect().width, p.getBoundingClientRect().width]; })()")
    check('Cắt lề: trang 2 được cắt, chữ to hơn (trang đủ khổ rộng hơn khung nhìn)', bool(info) and info[1] > info[0] * 1.3, str(info))
    check('Cắt lề: giữ số trang in ở chân trang', pg.evaluate("R.boxes.book.b") > 0.9, str(pg.evaluate("R.boxes.book")))
    check('Cắt lề: lưu khung cắt trên máy', 'book' in pg.evaluate("JSON.parse(localStorage.getItem('cropbox:t1') || '{}')"))
    select_pdf(pg, 'Buổi chiều', 0, 10)
    on = pg.evaluate("R.readSelection()")
    pg.click('.rd-selbar [data-sel="highlight"]'); pg.wait_for_timeout(200)
    # So với khi tắt cắt lề: cùng đoạn chọn → cùng toạ độ highlight
    pg.evaluate("R.showChrome(60000); document.querySelector('.rd-more').click()")
    pg.click('.rd-crop-sw'); pg.wait_for_timeout(900)
    check('Cắt lề: tắt công tắc thì hiện cả trang', pg.evaluate("document.querySelectorAll('.rd-crop').length") == 0 and pg.evaluate('R.o.crop') is False)
    select_pdf(pg, 'Buổi chiều', 0, 10)
    off = pg.evaluate("R.readSelection()")
    same = on and off and on['page'] == off['page'] and len(on['rects']) == len(off['rects']) and all(abs(a - b) < 0.004 for ra, rb in zip(on['rects'], off['rects']) for a, b in zip(ra, rb))
    check('Cắt lề: highlight/chọn chữ đúng toạ độ khi bật hay tắt cắt lề', bool(same), f'{on} vs {off}')
    pg.close()
    pg = open_reader(ctx, 'pdf', '&ck=t1')
    check('Cắt lề: mở lại sách dùng ngay khung đã lưu', pg.evaluate("Boolean(R.boxes.book)"))
    pg.close()
    pg = open_reader(ctx, 'cbz', '&kind=manga')
    pg.wait_for_timeout(800)
    check('Cắt lề: truyện tranh tràn viền giữ nguyên trang', pg.evaluate("document.querySelectorAll('.rd-crop').length") == 0)
    pg.close()
    ctx.close()


def test_prev_sentence(ctx):
    """v1.28.0: ⏮ Câu trước (I6): quy tắc 2 giây, lùi qua trang (PDF) và chương (EPUB)."""
    pg = open_reader(ctx, 'pdf')
    pg.evaluate("window.__spoken = []; window.__dur = 100000; R.goTo(2)")
    pg.wait_for_timeout(700)
    pg.evaluate("document.querySelector('.rd-tts-btn').click()")
    pg.wait_for_timeout(400)
    check('Câu trước: bắt đầu nghe ở đầu trang 2', last_spoken(pg).startswith('sang trang thứ hai'), last_spoken(pg))
    pg.click('.rd-tts [data-tts="back"]')
    pg.wait_for_timeout(900)
    check('Câu trước: ở câu đầu trang thì lật về trang trước, đọc câu trước (bỏ qua nửa câu bị cắt)',
          pg.evaluate('R.page') == 1 and last_spoken(pg).startswith('Gió thổi'), f"page={pg.evaluate('R.page')} {last_spoken(pg)}")
    hl = pg.evaluate("CSS.highlights.has('tts') ? [...CSS.highlights.get('tts')][0].toString() : null")
    check('Câu trước: tô sáng đúng câu sau khi lật về', bool(hl) and hl.startswith('Gió thổi'), repr(hl))
    n = len(spoken(pg))
    pg.wait_for_timeout(2300)
    pg.click('.rd-tts [data-tts="back"]')
    pg.wait_for_timeout(300)
    check('Câu trước: đã nghe hơn 2 giây thì đọc lại câu đang đọc', len(spoken(pg)) == n + 1 and last_spoken(pg).startswith('Gió thổi'), last_spoken(pg))
    pg.click('.rd-tts [data-tts="back"]')
    pg.wait_for_timeout(300)
    check('Câu trước: bấm tiếp ngay thì lùi về câu trước', last_spoken(pg).startswith('Cậu bé'), last_spoken(pg))
    pg.click('.rd-tts [data-tts="fwd"]')
    pg.wait_for_timeout(300)
    check('Câu sau: tiến 1 câu', last_spoken(pg).startswith('Gió thổi'), last_spoken(pg))
    pg.evaluate("R.goTo(1)")
    pg.wait_for_timeout(900)
    pg.click('.rd-tts [data-tts="back"]')
    pg.wait_for_timeout(500)
    toast_txt = pg.evaluate("document.querySelector('.toast')?.textContent || ''")
    check('Câu trước: ở câu đầu sách thì báo và đọc tiếp câu đó', 'câu đầu tiên' in toast_txt and last_spoken(pg).startswith('Chương một'), toast_txt + ' | ' + last_spoken(pg))
    pg.click('.rd-tts [data-tts="play"]')  # tạm dừng
    pg.evaluate("R.goTo(2)"); pg.wait_for_timeout(900)
    pg.evaluate("R.tts.chunk = null"); pg.click('.rd-tts [data-tts="play"]'); pg.wait_for_timeout(500)
    pg.click('.rd-tts [data-tts="play"]')  # tạm dừng ở câu đầu trang 2
    pg.wait_for_timeout(200)
    pg.click('.rd-tts [data-tts="back"]')
    pg.wait_for_timeout(900)
    check('Câu trước: đang tạm dừng vẫn lùi được qua trang, không tự phát', pg.evaluate('R.page') == 1 and pg.evaluate('R.tts.playing') is False)
    pg.close()

    pe = open_reader(ctx, 'epub')
    pe.evaluate("window.__spoken = []; window.__dur = 100000")
    pe.evaluate("R.view.renderer.nextSection()")
    pe.wait_for_timeout(900)
    pe.evaluate("document.querySelector('.rd-tts-btn').click()")
    pe.wait_for_timeout(500)
    check('Câu trước EPUB: bắt đầu ở chương 2', last_spoken(pe) == 'Chương 2', last_spoken(pe))
    pe.click('.rd-tts [data-tts="back"]')
    pe.wait_for_timeout(1200)
    check('Câu trước EPUB: ở đầu chương thì về câu cuối chương trước', last_spoken(pe) == 'Có thật không?' and pe.evaluate('R.ttsContents().index') != None, last_spoken(pe))
    pe.click('.rd-tts [data-tts="back"]')
    pe.wait_for_timeout(400)
    check('Câu trước EPUB: lùi tiếp trong chương', last_spoken(pe) == 'Đoạn hai bắt đầu ở đây!', last_spoken(pe))
    pe.close()


def tts_route(route):
    import re as _re
    req = route.request
    if '/voices' in req.url:
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'voices': [
            {'name': 'vi-VN-Wavenet-A', 'ssmlGender': 'FEMALE'}, {'name': 'vi-VN-Wavenet-B', 'ssmlGender': 'MALE'}, {'name': 'vi-VN-Neural2-A', 'ssmlGender': 'FEMALE'}]}))
    if TTS['fail']:
        return route.fulfill(status=TTS['fail'], content_type='application/json', body=json.dumps({'error': {'message': 'API key not valid'}}))
    body = json.loads(req.post_data)
    ssml = body['input']['ssml']
    TTS['requests'].append({'ssml': ssml, 'voice': body['voice']['name'], 'tp': body.get('enableTimePointing')})
    n = len(_re.findall(r'<mark name="s\d+"/>', ssml))
    tps = [{'markName': f's{i}', 'timeSeconds': round(1.1 * i / max(n, 1), 3)} for i in range(n)]
    return route.fulfill(status=200, content_type='application/json', body=json.dumps({'audioContent': SILENCE_B64, 'timepoints': tps}))


def ssml_texts():
    import re as _re
    out = []
    for r in TTS['requests']:
        out += [_re.sub(r'<[^>]+>', '', x).strip() for x in r['ssml'].split('<mark')[1:]]
        out = [x.replace('name="s', '').split('"/>', 1)[-1].strip() if '"/>' in x else x for x in out]
    return out


def test_cloud(b):
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx.add_init_script(FAKE_SPEECH)
    ctx.add_init_script(OPEN_GROUPS)
    ctx.route('https://texttospeech.googleapis.com/**', tts_route)
    pg = open_reader(ctx, 'pdf', '&cloud=1')
    pg.evaluate("document.querySelector('.rd-tts-btn').click()")
    pg.wait_for_timeout(1500)
    check('Google: dùng giọng Google khi có key', pg.evaluate('R.tts.engine') == 'cloud' and len(TTS['requests']) >= 1)
    first = TTS['requests'][0]
    check('Google: gửi SSML có mốc từng câu, giọng đã chọn', first['tp'] == ['SSML_MARK'] and first['voice'] == 'vi-VN-Wavenet-A' and '<mark name="s0"/>' in first['ssml'])
    check('Google: đoạn đầu ngắn cho nhanh có tiếng', len(first['ssml']) < 700, str(len(first['ssml'])))
    check('Google: không dùng giọng của máy', len(pg.evaluate('window.__spoken')) == 0)
    check('Google: báo phiên đọc đang nghe bằng giọng Google', ['listen', True] in pg.evaluate('log'))
    hl = pg.evaluate("CSS.highlights.has('tts') ? [...CSS.highlights.get('tts')][0].toString() : null")
    check('Google: tô sáng câu đang đọc', bool(hl), repr(hl))
    check('Google: nút trên màn hình khoá', pg.evaluate("navigator.mediaSession.playbackState") == 'playing')
    # Tắt màn hình: vẫn phát
    pg.evaluate("Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'))")
    pg.wait_for_timeout(300)
    check('Google: tắt màn hình vẫn phát', pg.evaluate('R.tts.playing') is True and not pg.evaluate('R.tts.audio.paused'))
    # Đổi tốc độ: không gửi lại yêu cầu
    nreq = len(TTS['requests'])
    pg.evaluate("R.tts.setRate(1.5)")
    check('Google: đổi tốc độ phát ngay, không tạo lại âm thanh', abs(pg.evaluate('R.tts.audio.playbackRate') - 1.5) < 1e-9 and len(TTS['requests']) == nreq)
    pg.evaluate("R.tts.setRate(1.2)")
    pg.wait_for_timeout(9000)
    texts = ' '.join(r['ssml'] for r in TTS['requests'])
    check('Google: đọc hết sách, tự lật trang khi tắt màn hình', ['end'] in pg.evaluate('log') and 'giấc mơ đẹp' in texts, str(len(TTS['requests'])))
    check('Google: ghép câu bị cắt ngang qua trang', 'cắt ngang sang trang thứ hai' in texts)
    check('Google: bỏ tiêu đề đầu trang và số trang', 'thử nghiệm' not in texts)
    ss = [r['ssml'] for r in TTS['requests']]
    check('Google: chuẩn bị trước trang sau, không gửi trùng', len(ss) == len(set(ss)), str(len(ss) - len(set(ss))))
    check('Google: báo số ký tự đã dùng', len(pg.evaluate('usage')) == len(ss) and all(x > 0 for x in pg.evaluate('usage')))
    # Tạm dừng rồi nghe tiếp đúng chỗ
    pg.evaluate("R.goTo(1)")
    pg.wait_for_timeout(800)
    pg.click('.rd-tts [data-tts="play"]', force=True)
    pg.wait_for_timeout(400)
    pg.evaluate("R.tts.pause()")
    n1 = len(TTS['requests'])
    t1 = pg.evaluate('R.tts.audio.currentTime')
    pg.evaluate("R.tts.play()")
    pg.wait_for_timeout(200)
    check('Google: tạm dừng rồi nghe tiếp đúng chỗ', len(TTS['requests']) == n1 and pg.evaluate('R.tts.audio.currentTime') >= t1 and pg.evaluate('R.tts.playing'))
    # Key bị từ chối (đang bật màn hình): chuyển sang giọng của máy. Khi tắt màn hình thì dừng hẳn — xem test_v1351.
    pg.evaluate("Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })")
    pg.evaluate("R.tts.pause()")
    TTS['fail'] = 403
    pg.evaluate("window.__dur = 100000; R.tts.clips.clear(); R.tts.step(1)")
    pg.evaluate("R.tts.play()")
    pg.wait_for_timeout(800)
    check('Google: key bị từ chối thì tự chuyển sang giọng của máy', pg.evaluate('R.tts.engine') == 'device' and len(pg.evaluate('window.__spoken')) >= 1)
    TTS['fail'] = None
    pg.close()
    # Hết mức miễn phí: dùng giọng của máy ngay từ đầu
    pg = open_reader(ctx, 'epub', '&cloud=1')
    pg.evaluate("window.cloudBlocked = true; window.__dur = 100000")
    pg.evaluate("document.querySelector('.rd-tts-btn').click()")
    pg.wait_for_timeout(800)
    check('Google: hết mức miễn phí thì dùng giọng của máy', pg.evaluate('R.tts.engine') == 'device')
    pg.evaluate("R.tts.close(); window.cloudBlocked = false; R.view.goTo(0)")
    pg.wait_for_timeout(800)
    n0 = len(TTS['requests'])
    pg.evaluate("document.querySelector('.rd-tts-btn').click()")
    pg.wait_for_timeout(6000)
    texts = ' '.join(r['ssml'] for r in TTS['requests'][n0:])
    check('Google (EPUB): đọc hết hai chương', 'Chương hai chỉ có một câu.' in texts and ['end'] in pg.evaluate('log'))
    pg.close()
    # Cài đặt
    st = ctx.new_page()
    st.on('pageerror', lambda e: errs.append(f'settings-cloud: {e}'))
    st.goto(f'{BASE}/index.html#/settings')
    st.wait_for_timeout(1500)
    st.fill('#tts-key', 'test-key')
    st.click('[data-action="save-tts-key"]')
    st.wait_for_timeout(1200)
    opts = st.inner_text('#gtts-vi')
    check('Cài đặt: lưu key và tải danh sách giọng Google (WaveNet/Standard)', 'Wavenet A' in opts and 'Neural2' not in opts, opts)
    st.click('[data-action="gtts-test"][data-lang="vi"]')
    st.wait_for_timeout(1200)
    check('Cài đặt: nghe thử giọng Google và cộng ký tự đã dùng', st.inner_text('.tts-usage').split(' ')[0] not in ('0', ''), st.inner_text('.tts-usage'))
    st.click('.tts-engine [data-v="device"]')
    st.wait_for_timeout(400)
    check('Cài đặt: chọn giọng của máy thì ẩn phần giọng Google', st.is_hidden('.tts-cloud'))
    st.close()
    ctx.close()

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


def test_readlog(b):
    """v1.30.0: nhật ký đọc cho Claude Duet — nội dung Markdown và ghi lên Drive (Drive giả)."""
    ctx = b.new_context()
    ctx.route('**/js/auth.js', lambda r: r.fulfill(status=200, content_type='text/javascript',
              body="export async function getToken() { return 'test-token'; }\nexport async function clearToken() {}\n"))
    D = {'files': {}, 'posts': 0, 'patches': 0, 'deny': False, 'seq': 0}

    def drive(route):
        req = route.request
        if D['deny'] and req.method in ('POST', 'PATCH'):
            return route.fulfill(status=403, body='{}')
        url = req.url
        if req.method == 'GET' and '/drive/v3/files' in url:
            from urllib.parse import urlparse, parse_qs
            q = parse_qs(urlparse(url).query).get('q', [''])[0]
            tag = 'readlog-folder' if "'readlog-folder'" in q else 'readlog'
            hit = [{'id': k, 'webViewLink': f'https://drive/{k}'} for k, v in D['files'].items() if v['tag'] == tag]
            return route.fulfill(status=200, content_type='application/json', body=json.dumps({'files': hit}))
        if req.method == 'POST':
            D['posts'] += 1; D['seq'] += 1
            fid = f'f{D["seq"]}'
            body = req.post_data or ''
            if '/upload/' in url:
                parent = body.split('"parents":["')[1].split('"')[0]
                D['files'][fid] = {'tag': 'readlog', 'parent': parent, 'content': body.split('charset=UTF-8\r\n\r\n')[-1].rsplit('\r\n--', 1)[0]}
            else:
                D['files'][fid] = {'tag': 'readlog-folder', 'name': json.loads(body)['name']}
            return route.fulfill(status=200, content_type='application/json', body=json.dumps({'id': fid, 'webViewLink': f'https://drive/{fid}'}))
        if req.method == 'PATCH':
            D['patches'] += 1
            fid = url.split('/files/')[1].split('?')[0]
            if fid not in D['files']:
                return route.fulfill(status=404, body='{}')
            D['files'][fid]['content'] = req.post_data
            return route.fulfill(status=200, content_type='application/json', body=json.dumps({'id': fid, 'webViewLink': f'https://drive/{fid}'}))
        route.fulfill(status=404, body='{}')
    ctx.route('https://www.googleapis.com/**', drive)
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'readlog: {e}'))
    pg.goto(f'{BASE}/tests/sync.html')
    pg.wait_for_function('window.ready === true', timeout=10000)
    now = pg.evaluate('Date.now()')
    day = 86400000
    pg.evaluate("""([now, day]) => db.set('kv', 'articles', {
      'https://a.substack.com/p/moi': { id: 'https://a.substack.com/p/moi', url: 'https://a.substack.com/p/moi', title: 'Bai moi ve AI', source: 'a', tags: ['ai', 'quan-tri'], readAt: now - day, updatedAt: now - day, note: 'Tam dac\\nhai dong',
        quotes: [{ id: 'q1', text: 'Doan hay so mot', createdAt: now - day, note: 'ghi chu q1' }, { id: 'q2', text: 'Doan hay so hai', createdAt: now - day }] },
      'https://b.substack.com/p/cu': { id: 'https://b.substack.com/p/cu', url: 'https://b.substack.com/p/cu', title: 'Bai cu', source: 'b', tags: ['ai'], readAt: now - 40 * day, updatedAt: 1 },
      'https://c.substack.com/p/xoa': { id: 'https://c.substack.com/p/xoa', deleted: true, updatedAt: 2 },
      'https://open.spotify.com/episode/e1': { id: 'https://open.spotify.com/episode/e1', url: 'https://open.spotify.com/episode/e1', kind: 'podcast', title: 'Tap podcast', source: 'Show X', tags: [], readAt: now - 2 * day, updatedAt: 3, minutes: 45,
        quotes: [{ id: 'q3', text: 'Y podcast', sec: 754, createdAt: now - 2 * day }] },
    })""", [now, day])
    md = pg.evaluate("([now]) => Promise.all([import('/js/readlog.js'), db.get('kv', 'articles')]).then(([m, a]) => m.buildLog(a, now))", [now])
    sec1 = md.split('## 1.')[1].split('## 2.')[0]
    sec2 = md.split('## 2.')[1].split('## 3.')[0]
    sec3 = md.split('## 3.')[1]
    check('Nhật ký: có đủ 3 mục và giờ cập nhật', 'Cập nhật: 20' in md and '(giờ Việt Nam)' in md and '## 1.' in md and '## 2.' in md and '## 3.' in md)
    check('Nhật ký: hồ sơ 30 ngày đếm đúng bài, đoạn hay, tag, nguồn', 'Đã đọc/nghe: 2 (Substack 1, web 0, podcast 1) · đoạn hay đã lưu: 3' in sec1 and 'ai (1 bài, 2 đoạn hay)' in sec1 and 'Show X (podcast)' in sec1)
    check('Nhật ký: bài 14 ngày kèm đoạn hay, ghi chú, điều tâm đắc gộp một dòng', '> Doan hay so mot' in sec2 and '— ghi chú: ghi chu q1' in sec2 and 'Điều tâm đắc: Tam dac hai dong' in sec2 and 'Bai cu' not in sec2)
    check('Nhật ký: podcast có mốc thời gian và số phút', '> Y podcast [12:34]' in sec2 and '45 phút' in sec2)
    check('Nhật ký: mục 3 có mọi link đã đọc, bỏ bài đã xoá', 'https://b.substack.com/p/cu' in sec3 and 'xoa' not in md and '(3)' in md.split('## 3.')[1].split('\n')[0])
    same = pg.evaluate("""() => import('/js/readlog.js').then((m) => db.get('kv', 'articles').then((a) => m.bodyOf(m.buildLog(a, 1765600000000)) === m.bodyOf(m.buildLog(a, 1765600060000))))""")
    check('Nhật ký: chỉ đổi giờ cập nhật thì coi như không đổi nội dung', same)
    # Ghi lên Drive
    r1 = pg.evaluate("import('/js/readlog.js').then((m) => m.exportLog())")
    log = [v for v in D['files'].values() if v['tag'] == 'readlog']
    folder = [v for v in D['files'].values() if v['tag'] == 'readlog-folder']
    check('Nhật ký: lần đầu tạo thư mục "Nhật ký đọc" và file trong đó', r1['written'] and len(log) == 1 and len(folder) == 1 and folder[0]['name'] == 'Nhật ký đọc' and 'Doan hay so mot' in log[0]['content'], json.dumps(D, ensure_ascii=False)[:600])
    p0, a0 = D['posts'], D['patches']
    r2 = pg.evaluate("import('/js/readlog.js').then((m) => m.exportLog())")
    check('Nhật ký: không có gì mới thì không ghi', not r2['written'] and D['posts'] == p0 and D['patches'] == a0)
    pg.evaluate("import('/js/articles.js').then((m) => m.saveQuote('https://a.substack.com/p/moi', { text: 'Doan hay so ba moi them' }))")
    r3 = pg.evaluate("import('/js/readlog.js').then((m) => m.exportLog())")
    log = [v for v in D['files'].values() if v['tag'] == 'readlog']
    check('Nhật ký: thêm đoạn hay thì ghi đè đúng file cũ', r3['written'] and D['patches'] == a0 + 1 and D['posts'] == p0 and len(log) == 1 and 'Doan hay so ba moi them' in log[0]['content'])
    # File trên Drive bị xoá tay → tạo lại
    D['files'] = {}
    pg.evaluate("import('/js/articles.js').then((m) => m.saveQuote('https://a.substack.com/p/moi', { text: 'Doan thu tu' }))")
    pg.evaluate("import('/js/readlog.js').then((m) => m.exportLog())")
    check('Nhật ký: file trên Drive bị xoá thì tạo lại', len([v for v in D['files'].values() if v['tag'] == 'readlog']) == 1)
    # Thiếu quyền drive.file
    D['deny'] = True
    pg.evaluate("db.set('kv', 'readlogMeta', {})")
    err = pg.evaluate("import('/js/readlog.js').then((m) => m.exportLog().then(() => 'ok', (e) => e.name))")
    meta = pg.evaluate("db.get('kv', 'readlogMeta')")
    check('Nhật ký: thiếu quyền ghi thì báo ScopeError và ghi lại lỗi', err == 'ScopeError' and meta.get('error') == 'scope', f'{err} {meta}')
    ctx.close()
    # Cài đặt: có mục Nhật ký, công tắc mặc định bật, nút Cấp quyền hiện khi thiếu quyền
    ctx2 = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx2.add_init_script(FAKE_SPEECH)
    ctx2.add_init_script(OPEN_GROUPS)
    pg = ctx2.new_page()
    pg.on('pageerror', lambda e: errs.append(f'readlog-settings: {e}'))
    pg.goto(f'{BASE}/index.html#/settings'); pg.wait_for_timeout(1500)
    check('Nhật ký (Cài đặt): có mục, tự ghi mặc định bật', pg.locator('.readlog').count() == 1 and pg.is_checked('[data-action="readlog-auto"]') and 'Chưa ghi lần nào' in pg.text_content('.readlog-status'))
    pg.evaluate("import('/js/db.js').then(({ db }) => db.set('kv', 'readlogMeta', { error: 'scope', errorAt: Date.now() }))")
    pg.goto(f'{BASE}/index.html#/'); pg.wait_for_timeout(300); pg.goto(f'{BASE}/index.html#/settings'); pg.wait_for_timeout(800)
    check('Nhật ký (Cài đặt): thiếu quyền thì hiện nút Cấp quyền', pg.is_visible('[data-action="readlog-grant"]') and 'Cấp quyền' in pg.text_content('.readlog-status'))
    pg.uncheck('[data-action="readlog-auto"]'); pg.wait_for_timeout(300)
    off = pg.evaluate("import('/js/readlog.js').then((m) => m.autoOn())")
    check('Nhật ký (Cài đặt): tắt công tắc thì lưu lại', off is False)
    ctx2.close()


def test_smart(b):
    """v1.31.0: Kệ thông minh — 5 kệ có sẵn, kệ trống tự ẩn, sách đã dọn trong Đáng đọc lại, tắt kệ, xếp thứ tự, tự tạo kệ."""
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx.add_init_script(FAKE_SPEECH)
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'smart: {e}'))
    pg.goto(f'{BASE}/index.html#/settings'); pg.wait_for_timeout(1200)
    pg.evaluate("""(async () => { const { db } = await import('/js/db.js'); const D = 864e5, now = Date.now();
      await db.set('kv', 'library', { scannedAt: now, books: [
        { id: 'r1', name: 'Dang Doc.pdf', genre: 'Văn học', size: 1e6 },
        { id: 'f1', name: 'Quen Lau.epub', genre: 'Văn học', format: 'epub', size: 1e6 },
        { id: 'u1', name: 'Chua Mo.pdf', genre: 'Kinh tế', size: 1e6 },
        { id: 'k1', name: 'Kiem Hiep-V1.pdf', genre: 'Kiếm hiệp', size: 1e6 },
        { id: 'k2', name: 'Kiem Hiep-V2.pdf', genre: 'Kiếm hiệp', size: 1e6 },
        { id: 'd1', name: 'Doc Xong.pdf', genre: 'Kinh tế', size: 1e6 } ] });
      await db.set('progress', 'r1', { page: 5, last: 5, total: 100, updatedAt: now - 2 * D });
      await db.set('progress', 'f1', { page: 9, last: 9, total: 100, fraction: 0.09, updatedAt: now - 40 * D });
      await db.set('progress', 'k1', { page: 200, total: 200, finished: true, updatedAt: now - 1 * D });
      await db.set('progress', 'd1', { page: 50, total: 50, finished: true, updatedAt: now - 3 * D });
      await db.set('kv', 'ratings', {
        'pdf:d1': { key: 'pdf:d1', title: 'Doc Xong', scope: 'book', source: 'pdf', pending: true, updatedAt: now },
        'pdfs:Kiếm hiệp/Kiem Hiep': { key: 'pdfs:Kiếm hiệp/Kiem Hiep', title: 'Kiem Hiep', scope: 'series', source: 'pdf', score: 9, ratedAt: now, updatedAt: now },
        'pdf:gone': { key: 'pdf:gone', title: 'Sach Da Don', scope: 'book', source: 'pdf', score: 10, ratedAt: now - 99 * D, updatedAt: now } });
    })()""")
    pg.goto(f'{BASE}/index.html#/'); pg.reload(); pg.wait_for_timeout(1800)
    shelves = lambda: pg.evaluate("[...document.querySelectorAll('.shelf-sec.smart')].map(s => s.querySelector('h2').textContent.replace(/\\s+/g,' ').replace('✦','').trim() + ': ' + [...s.querySelectorAll('.shelf-t')].map(t => t.textContent).join(', '))")
    sh = shelves()
    check('Kệ thông minh: 5 kệ có sẵn, đúng sách, đúng thứ tự', sh == ['Đang đọc dở · 2: Kiem Hiep, Dang Doc', 'Bỏ quên · 1: Quen Lau', 'Chưa mở · 1: Chua Mo', 'Chờ đánh giá · 1: Doc Xong', 'Đáng đọc lại · 2: Sach Da Don, Kiem Hiep'], str(sh))
    check('Kệ thông minh: nằm trên các kệ thể loại', pg.evaluate("document.querySelector('.shelf-sec').classList.contains('smart')"))
    check('Kệ thông minh: sách đã dọn hiện mờ, ghi "đã dọn"', pg.evaluate("[...document.querySelectorAll('.shelf-item.ghost .shelf-m')].map(e => e.textContent)") == ['10/10 · đã dọn'])
    pg.click('.shelf-item.ghost'); pg.wait_for_timeout(200)
    check('Kệ thông minh: chạm sách đã dọn thì nhắc chép lại', 'đã dọn khỏi Drive' in pg.evaluate("document.querySelector('.toast')?.textContent || ''"))
    chips = pg.evaluate("[...document.querySelectorAll('.gchips .smart-chip')].map(b => b.textContent.trim())")
    check('Kệ thông minh: có nút trên thanh thể loại', len(chips) == 5 and chips[0].startswith('✦ Đang đọc dở'), str(chips))
    pg.screenshot(path='/tmp/v131_smart.png', full_page=True)
    # Tắt "Chưa mở", đưa "Đáng đọc lại" lên đầu
    pg.click('[data-action="shelf-sort"]'); pg.wait_for_timeout(200)
    check('Kệ thông minh: bảng ⇅ có 5 kệ có sẵn và nút tạo kệ', pg.evaluate("document.querySelectorAll('.sm-list li').length") == 5 and pg.is_visible('[data-sm-add]'))
    pg.screenshot(path='/tmp/v131_sort.png')
    pg.uncheck('[data-sm-on="2"]')
    for i in (4, 3, 2, 1):
        pg.click(f'.sm-list [data-smv="-1"][data-i="{i}"]')
    pg.click('[data-sm-add]'); pg.wait_for_timeout(200)
    pg.fill('#sm-name', 'Kinh tế đã xong')
    pg.select_option('#sm-genre', 'Kinh tế'); pg.select_option('#sm-status', 'done')
    pg.screenshot(path='/tmp/v131_edit.png')
    pg.click('.smart-edit [data-ok]'); pg.wait_for_timeout(200)
    check('Kệ thông minh: kệ tự tạo vào danh sách, có mô tả quy tắc', 'Kinh tế · Đã xong' in pg.text_content('.sm-list li:last-child'))
    pg.click('.shelf-sort [data-save]'); pg.wait_for_timeout(400)
    sh = shelves()
    check('Kệ thông minh: tắt kệ, xếp lại thứ tự và kệ tự tạo hiện ra', [x.split(' ·')[0] for x in sh] == ['Đáng đọc lại', 'Đang đọc dở', 'Bỏ quên', 'Chờ đánh giá', 'Kinh tế đã xong'] and sh[-1].endswith(': Doc Xong'), str(sh))
    saved = pg.evaluate("import('/js/sync.js').then(m => m.getPref('smartShelves'))")
    check('Kệ thông minh: lưu vào dữ liệu đồng bộ', [x['id'] for x in saved['list']][:2] == ['reread', 'reading'] and any(x['id'] == 'unread' and x['on'] is False for x in saved['list']) and saved['list'][-1]['rules'] == {'genre': 'Kinh tế', 'status': 'done'}, str(saved))
    # Sửa rồi xoá kệ tự tạo
    pg.click('[data-action="shelf-sort"]'); pg.wait_for_timeout(200)
    pg.click('[data-sm-edit="5"]'); pg.wait_for_timeout(200)
    check('Kệ thông minh: mở lại kệ tự tạo thì giữ điều kiện', pg.input_value('#sm-genre') == 'Kinh tế' and pg.input_value('#sm-status') == 'done')
    pg.click('.smart-edit [data-del]'); pg.click('.shelf-sort [data-save]'); pg.wait_for_timeout(300)
    check('Kệ thông minh: xoá kệ tự tạo', 'Kinh tế đã xong' not in ' '.join(shelves()))
    # Danh sách không có kệ thông minh; kệ trống tự ẩn
    pg.click('[data-action="lib-view"][data-v="list"]'); pg.wait_for_timeout(200)
    check('Kệ thông minh: kiểu Danh sách không hiện kệ ✦', pg.evaluate("document.querySelectorAll('.shelf-sec.smart, .smart-chip').length") == 0)
    pg.evaluate("localStorage.removeItem('libView')")
    pg.evaluate("import('/js/db.js').then(({ db }) => db.set('kv', 'ratings', {}))"); pg.reload(); pg.wait_for_timeout(1500)
    check('Kệ thông minh: kệ không còn sách thì tự ẩn', not any(x.startswith(('Đáng đọc lại', 'Chờ đánh giá')) for x in shelves()), str(shelves()))
    ctx.close()


def test_dna(b):
    """v1.32.0: Nếp đọc — khung giờ, độ dài phiên, ngày trong tuần, kênh đọc, nhịp hoàn thành, chân dung theo ngưỡng, chưa đủ phiên."""
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx.add_init_script(FAKE_SPEECH)
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'dna: {e}'))
    pg.goto(f'{BASE}/index.html#/stats'); pg.wait_for_timeout(1200)
    check('Nếp đọc: chưa đủ phiên thì báo cần thêm', 'Cần thêm' in pg.text_content('.dna') and '0/10' in pg.text_content('.dna'))
    res = pg.evaluate("""(async () => { const { computeDna } = await import('/js/dna.js'); const D = 864e5;
      const base = new Date(); base.setHours(0, 0, 0, 0); const now = base.getTime() + 23.5 * 3600e3;
      const at = (daysAgo, h) => base.getTime() - daysAgo * D + h * 3600e3;
      const S = [];
      for (let i = 0; i < 8; i++) S.push({ id: 'e' + i, bookId: i < 4 ? 'k1' : 'k2', genre: 'Kiếm hiệp', start: at(i, 20), end: at(i, 20) + 40 * 60e3, activeSec: 40 * 60, listenSec: i === 0 ? 40 * 60 : 0 });
      S.push({ id: 'm1', bookId: 'v1', genre: 'Văn học', start: at(1, 8), end: at(1, 8) + 6e5, activeSec: 600 });
      S.push({ id: 'm2', bookId: 'v1', genre: 'Văn học', start: at(2, 8), end: at(2, 8) + 6e5, activeSec: 600 });
      S.push({ id: 'p1', kind: 'paper', bookId: 'pp', genre: 'Kinh tế', start: at(3, 1), end: at(3, 2), activeSec: 3600 });
      S.push({ id: 'old', bookId: 'h1', genre: 'Văn học', start: at(45, 9), end: at(45, 9) + 6e5, activeSec: 600 });
      S.push({ id: 'h1b', bookId: 'h1', genre: 'Văn học', start: at(40, 9), end: at(40, 9) + 6e5, activeSec: 600 });
      S.push({ id: 'x', bookId: 'z', start: at(1, 3), end: at(1, 3) + 2e4, activeSec: 20 });
      const progress = { k1: { finished: true, finishedAt: at(0, 21) }, k2: {} };
      const d = computeDna({ sessions: S, progress, paper: { pp: { status: 'dropped' } }, range: { start: now - 50 * D, end: now }, now });
      return { n: d.n, slots: Object.fromEntries(d.slots.map(s => [s.id, Math.round(s.min)])), lens: d.lens.map(l => l.count), med: d.medianMin,
        ch: [d.channel.screen, d.channel.listen, d.channel.paper].map(x => Math.round(x * 100)), pace: d.pace, started: d.started, tags: d.tags,
        wdSum: Math.round(d.weekdays.reduce((a, w) => a + w.min, 0)) };
    })()""")
    check('Nếp đọc: bỏ phiên dưới 1 phút', res['n'] == 13, str(res['n']))
    check('Nếp đọc: khung giờ theo giờ bắt đầu, không gồm sách giấy', res['slots'] == {'dawn': 0, 'morning': 40, 'noon': 0, 'afternoon': 0, 'evening': 320, 'night': 0}, str(res['slots']))
    check('Nếp đọc: độ dài phiên và trung vị', res['lens'] == [0, 4, 8, 1] and res['med'] == 40, str(res))
    check('Nếp đọc: kênh đọc màn hình / nghe / sách giấy', res['ch'] == [76, 10, 14], str(res['ch']))
    check('Nếp đọc: ngày trong tuần cộng đủ phút', res['wdSum'] == 420, str(res['wdSum']))
    check('Nếp đọc: nhịp hoàn thành từ phiên đầu tới ngày xong', res['pace'] == {'n': 1, 'days': 4}, str(res['pace']))
    check('Nếp đọc: tỷ lệ treo (Bỏ dở + hơn 30 ngày chưa mở)', res['started'] == {'n': 5, 'hung': 2, 'finished': 1}, str(res['started']))
    check('Nếp đọc: chân dung theo ngưỡng', res['tags'] == ['Đọc tối', 'phiên dài', 'nghiêng kiếm hiệp'], str(res['tags']))
    # Hiển thị trên màn Thống kê
    pg.evaluate("""(async () => { const { db } = await import('/js/db.js'); const now = Date.now();
      for (let i = 0; i < 12; i++) await db.set('sessions', null, { id: 's' + i, bookId: 'b' + (i % 3), genre: i % 2 ? 'Văn học' : 'Truyện tranh', start: now - i * 3600e3 - 60e3, end: now - i * 3600e3, activeSec: 25 * 60 }); })()""")
    pg.reload(); pg.wait_for_timeout(1200)
    pg.click('[data-action="stats-period"][data-period="year"]'); pg.wait_for_timeout(400)
    txt = pg.text_content('.dna')
    check('Nếp đọc: hiện trên Thống kê với chân dung, 4 khối và câu đọc số liệu', pg.evaluate("document.querySelectorAll('.dna .dna-tags .pill').length") >= 2 and all(k in txt for k in ['Khung giờ', 'Độ dài phiên', 'Ngày trong tuần', 'Kênh đọc', 'Nhịp hoàn thành', '->']), txt[:200])
    pg.evaluate("document.querySelector('.dna').scrollIntoView()")
    pg.screenshot(path='/tmp/v132_dna.png', full_page=False)
    ctx.close()


def test_substack_minutes(b):
    """v1.34.0: bài Substack tính 3 phút (ngày lưu bài), đoạn hay 1 phút (ngày lưu đoạn); podcast/bài xoá không tính; streak cần ≥ 5 phút/ngày."""
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx.add_init_script(FAKE_SPEECH)
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'substack: {e}'))
    pg.goto(f'{BASE}/index.html#/stats'); pg.wait_for_timeout(1000)
    res = pg.evaluate("""(async () => { const { articleSessions, withArticles } = await import('/js/articles.js'); const { computeStats } = await import('/js/stats.js');
      const { computeDna } = await import('/js/dna.js'); const D = 864e5;
      const base = new Date(); base.setHours(0, 0, 0, 0); const now = new Date(base.getTime() + 23 * 3600e3);
      const at = (d, h) => base.getTime() - d * D + h * 3600e3;
      const arts = {
        a1: { id: 'a1', title: 'A1', readAt: at(0, 9), quotes: [{ id: 'q1', text: 'x', createdAt: at(0, 9.1) }, { id: 'q2', text: 'y', createdAt: at(1, 21) }] },
        a2: { id: 'a2', title: 'A2', readAt: at(1, 7) },
        p1: { id: 'p1', kind: 'podcast', readAt: at(0, 8), minutes: 30, quotes: [{ id: 'pq', text: 'z', createdAt: at(0, 8) }] },
        dz: { id: 'dz', deleted: true, readAt: at(0, 8) },
        a3: { id: 'a3', title: 'A3', readAt: at(2, 10) },
      };
      const v = articleSessions(arts);
      const sessions = [{ id: 'b1', bookId: 'k', genre: 'Kiếm hiệp', start: at(2, 20), end: at(2, 20) + 3 * 60e3, activeSec: 180 }];
      const st = computeStats({ sessions: withArticles(sessions, arts), progress: {}, books: [], articles: arts, period: 'week', now });
      const day = (d) => Math.round(st.daily.get(new Date(at(d, 12)).toISOString().slice(0, 10)) ?? -1);
      const dk = (await import('/js/ui.js')).dayKey;
      const daily = [0, 1, 2].map((d) => Math.round(st.daily.get(dk(at(d, 12))) || 0));
      const dna = computeDna({ sessions: withArticles(sessions, arts), progress: {}, paper: {}, range: { start: now - 10 * D, end: +now }, now: +now });
      return { n: v.length, mins: v.map((x) => x.activeSec / 60).sort().join(','), daily, streak: st.streak, longest: st.longest,
        genres: st.genreList.map((g) => g.name), last: st.last?.id || null, need: dna.n };
    })()""")
    check('Substack: bài 3′ + đoạn hay 1′, bỏ podcast và bài đã xoá', res['n'] == 5 and res['mins'] == '1,1,3,3,3', str(res))
    check('Substack: phút ghi đúng ngày lưu bài / ngày lưu đoạn', res['daily'] == [4, 4, 6], str(res['daily']))
    check('Streak: ngày dưới 5 phút không tính (hôm nay 4′, hôm qua 4′, hôm kia 6′)', res['streak'] == 0 and res['longest'] == 1, str(res))
    check('Substack: hiện thành thể loại "Bài viết", "đọc gần nhất" vẫn là phiên sách thật', 'Bài viết' in res['genres'] and res['last'] == 'b1', str(res))
    check('Substack: phiên ảo tính vào số phiên Nếp đọc', res['need'] == 6, str(res['need']))
    # Màn Thống kê: lưu 1 bài + 2 đoạn hôm nay (5′) -> đủ streak hôm nay, không cảnh báo
    pg.evaluate("""(async () => { const { db } = await import('/js/db.js'); const t = Date.now() - 60e3;
      await db.set('kv', 'articles', { u: { id: 'u', url: 'https://x.substack.com/p/a', title: 'Bài thử', source: 'x', tags: [], readAt: t, updatedAt: t,
        quotes: [{ id: 'q1', text: 'một', createdAt: t }, { id: 'q2', text: 'hai', createdAt: t }] } }); })()""")
    pg.reload(); pg.wait_for_timeout(1200)
    kpi = pg.text_content('.kpis')
    check('Thống kê: 5′ Substack hôm nay = streak 1, giờ đọc 5 phút, 3 phiên', kpi.split('ngày streak')[0].strip().endswith('1') and '5phút' in kpi.replace(' ', '') and '3phiên' in kpi.replace(' ', ''), kpi[:160])
    check('Thống kê: không cảnh báo streak khi đã đủ 5 phút', not pg.is_visible('.streak-warn'))
    check('Thống kê: ghi chú cách tính bài viết', '3 phút' in pg.text_content('[aria-label="Bài viết"]'))
    pg.evaluate("document.querySelector('.kpis').scrollIntoView()")
    pg.screenshot(path='/tmp/v134_stats.png', full_page=False)
    ctx.close()


def test_share(b):
    """v1.35.0: chia sẻ bài/podcast kèm đoạn hay đã tick ra app chat (bảng Chia sẻ của máy hoặc Sao chép)."""
    ctx = b.new_context(viewport={'width': 360, 'height': 780}, service_workers='block')
    ctx.add_init_script("window.__shared = []; navigator.share = (d) => { window.__shared.push(d); return Promise.resolve(); };")
    ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE)
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'share: {e}'))
    pg.goto(f'{BASE}/index.html#/articles'); pg.wait_for_timeout(1000)
    pure = pg.evaluate("""import('/js/articles.js').then((m) => {
      const a = { url: 'https://bala.substack.com/p/record-profit?utm_source=x&r=abc', title: 'Your bank made a record profit', source: 'bala', note: 'TAM DAC RIENG',
        quotes: [{ id: 'q1', text: ' Doan mot ', note: 'GHI CHU RIENG' }, { id: 'q2', text: 'Doan hai' }, { id: 'q3', text: 'Doan ba' }] };
      const p = { url: 'https://open.spotify.com/episode/ep9', kind: 'podcast', title: 'Tap 9', source: 'Show X', quotes: [{ id: 'p1', text: 'Y podcast', sec: 750 }] };
      return { two: m.shareText(a, ['q1', 'q3']), none: m.shareText(a, []), pod: m.shareText(p, ['p1']) }; })""")
    check('Chia sẻ: ghép đoạn đã chọn + tiêu đề + nguồn + link sạch',
          pure['two'] == '❝ Doan mot\n\n❝ Doan ba\n\n— Your bank made a record profit\n(bala · Substack)\nhttps://bala.substack.com/p/record-profit', pure['two'])
    check('Chia sẻ: không gửi ghi chú, điều tâm đắc và mã giới thiệu', 'RIENG' not in pure['two'] and 'r=abc' not in pure['two'] and 'utm' not in pure['two'])
    check('Chia sẻ: bỏ chọn hết thì chỉ còn tiêu đề + link', pure['none'].startswith('— Your bank'), pure['none'])
    check('Chia sẻ: podcast có mốc phút và nhãn 🎧', pure['pod'] == '❝ Y podcast (phút 12:30)\n\n— Tap 9\n(🎧 Show X)\nhttps://open.spotify.com/episode/ep9', pure['pod'])
    pg.evaluate("""(async () => { const { db } = await import('/js/db.js'); const t = Date.now() - 60e3;
      await db.set('kv', 'articles', {
        'https://bala.substack.com/p/rp': { id: 'https://bala.substack.com/p/rp', url: 'https://bala.substack.com/p/rp', title: 'Record profit', source: 'bala', tags: ['fin'], readAt: t, updatedAt: t,
          quotes: [{ id: 'q1', text: 'Doan mot rat dai '.repeat(12), createdAt: t }, { id: 'q2', text: 'Doan hai', createdAt: t }, { id: 'q3', text: 'Doan ba', createdAt: t }] },
        'https://z.substack.com/p/none': { id: 'https://z.substack.com/p/none', url: 'https://z.substack.com/p/none', title: 'Khong doan', source: 'z', tags: [], readAt: t - 9e5, updatedAt: t } }); })()""")
    pg.reload(); pg.wait_for_timeout(1200)
    pg.locator('[data-action="art-share"]').first.click(); pg.wait_for_timeout(300)
    n = pg.evaluate("document.querySelectorAll('dialog.share-sheet input[data-q]:checked').length")
    check('Chia sẻ: hộp mở với đủ ô tick, mặc định chọn hết', n == 3 and 'Chia sẻ (3 đoạn)' in pg.text_content('dialog.share-sheet [data-x="share"]'), str(n))
    pg.locator('dialog.share-sheet input[data-q]').nth(0).uncheck(); pg.wait_for_timeout(100)
    prev = pg.text_content('dialog.share-sheet .sh-preview')
    check('Chia sẻ: bỏ tick thì xem trước và nút cập nhật', 'Doan mot' not in prev and 'Doan hai' in prev and 'Chia sẻ (2 đoạn)' in pg.text_content('dialog.share-sheet [data-x="share"]') and '2/3' in pg.text_content('dialog.share-sheet .sh-head'))
    pg.screenshot(path='/tmp/v135_share.png')
    pg.click('dialog.share-sheet [data-x="share"]'); pg.wait_for_timeout(300)
    sent = pg.evaluate('window.__shared')
    check('Chia sẻ: gửi một khối chữ (không tách url) đúng đoạn đã chọn', len(sent) == 1 and list(sent[0].keys()) == ['text'] and sent[0]['text'].startswith('❝ Doan hai\n\n❝ Doan ba') and pg.locator('dialog.share-sheet').count() == 0, str(sent)[:200])
    pg.locator('[data-action="art-share"]').first.click(); pg.wait_for_timeout(200)
    pg.click('dialog.share-sheet [data-x="all"]'); pg.wait_for_timeout(100)
    check('Chia sẻ: nút Bỏ chọn hết → còn Chia sẻ link', pg.evaluate("document.querySelectorAll('dialog.share-sheet input[data-q]:checked').length") == 0 and 'Chia sẻ link' in pg.text_content('dialog.share-sheet [data-x="share"]'))
    pg.click('dialog.share-sheet [data-x="copy"]'); pg.wait_for_timeout(300)
    clip = pg.evaluate('navigator.clipboard.readText()')
    check('Chia sẻ: Sao chép đưa đúng nội dung vào clipboard', clip == '— Record profit\n(bala · Substack)\nhttps://bala.substack.com/p/rp', clip)
    pg.locator('[data-action="art-share"]').nth(1).click(); pg.wait_for_timeout(200)
    check('Chia sẻ: bài chưa có đoạn hay vẫn chia sẻ được tiêu đề + link', pg.locator('dialog.share-sheet input[data-q]').count() == 0 and 'Khong doan' in pg.text_content('dialog.share-sheet .sh-preview'))
    pg.click('dialog.share-sheet [data-x="cancel"]')
    # Máy không có bảng Chia sẻ (laptop): chỉ còn Sao chép
    pg.evaluate("delete Navigator.prototype.share; navigator.share = undefined;")
    pg.locator('[data-action="art-share"]').first.click(); pg.wait_for_timeout(200)
    check('Chia sẻ: không có bảng Chia sẻ thì Sao chép là nút chính', pg.locator('dialog.share-sheet [data-x="share"]').count() == 0 and 'primary' in pg.get_attribute('dialog.share-sheet [data-x="copy"]', 'class'))
    ctx.close()


GEM = {'prompts': []}


def gem_route(route):
    req = route.request
    if '/models?' in req.url or req.url.split('?')[0].endswith('/models'):
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'models': [{'name': 'models/gemini-2.5-flash', 'supportedGenerationMethods': ['generateContent']}]}))
    prompt = json.loads(req.post_data)['contents'][0]['parts'][0]['text']
    GEM['prompts'].append(prompt)
    out = 'Ghi chú thử.' if prompt.startswith('Bạn ghi chú') else '**Nhân vật đã xuất hiện**\n- An: nhân vật chính\nDiễn biến chính:\nAn lên đường.\n## Đang dừng ở đâu\nAn tới bến sông.'
    return route.fulfill(status=200, content_type='application/json', body=json.dumps({'candidates': [{'content': {'parts': [{'text': out}]}}]}))


def test_recap(b):
    """v1.33.0: Tóm tắt tới đây — chỉ gửi chữ tới chỗ đang đọc, chia đoạn + lưu ghi chú, bảng hiển thị, ẩn ở truyện tranh, gợi ý khi lâu chưa mở."""
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx.add_init_script(FAKE_SPEECH)
    ctx.route('**/generativelanguage.googleapis.com/**', gem_route)
    # ---- Chia đoạn (thuần) ----
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'recap: {e}'))
    pg.goto(f'{BASE}/index.html#/settings'); pg.wait_for_timeout(800)
    pl = pg.evaluate("""import('/js/recap.js').then(({ plan }) => [plan({ kind: 'pdf', last: 95 }), plan({ kind: 'pdf', last: 40 }), plan({ kind: 'epub', cur: 3, page: 77, sizes: [200000, 150000, 50000, 400000, 10000] })]
      .map(p => ({ b: p.blocks.map(x => x.key), t: [p.tail.units[0], p.tail.units[p.tail.units.length - 1]], w: p.where })))""")
    check('Tóm tắt: PDF chia đoạn 40 trang, phần dở gửi nguyên văn', pl[0] == {'b': ['p1-40', 'p41-80'], 't': [81, 95], 'w': 'trang 95'} and pl[1] == {'b': [], 't': [1, 40], 'w': 'trang 40'}, str(pl[:2]))
    check('Tóm tắt: EPUB gom chương theo dung lượng, ranh giới cố định', pl[2] == {'b': ['s0-1'], 't': [2, 3], 'w': 'trang quy đổi 77'}, str(pl[2]))
    # Ghi chú đoạn đã đọc chỉ gọi Gemini một lần
    calls = pg.evaluate("""(async () => { const { makeRecap } = await import('/js/recap.js'); let n = []; const gen = async (k, p) => { n.push(p.startsWith('Bạn ghi chú') ? 'note' : 'final'); return { text: 'ok', model: 'm' }; };
      const src = { kind: 'pdf', last: 85, total: 200, pageText: async (i) => 'Trang ' + i + ' nội dung.' };
      await makeRecap({ key: 'k', bookId: 'x', title: 'T', src, gen }); const a = n.slice(); n = [];
      await makeRecap({ key: 'k', bookId: 'x', title: 'T', src, gen }); return [a, n]; })()""")
    check('Tóm tắt: ghi chú đoạn đã đọc lưu lại, lần sau không gửi lại', calls == [['note', 'note', 'final'], ['final']], str(calls))
    pg.close()
    # ---- PDF: chỉ lấy chữ tới trang đang hiện ----
    pg = open_reader(ctx, 'pdf')
    pg.evaluate("R.goTo(2)"); pg.wait_for_timeout(600)
    r = pg.evaluate("""(async () => { const src = await R.recapSource(); const { makeRecap } = await import('/js/recap.js'); let prompt = '';
      await makeRecap({ key: 'k', bookId: 'pdfx', title: 'Thử', src, gen: async (k, p) => { prompt = p; return { text: 'ok', model: 'm' }; } });
      return { last: src.last, p1: await src.pageText(1), p3: await src.pageText(3), prompt }; })()""")
    probe3 = r['p3'][:40]
    check('Tóm tắt (PDF): gửi chữ tới trang đang đọc, không gửi trang sau', r['last'] == 2 and r['p1'][:30] in r['prompt'] and probe3 and probe3 not in r['prompt'], f"last={r['last']} p3={probe3!r}")
    check('Tóm tắt: lời nhắc cấm dùng hiểu biết có sẵn và yêu cầu 3 phần', 'TUYỆT ĐỐI không dùng hiểu biết có sẵn' in r['prompt'] and 'Đang dừng ở đâu' in r['prompt'] and 'dừng ở trang 2' in r['prompt'])
    check('Tóm tắt (PDF): bỏ số trang/tiêu đề lặp khỏi chữ gửi đi', not any(x.strip().isdigit() for x in r['p1'].split('  ')))
    pg.evaluate("R.setKind ? R.setKind('manga') : null"); pg.evaluate("document.querySelector('.rd').dataset.kind = 'manga'"); pg.wait_for_timeout(200)
    check('Tóm tắt: ẩn nút ở chế độ Truyện tranh', not pg.is_visible('.rd-recap-btn'))
    pg.close()
    # ---- EPUB: chương trước lấy trọn, chương đang mở chỉ tới chỗ đang hiện ----
    pg = open_reader(ctx, 'epub')
    e = pg.evaluate("""(async () => { const s0 = await R.recapSource(); const c0 = await s0.sectionText(s0.cur);
      await R.view.renderer.nextSection(); await new Promise(r => setTimeout(r, 800));
      const s1 = await R.recapSource(); return { cur0: s0.cur, c0, cur1: s1.cur, full0: await s1.sectionText(s0.cur), n: s1.sizes.length }; })()""")
    check('Tóm tắt (EPUB): chương trước lấy trọn, chương đang mở chỉ tới chỗ đang hiện', e['cur1'] == e['cur0'] + 1 and len(e['full0']) > 50 and len(e['full0']) >= len(e['c0']), str({k: (v if not isinstance(v, str) else len(v)) for k, v in e.items()}))
    pg.close()
    # ---- Trong app: nút, bảng tóm tắt, lưu và mở lại, gợi ý khi lâu chưa mở ----
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'recap-app: {e}'))
    pg.goto(f'{BASE}/index.html#/'); pg.wait_for_timeout(1000)
    pg.evaluate("""(async () => { const { db } = await import('/js/db.js'); await db.set('kv', 'settings', { geminiKey: 'test-key', rootFolder: 'Đọc sách' });
      await db.set('kv', 'library', { scannedAt: Date.now(), books: [{ id: 'rb', name: 'Truyen Chu.pdf', genre: 'Văn học', size: 50000 }] });
      await db.set('progress', 'rb', { page: 2, last: 2, total: 3, updatedAt: Date.now() - 10 * 864e5 });
      const blob = await (await fetch('/tests/samples/book.pdf')).blob(); const m = await import('/js/storage.js'); await m.saveLocal('rb', blob); })()""")
    pg.reload(); pg.wait_for_timeout(1200)
    GEM['prompts'].clear()
    pg.evaluate("location.hash = '#/read/rb'"); pg.wait_for_timeout(3500)
    t = pg.evaluate("document.querySelector('.toast.show')?.textContent || ''")
    check('Tóm tắt: mở lại cuốn hơn 7 ngày chưa đọc thì gợi ý, chưa gọi Gemini', '10 ngày' in t and 'Tóm tắt tới đây' in t and not GEM['prompts'], t)
    pg.click('.toast-btn'); pg.wait_for_timeout(2500)
    html = pg.inner_html('dialog.recap .recap-text') if pg.locator('dialog.recap .recap-text').count() else ''
    check('Tóm tắt: bảng hiện 3 phần, bỏ ký hiệu Markdown', html.count('<h3>') == 3 and '<li>An: nhân vật chính</li>' in html and '**' not in html and '#' not in html, html[:200])
    check('Tóm tắt: ghi rõ tóm tắt tới trang nào', 'Tới trang 2' in pg.text_content('dialog.recap'))
    pg.screenshot(path='/tmp/v133_recap.png')
    n = len(GEM['prompts'])
    pg.click('dialog.recap [data-close]'); pg.wait_for_timeout(200)
    pg.evaluate("document.querySelector('.rd-recap-btn').click()"); pg.wait_for_timeout(800)
    check('Tóm tắt: mở lại đúng chỗ thì hiện bản đã lưu, không gọi Gemini', len(GEM['prompts']) == n and pg.locator('dialog.recap h3').count() == 3 and pg.text_content('dialog.recap [data-make]') == 'Tạo lại')
    ctx.close()


HIDE = "Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'))"
SHOW = "Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange'))"


def test_v1351(b):
    # ---- Khởi động: IndexedDB treo lần đầu thì tự thử lại, app vẫn mở ----
    ctx = b.new_context(viewport={'width': 820, 'height': 1180}, service_workers='block')
    ctx.add_init_script("(() => { const o = indexedDB.open.bind(indexedDB); let n = 0; indexedDB.open = (...a) => { n += 1; window.__idbOpens = n; if (n === 1) return {}; return o(...a); }; })()")
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'v1351-idb: {e}'))
    pg.goto(f'{BASE}/index.html#/'); pg.wait_for_timeout(6500)
    check('Khởi động: IndexedDB treo lần đầu thì tự mở lại, app vẫn hiện', pg.evaluate("window.__idbOpens") >= 2 and pg.evaluate("window.__booted === true") and pg.locator('.boot-fail').count() == 0, str(pg.evaluate("window.__idbOpens")))
    ctx.close()
    # ---- Khởi động: IndexedDB treo hẳn (vừa quay về từ Google) thì hiện thẻ Tải lại, không để màn trắng ----
    ctx = b.new_context(viewport={'width': 820, 'height': 1180}, service_workers='block')
    ctx.add_init_script("indexedDB.open = () => ({}); indexedDB.databases = () => new Promise(() => {});")
    pg = ctx.new_page()
    pg.goto(f'{BASE}/index.html#access_token=abc&state=1-2-3-4&expires_in=3599&scope=x'); pg.wait_for_timeout(11000)
    txt = pg.inner_text('#app')
    check('Khởi động: treo khi nhận kết quả đăng nhập → hiện thẻ "App chưa mở được" + bước đang dừng', 'App chưa mở được' in txt and 'nhận kết quả đăng nhập Google' in txt and pg.locator('[data-boot="reload"]').count() == 1, txt[:200])
    pg.screenshot(path='/tmp/v1351_bootfail.png')
    ctx.close()
    # ---- Đăng nhập kiểu chuyển trang (iPad): hiện lớp "Đang mở trang đăng nhập Google…" trước khi rời app ----
    ctx = b.new_context(viewport={'width': 820, 'height': 1180}, service_workers='block',
                        user_agent='Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
    ctx.route('https://accounts.google.com/**', lambda r: r.fulfill(status=200, content_type='text/html', body='<p>google</p>'))
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(f'v1351-auth: {e}'))
    pg.goto(f'{BASE}/index.html#/'); pg.wait_for_timeout(1200)
    seen = []
    pg.expose_function('__seen', lambda t: seen.append(t))
    pg.evaluate("new MutationObserver(() => { const o = document.querySelector('.auth-leaving'); if (o) window.__seen(o.textContent); }).observe(document.body, { childList: true })")
    with pg.expect_navigation():
        pg.evaluate("void import('/js/auth.js').then((m) => m.signIn())")
    check('Đăng nhập (iPad): báo "Đang mở trang đăng nhập Google…" rồi chuyển sang Google', any('Đang mở trang đăng nhập Google' in x for x in seen) and 'accounts.google.com' in pg.url and 'redirect_uri=' in pg.url, f'{seen} {pg.url[:80]}')
    ctx.close()
    # ---- Giọng Google khi tắt màn hình: lỗi mạng tạm thời thì thử lại, không đổi sang giọng của máy ----
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx.add_init_script(FAKE_SPEECH)
    flaky = {'n': 0}
    def route_flaky(r):
        if '/voices' not in r.request.url and flaky['n'] > 0:
            flaky['n'] -= 1
            return r.fulfill(status=500, content_type='application/json', body=json.dumps({'error': {'message': 'backend error'}}))
        return tts_route(r)
    ctx.route('https://texttospeech.googleapis.com/**', route_flaky)
    pg = open_reader(ctx, 'pdf', '&cloud=1')
    pg.evaluate("document.querySelector('.rd-tts-btn').click()"); pg.wait_for_timeout(1500)
    pg.evaluate(HIDE)
    pg.evaluate("R.tts.pause(); R.tts.clips.clear(); R.goTo(1)"); pg.wait_for_timeout(800)
    flaky['n'] = 1
    n0 = len(TTS['requests'])
    pg.evaluate("R.tts.play()"); pg.wait_for_timeout(400)
    hold = pg.evaluate("[!!R.tts.hold && !R.tts.hold.paused, R.tts.engine, R.tts.playing, R.tts.retries]")
    pg.wait_for_timeout(2000)
    st = pg.evaluate("[R.tts.engine, R.tts.playing, R.tts.retries, window.__spoken.length]")
    check('Google (tắt màn hình): lỗi tạm thời thì giữ âm thanh im lặng chờ và thử lại', hold[0] and hold[1] == 'cloud' and hold[2] and hold[3] == 1 and st[0] == 'cloud' and st[1] and st[2] == 0 and st[3] == 0 and len(TTS['requests']) > n0, f'{hold} {st}')
    check('Google: đang phát thật thì tắt âm thanh giữ chỗ', pg.evaluate("R.tts.hold.paused"))
    # Lỗi cứng khi tắt màn hình: dừng (không đổi giọng máy), mở màn hình thì báo lý do + nút Nghe tiếp
    pg.evaluate("R.tts.pause(); R.tts.clips.clear(); R.goTo(1)"); pg.wait_for_timeout(800)
    TTS['fail'] = 403
    pg.evaluate("R.tts.step(1); R.tts.play()"); pg.wait_for_timeout(800)
    check('Google (tắt màn hình): key bị từ chối thì dừng hẳn, không chuyển giọng máy rồi im', pg.evaluate('R.tts.engine') == 'cloud' and not pg.evaluate('R.tts.playing') and len(pg.evaluate('window.__spoken')) == 0)
    TTS['fail'] = None
    pg.evaluate(SHOW); pg.wait_for_timeout(200)
    t = pg.evaluate("document.querySelector('.toast.show')?.textContent || ''")
    check('Google: mở màn hình thì báo lúc dừng, lý do và nút Nghe tiếp', 'Nghe sách đã dừng lúc' in t and 'API key' in t and 'Nghe tiếp' in t, t)
    check('Google: lưu lý do dừng trên máy để chẩn đoán', 'API key' in (pg.evaluate("localStorage.getItem('ttsLastStop')") or ''))
    pg.click('.toast-btn'); pg.wait_for_timeout(700)
    check('Google: bấm Nghe tiếp thì nghe lại bằng giọng Google', pg.evaluate('R.tts.engine') == 'cloud' and pg.evaluate('R.tts.playing') and not pg.evaluate('R.tts.audio.paused'))
    # Máy tự dừng âm thanh khi tắt màn hình (vd. tiết kiệm pin, ngắt tai nghe) → báo khi mở lại
    pg.evaluate("R.tts.pause(); R.goTo(1)"); pg.wait_for_timeout(800)
    pg.evaluate("window.__dur = 100000; R.tts.play()"); pg.wait_for_timeout(700)
    pg.evaluate(HIDE)
    pg.evaluate("R.tts.audio.pause()"); pg.wait_for_timeout(200)
    pg.evaluate(SHOW); pg.wait_for_timeout(200)
    t = pg.evaluate("document.querySelector('.toast.show')?.textContent || ''")
    check('Google: máy tự dừng âm thanh lúc tắt màn hình thì báo khi mở lại', 'máy tạm dừng âm thanh' in t, t)
    pg.close()
    ctx.close()


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=chrome_path(), args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': 412, 'height': 860}, service_workers='block')
    ctx.add_init_script(FAKE_SPEECH)
    ctx.add_init_script(OPEN_GROUPS)
    test_pdf(ctx)
    test_cbz(ctx)
    test_epub(ctx)
    test_prev_sentence(ctx)
    test_resume(ctx)
    test_settings(ctx)
    test_theme(ctx)
    test_library(ctx)
    test_quotes(ctx)
    test_ui_v119(ctx)
    ctx.close()
    test_groups(b)
    test_smart(b)
    test_dna(b)
    test_substack_minutes(b)
    test_share(b)
    test_recap(b)
    test_spread(b)
    test_crop(b)
    test_sync(b)
    test_readlog(b)
    test_cloud(b)
    test_v1351(b)
    b.close()
srv.shutdown()

check('Không có lỗi JavaScript', not errs, '\n'.join(errs[:5]))
print('\nKẾT QUẢ:', 'ĐẠT HẾT' if not fails else f'{len(fails)} lỗi: {fails}')
sys.exit(1 if fails else 0)
