"""Optional browser regression test; serves the existing files on loopback only."""
import argparse
import csv
import io
import os
import re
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
    public = url.endswith("/dist/monthly/")
    scope = url.removesuffix("monthly/") if public else url
    page.route("**/*", lambda route: route.continue_()
               if route.request.url.startswith(scope) else route.abort())
    page.goto(url)
    total = page.locator("#total")
    year = page.locator("#selectYearButton")
    district = page.locator("#district")
    kind = page.locator("#selectCaseButton")
    export = page.locator("#export")
    expect(total).to_have_text("3,948" if public else "8,773")
    assert page.evaluate("window.d3.version") == "5.16.0"
    assert scope + "vendor/d3.v5.16.0.min.js" in requests
    expect(page.locator("#map .district-shapes path")).to_have_count(12)
    assert page.locator("#map .district-shapes path").evaluate_all('''paths => paths.every(p => {
        const {x,y,width,height} = p.getBBox();
        return x >= 7.9 && y >= 7.9 && width > 0 && height > 0
            && x+width <= 432.1 && y+height <= 532.1;
    })''')
    expect(page.locator("#map .district-labels text")).to_have_count(12)
    assert page.locator("#trend .trend-axis--y .tick").count() >= 2
    assert page.locator("#trend .trend-axis--x .tick").count() >= 8
    expect(page.locator("#areaRanking .rank-bar")).to_have_count(12)
    expect(page.locator("#barchart .rank-bar")).to_have_count(6)
    expect(page.locator("#legend span")).to_have_count(6)
    expect(page.locator("#areaRanking button")).to_have_count(12)
    expect(page.locator("#from")).to_have_attribute("type", "month" if public else "date")
    if public:
        expect(page.locator("#release")).to_contain_text("至少 5 件")
        expect(page.locator("#monthlyPanel")).to_be_visible()
        expect(page.locator("#timePanel")).to_be_hidden()
        expect(page.locator("#calendar tbody tr")).to_have_count(8)
        assert "8,773" not in page.locator("body").inner_text()
    else:
        expect(page.locator("#quality")).to_contain_text("8,774")
        expect(page.locator("#timePanel")).to_be_visible()
        expect(page.locator("#monthlyPanel")).to_be_hidden()
    if public:
        assert url + "summary.json" in requests
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    if os.getenv("SCREENSHOT_DIR"):
        path = Path(os.environ["SCREENSHOT_DIR"]) / f"taipei-{width}.png"
        page.screenshot(path=path, full_page=True)
    # Every geographic path remains a keyboard target, with stable focus.
    paths = page.locator("#map [role=button]")
    for i in range(paths.count()):
        node = paths.nth(i)
        name = node.get_attribute("data-area")
        node.focus()
        expect(page.locator("#mapHint")).to_contain_text(name)
        node.press("Enter")
        expect(district).to_have_value(name)
        expect(node).to_be_focused()
        expect(node).to_have_attribute("aria-pressed", "true")
        node.press("Space")
        expect(district).to_have_value("")
    year.select_option("2018")
    expect(total).to_have_text("959" if public else "1,703")
    kind.select_option("自行車竊盜")
    expect(total).to_have_text("98" if public else "312")
    area = page.locator('#map path[data-area="大安區"]')
    area.focus()
    expect(page.locator("#mapHint")).to_contain_text("大安區")
    expect(page.locator('#areaRanking [data-area="大安區"].inspecting')).to_have_count(1)
    area.press("Enter")
    expect(district).to_have_value("大安區")
    expect(total).to_have_text("39" if public else "59")
    assert "district=" in page.url and "2018-01" in page.url
    expect(page.locator("#topDistrict")).to_contain_text("39.8%" if public else "18.9%")
    expect(page.locator('#map path[data-area="中山區"]')).to_have_attribute(
        "aria-label", "中山區 · 17 件" if public else "中山區 · 36 件")
    expect(page.locator('#barchart [data-key="住宅竊盜"]')).to_contain_text("37" if public else "54")
    page.reload()
    expect(total).to_have_text("39" if public else "59")
    expect(year).to_have_value("2018")
    expect(page.locator("#monthTrend [role=button]")).to_have_count(12)
    assert page.locator("#monthTrend .trend-axis--x .tick").count() == 12
    timeline = page.locator("#monthTrendWrap")
    if width < 400:
        assert timeline.evaluate("e => e.scrollWidth > e.clientWidth")
    if public:
        expect(page.locator("#calendar tbody button")).to_have_count(5)
        expect(page.locator("#calendar tbody td:last-child")).to_have_text("39")
        expect(page.locator("#linechart circle")).to_have_count(0)
    else:
        expect(page.locator("#linechart circle")).to_have_count(12)
        expect(page.locator("#linechart .period-axis--x .tick")).to_have_count(12)
        expect(page.locator("#linechart .period-line")).to_have_attribute("d", re.compile(r"^M.+"))
        point = page.locator('#linechart [data-period="16–18"]')
        point.press("Enter")
        expect(page.locator("#periodDetail")).to_contain_text("8 件")
        for table in ("#heatmapDP", "#heatmapCP"):
            expect(page.locator(table + " tfoot td:last-child")).to_have_text("59")
            expect(page.locator(table + ' thead [aria-pressed="true"]')).to_have_text("16–18")
        page.locator("#clearPeriod").click()
        expect(point).to_have_attribute("aria-pressed", "false")
    expect(page.locator("#trend [role=button]")).to_have_count(1)
    with page.expect_download() as download:
        export.click()
    text = download.value.path().read_text(encoding="utf-8-sig")
    rows = list(csv.reader(io.StringIO(text)))
    assert len(rows) == 2
    if public:
        assert rows[1] == ["2018-01", "2018-12", "自行車竊盜", "大安區", "39"]
        page.locator('#calendar [data-month="2018-05"]').click()
    else:
        assert rows[1][:5] == ["2018-01-01", "2018-12-31", "自行車竊盜", "大安區", "59"]
        assert sum(map(int, rows[1][5:])) == 59
        page.locator("#monthTrend [role=button]").nth(4).press("Enter")
    expect(total).to_have_text("10")
    expect(page.locator("#from")).to_have_value("2018-05" if public else "2018-05-01")
    expect(page.locator("#to")).to_have_value("2018-05" if public else "2018-05-31")
    page.locator("#zoomOut").click()
    expect(total).to_have_text("39" if public else "59")
    area.press("Space")
    expect(total).to_have_text("98" if public else "312")
    if public:
        kind.select_option("強盜")
        expect(total).to_have_text("—")
        expect(page.locator("#emptyMessage")).to_contain_text("沒有可公開")
    else:
        year.select_option("2013")
        expect(total).to_have_text("0")
    expect(export).to_be_disabled()
    expect(page.locator("#empty")).to_be_visible()
    page.locator("#from").fill("2022-01" if public else "2022-01-01")
    expect(page.locator("#error")).to_be_visible()
    expect(page.locator("#results")).to_be_hidden()
    page.locator("#reset").click()
    expect(total).to_have_text("3,948" if public else "8,773")
    page.locator('#trend [aria-label^="2018 ·"]').press("Space")
    expect(total).to_have_text("959" if public else "1,703")
    page.locator("#barchart button").filter(has_text="自行車竊盜").click()
    expect(total).to_have_text("98" if public else "312")
    page.locator('#areaRanking [data-area="大安區"]').click()
    expect(total).to_have_text("39" if public else "59")
    if public:
        page.locator("#clearArea").click()
    else:
        page.locator('#heatmapDP [data-row="大安區"]').click()
    expect(total).to_have_text("98" if public else "312")
    page.route("**/Taipei.json", lambda route: route.abort())
    page.reload()
    expect(page.locator("#loading")).to_contain_text("資料載入失敗")
    expect(export).to_be_disabled()
    expect(page.locator("#retry")).to_be_visible()
    page.unroute("**/Taipei.json")
    page.locator("#retry").click()
    expect(total).to_have_text("98" if public else "312")
    if public:
        page.route("**/summary.json", lambda route: route.abort())
        page.reload()
        expect(page.locator("#loading")).to_contain_text("資料載入失敗")
        assert not any(".csv" in u or u.endswith("/data.mjs") for u in requests), requests
    if public:
        page.unroute("**/summary.json")
    page.route("**/vendor/d3.v5.16.0.min.js", lambda route: route.abort())
    page.reload()
    expect(page.locator("#loading")).to_contain_text("D3.js 5.16.0")
    expect(export).to_be_disabled()
    assert not errors, errors
    page.close()
    print(f"{width}x{height}: OK")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", action="store_true", help="verify the address-free Pages build")
    static = parser.parse_args().dist
    if static:
        assert (ROOT / "dist/monthly/index.html").is_file(), "run node build-pages.mjs first"
    handler = partial(QuietHandler, directory=ROOT)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as p:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
            args=["--disable-gpu", "--renderer-process-limit=1", "--disable-background-networking"])
        try:
            for size in [(1240, 920), (390, 844), (320, 720)]:
                url = f"http://127.0.0.1:{server.server_port}/"
                smoke(browser, url + ("dist/monthly/" if static else ""), *size)
        finally:
            browser.close()
            server.shutdown()
