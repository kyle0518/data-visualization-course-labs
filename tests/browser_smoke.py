"""Optional browser regression test; serves the existing files on loopback only."""
import argparse
import csv
import io
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def smoke(browser, url, width, height):
    page = browser.new_page(viewport={"width": width, "height": height})
    page.set_default_timeout(5000)
    errors = []
    requests = []
    page.on("request", lambda request: requests.append(request.url))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.continue_()
               if route.request.url.startswith(url) else route.abort())
    page.goto(url)
    total = page.locator("#total")
    year = page.locator("#selectYearButton")
    district = page.locator("#district")
    kind = page.locator("#selectCaseButton")
    export = page.locator("#export")
    expect(total).to_have_text("8,773")
    expect(page.locator("#map path")).to_have_count(12)
    expect(page.locator("#quality")).to_contain_text("8,774")
    if url.endswith("/dist/"):
        assert url + "summary.json" in requests
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    if os.getenv("SCREENSHOT_DIR"):
        path = Path(os.environ["SCREENSHOT_DIR"]) / f"taipei-{width}.png"
        page.screenshot(path=path, full_page=True)
    year.select_option("2018")
    expect(total).to_have_text("1,703")
    kind.select_option("自行車竊盜")
    expect(total).to_have_text("312")
    area = page.locator('#map path[data-area="大安區"]')
    area.press("Enter")
    expect(district).to_have_value("大安區")
    expect(total).to_have_text("59")
    assert "district=" in page.url and "2018-01-01" in page.url
    page.reload()
    expect(total).to_have_text("59")
    expect(page.locator("#linechart circle")).to_have_count(12)
    for table in ("#heatmapDP", "#heatmapCP"):
        expect(page.locator(table + " tfoot td:last-child")).to_have_text("59")
    expect(page.locator("#trend button")).to_have_count(1)
    with page.expect_download() as download:
        export.click()
    text = download.value.path().read_text(encoding="utf-8-sig")
    rows = list(csv.reader(io.StringIO(text)))
    assert len(rows) == 2
    assert rows[1][:5] == ["2018-01-01", "2018-12-31", "自行車竊盜", "大安區", "59"]
    assert sum(map(int, rows[1][5:])) == 59
    area.press("Space")
    expect(total).to_have_text("312")
    year.select_option("2013")
    expect(total).to_have_text("0")
    expect(export).to_be_disabled()
    expect(page.locator("#empty")).to_be_visible()
    page.locator("#from").fill("2022-01-01")
    expect(page.locator("#error")).to_be_visible()
    expect(page.locator("#results")).to_be_hidden()
    page.locator("#reset").click()
    expect(total).to_have_text("8,773")
    page.locator("#trend button").filter(has_text="2018").click()
    expect(total).to_have_text("1,703")
    page.locator("#barchart button").filter(has_text="自行車竊盜").click()
    expect(total).to_have_text("312")
    page.route("**/Taipei.json", lambda route: route.abort())
    page.reload()
    expect(page.locator("#loading")).to_contain_text("資料載入失敗")
    expect(export).to_be_disabled()
    if url.endswith("/dist/"):
        page.route("**/summary.json", lambda route: route.abort())
        page.unroute("**/Taipei.json")
        page.reload()
        expect(page.locator("#loading")).to_contain_text("資料載入失敗")
        assert not any(".csv" in u for u in requests), requests
    assert not errors, errors
    page.close()
    print(f"{width}x{height}: OK")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", action="store_true", help="verify the address-free Pages build")
    static = parser.parse_args().dist
    if static:
        assert (ROOT / "dist/index.html").is_file(), "run node build-pages.mjs first"
    handler = partial(QuietHandler, directory=ROOT)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as p:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            for size in [(1240, 920), (390, 844)]:
                url = f"http://127.0.0.1:{server.server_port}/"
                smoke(browser, url + ("dist/" if static else ""), *size)
        finally:
            browser.close()
            server.shutdown()
