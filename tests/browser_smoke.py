"""Optional end-to-end browser test. Requires Python Playwright and Chromium."""
import os, socket, subprocess, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
s=socket.socket();s.bind(("127.0.0.1",0));port=s.getsockname()[1];s.close()
base=f"http://127.0.0.1:{port}/"
with tempfile.TemporaryDirectory() as data:
    subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-f","lavfi","-i","color=c=blue:s=320x180:r=15","-t","2","-c:v","libx264","-pix_fmt","yuv420p",str(Path(data)/"clip.mp4")],check=True)
    proc=subprocess.Popen(["node","server.mjs"],cwd=ROOT,env={**os.environ,"PORT":str(port),"HOST":"127.0.0.1","FRAME_DATA_DIR":data,"FRAME_ADMIN_PASSWORD":"FrameAdmin2026!","FRAME_SECURE_COOKIE":"0"})
    try:
        time.sleep(.6)
        with sync_playwright() as p:
            launch={"headless":True,"args":["--no-sandbox","--disable-dev-shm-usage"]}
            if os.getenv("FRAME_CHROMIUM"):
                launch["executable_path"]=os.environ["FRAME_CHROMIUM"]
                launch["args"]+=["--disable-gpu","--single-process"]
            browser=p.chromium.launch(**launch)
            page=browser.new_page(viewport={"width":1440,"height":900})
            errors=[]; console=[]
            page.on("pageerror",lambda e:errors.append(str(e)))
            page.on("console",lambda m:console.append(m.text) if m.type=="error" else None)
            page.goto(base)
            expect(page.get_by_role("heading",name="Пока нет видео")).to_be_visible()
            expect(page.locator(".video-card")).to_have_count(0)
            page.get_by_role("button",name="Войти",exact=True).click()
            page.get_by_role("button",name="Пользователь",exact=True).click()
            expect(page.locator("#email")).to_have_value("demo@frame.local")
            page.locator("#authForm").get_by_role("button",name="Войти",exact=True).click()
            expect(page.locator("#account")).to_contain_text("Frame Studio")
            expect(page.locator(".video-card")).to_have_count(0)
            page.get_by_role("button",name="Выйти",exact=True).click()
            expect(page.get_by_role("button",name="Войти",exact=True)).to_be_visible()
            page.get_by_role("button",name="Войти",exact=True).click()
            page.get_by_role("button",name="Регистрация",exact=True).click()
            page.locator("#name").fill("Студент")
            page.locator("#email").fill("browser@example.test")
            page.locator("#password").fill("BrowserTest2026")
            page.get_by_role("button",name="Зарегистрироваться",exact=True).click()
            expect(page.locator("#modal")).not_to_be_visible()
            page.locator("#account").get_by_role("button",name="Загрузить",exact=True).click()
            page.locator("#videoFile").set_input_files(str(Path(data)/"clip.mp4"))
            expect(page.locator("#uploadSubmit")).to_be_enabled(timeout=15000)
            expect(page.locator("#uploadPreview")).to_be_visible()
            page.locator("#videoTitle").fill("Браузерная проверка")
            page.locator("#videoDescription").fill("Загруженное видео")
            page.locator("#uploadSubmit").click()
            expect(page.get_by_role("heading",name="Браузерная проверка")).to_be_visible(timeout=15000)
            uploaded=page.url
            page.locator("#player").evaluate("(v)=>v.play()")
            for _ in range(50):
                if page.locator("#player").evaluate("(v)=>v.currentTime")>0.3: break
                page.wait_for_timeout(100)
            assert page.locator("#player").evaluate("(v)=>v.currentTime")>0.3
            expect(page.locator("#commentForm")).to_be_visible()
            page.get_by_role("button",name="Нравится",exact=True).click()
            expect(page.get_by_role("button",name="Нравится",exact=True)).to_have_attribute("aria-pressed","true")
            page.get_by_role("button",name="Не нравится",exact=True).click()
            expect(page.get_by_role("button",name="Не нравится",exact=True)).to_have_attribute("aria-pressed","true")
            page.locator("#commentBody").fill("Проверка комментария")
            page.get_by_role("button",name="Отправить",exact=True).click()
            expect(page.locator(".comment")).to_contain_text("Проверка комментария")
            assert page.locator("#videoCategory").count() == 0
            page.get_by_role("link",name="Каталог",exact=True).click()
            page.locator("#searchInput").fill("БРАУЗЕРНАЯ")
            page.locator("#searchInput").press("Enter")
            expect(page.locator(".video-card")).to_have_count(1)
            page.locator("#searchInput").fill("")
            page.locator("#searchInput").press("Enter")
            page.get_by_role("link",name="Мои видео").click()
            expect(page.locator(".video-card")).to_have_count(1)
            expect(page.locator(".video-card")).to_contain_text("Браузерная проверка")
            print("Real browser upload, auto poster, uploaded media playback, my videos: PASS",flush=True)
            page.get_by_role("button",name="Выйти",exact=True).click()
            expect(page.get_by_role("button",name="Войти",exact=True)).to_be_visible()
            page.get_by_role("button",name="Войти",exact=True).click()
            page.get_by_role("button",name="Администратор",exact=True).click()
            expect(page.locator("#email")).to_have_value("admin@frame.local")
            page.locator("#authForm").get_by_role("button",name="Войти",exact=True).click()
            page.get_by_role("link",name="Модерация").click()
            row=page.locator(".admin-row").filter(has_text="Браузерная проверка")
            expect(row).to_be_visible()
            row.locator("select").select_option("blocked")
            row.locator("input").fill("Тест ограничения")
            row.get_by_role("button",name="Сохранить").click()
            expect(row.locator(".status")).to_have_text("Заблокировано")
            page.get_by_role("button",name="Выйти",exact=True).click()
            expect(page.get_by_role("button",name="Войти",exact=True)).to_be_visible()
            expect(page.get_by_role("heading",name="Смотреть",exact=True)).to_be_visible()
            page.goto(uploaded)
            expect(page.get_by_role("heading",name="Не удалось открыть раздел")).to_be_visible()
            expect(page.locator(".empty")).to_contain_text("Видео ограничено")
            print("Admin restrictions via UI, guest blocked playback: PASS",flush=True)
            page.goto(base)
            page.set_viewport_size({"width":390,"height":844})
            expect(page.locator(".video-card")).to_have_count(0)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.get_by_role("button",name="Войти",exact=True).click()
            expect(page.locator("#modal")).to_be_visible()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.locator("#modal").get_by_role("button",name="Закрыть").click()
            page.set_viewport_size({"width":720,"height":1440})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            print("390×844 and 720×1440 responsive layouts: PASS",flush=True)
            assert not errors,errors
            # The intentionally blocked API request logs a 403. No other unexpected errors allowed.
            unexpected=[x for x in console if "403" not in x]
            assert not unexpected,unexpected
            print("BROWSER SMOKE PASSED",flush=True)
            browser.close()
    finally:
        proc.terminate();proc.wait()
