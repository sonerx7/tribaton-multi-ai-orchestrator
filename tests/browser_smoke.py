"""Optional offline dashboard regression. Run python tests/browser_smoke.py with Playwright installed."""
import os
import sys
import threading
from http.server import ThreadingHTTPServer

from playwright.sync_api import expect, sync_playwright
from isolated_tribaton import load_test_cli


def check(page, base, tb):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)
    page.goto(base + "?tab=settings&lang=tr&session=chat-a")
    picker = page.locator(".chatPicker")
    toggle = page.locator(".chatControl .switch")
    profile = page.locator(".chatControl select.optLimit")
    pending = page.locator(".chatControl .optWarn")
    confirm = page.locator("#sheet .sheetrow button")
    expect(picker).to_have_value("chat-a")
    expect(toggle).to_have_attribute("aria-checked", "true")
    if os.environ.get("TRIBATON_SCREENSHOT"):
        page.screenshot(path=os.environ["TRIBATON_SCREENSHOT"])
    toggle.click()
    expect(confirm).to_have_count(2)
    expect(confirm).to_have_text(["Sıraya al", "Uygula"])
    confirm.first.click()
    expect(pending).to_contain_text("active-a")
    expect(toggle).to_be_disabled()
    pending.locator("button").first.click()
    expect(toggle).to_be_enabled()
    toggle.click()
    confirm.last.click()
    expect(toggle).to_have_attribute("aria-checked", "false")
    assert tb.load_job("active-a")["status"] == "running"
    picker.select_option("chat-b")
    expect(toggle).to_have_attribute("aria-checked", "true")
    profile.select_option("quality")
    expect(profile).to_have_value("quality")
    page.reload()
    expect(picker).to_have_value("chat-a")
    expect(toggle).to_have_attribute("aria-checked", "false")
    picker.select_option("chat-b")
    expect(profile).to_have_value("quality")
    picker.select_option("chat-a")
    toggle.click()  # turning a chat on never waits for its running jobs
    expect(toggle).to_have_attribute("aria-checked", "true")
    expect(pending).to_have_count(0)
    assert tb.load_job("active-a")["status"] == "running"
    tb.save_job(dict(tb.load_job("active-a"), status="verified", ended=tb.now()))
    for width in (320, 360, 460, 600, 800, 960, 1280):
        page.set_viewport_size(dict(width=width, height=760))
        for selector in ("header", "#tabs"):
            assert page.locator(selector).evaluate("el => el.scrollWidth <= el.clientWidth + 1"), (selector, width)
        assert page.locator("#main").evaluate("el => el.scrollWidth <= el.clientWidth + 1"), width
    page.locator("#lang").click()
    expect(page.locator("html")).to_have_attribute("lang", "en")
    page.locator(".optSection .speed").first.click()
    expect(page.locator(".optSection .speed").first).to_have_attribute("aria-pressed", "true")
    page.goto(base + "?demo=1&selftest=1")
    page.wait_for_function("document.title.startsWith('SELFTEST')", timeout=30000)
    assert page.title() == "SELFTEST OK", page.title()
    assert not errors, errors
    print("Dashboard chat isolation, wait/cancel/force, profile, resize and built-in self-test passed")


def main():
    tb = load_test_cli()
    tb.save_json(tb.SESSIONS, {"chat-" + key: dict(title="Aynı proje · Arayüz", named=tb.now(), lead="codex",
                                                 cwd=str(tb.HOME)) for key in ("a", "b")})
    tb.save_job(dict(id="active-a", session="chat-a", worker="codex", name="Ayrı iş", tier="medium", status="running",
                     project="Demo", created=tb.now(), started=tb.now(), runner_pid=os.getpid(), workdir=str(tb.HOME)))
    with ThreadingHTTPServer(("127.0.0.1", 0), tb.Handler) as server, sync_playwright() as pw:
        base = f"http://127.0.0.1:{server.server_port}/"
        engine = getattr(pw, sys.argv[1] if len(sys.argv) > 1 else "chromium")
        browser = engine.launch(headless=True, executable_path=os.environ.get("TRIBATON_TEST_BROWSER"))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            page = browser.new_page(viewport={"width": 460, "height": 760})
            page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
            check(page, base, tb)
        finally:
            browser.close()
            server.shutdown()


if __name__ == "__main__":
    main()
