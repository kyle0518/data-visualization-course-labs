"""Historical Taipei view parity, synthetic-only transport, and narrow correctness regressions."""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import copytree
from subprocess import run
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import quote

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SITE = "data-visualization-course-labs"
CELL = '#heatmapDP rect[xLabel="大安區"][yLabel="4~6"]'


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def bar_counts(page):
    return page.locator("#barchart #values text").all_text_contents()


def chart_ready(page):
    for key, count in [("#map path", 12), ("#heatmapDP rect", 144), ("#heatmapCP rect", 72),
                       ("#barchart rect", 6), ("#linechart circle", 12)]:
        expect(page.locator(key)).to_have_count(count)


def hover_area(page, label):
    point = page.evaluate("""label => {
      const node = [...document.querySelectorAll('#map path')].find(path => path.__data__.properties.TNAME === label);
      const rect = node.getBBox(), svg = node.ownerSVGElement, m = node.getScreenCTM();
      for (let iy=2; iy<19; iy++) for (let ix=2; ix<19; ix++) {
        const p = svg.createSVGPoint();
        p.x = rect.x + rect.width * ix / 20;
        p.y = rect.y + rect.height * iy / 20;
        const screen = p.matrixTransform(m);
        if (node.isPointInFill(p) && document.elementFromPoint(screen.x, screen.y) === node) {
          return [screen.x,screen.y];
        }
      }
      throw Error('No visible interior in this map path');
    }""", label)
    page.mouse.move(*point)


def check_original(browser, url, reference_url, screenshots):
    page = browser.new_page(viewport={"width":1920, "height":1280})
    requests, errors = [], []
    page.on("request", lambda request: requests.append(request.url))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page.goto(url)
    expect(page.locator(".dv-source")).to_contain_text("合成示例")
    chart_ready(page)
    assert page.evaluate("window.d3.version") == "5.16.0"
    reference = browser.new_page(viewport={"width":1920, "height":1280})
    reference.goto(reference_url)
    chart_ready(reference)
    # Chart nodes, marks, style, and initial geometry match the archived
    # renderer exactly for the shared, ordinary fixture.
    assert page.locator("svg").evaluate("(svg) => svg.outerHTML") == reference.locator("svg").evaluate("(svg) => svg.outerHTML")
    reference.close()
    expect(page.get_by_role("link", name="真實公開月報")).to_have_attribute("href","./monthly/")
    expect(page.get_by_role("link", name="NBA 球員探索")).to_have_attribute("href","./labs/nba-explorer/")
    if screenshots:
        page.screenshot(path=screenshots/"original-synthetic-desktop.png")
    baseline = bar_counts(page)
    assert len(baseline) == 6 and all(int(v) > 0 for v in baseline)
    hover_area(page, "大安區")
    page.wait_for_function("""original => [...document.querySelectorAll('#barchart #values text')]
      .map(node => node.textContent).join() !== original.join()""", arg=baseline)
    assert bar_counts(page) == [str(page.evaluate("key => dcData['大安區'][key] || 0", key))
                                for key in page.evaluate("Object.keys(caseCount)")]
    page.mouse.move(450, 25)
    page.wait_for_function("""original => [...document.querySelectorAll('#barchart #values text')]
      .map(node => node.textContent).join() === original.join()""", arg=baseline)
    year = page.locator("#selectYearButton")
    case = page.locator("#selectCaseButton")
    year.select_option("106")
    page.wait_for_function("() => yearOpt === '106'")
    hover_area(page, "大安區")
    page.mouse.move(450,25)
    cell = page.locator(CELL)
    totals = page.evaluate("dpData['大安區']['4~6']")
    bike = page.evaluate("dpcData['大安區']['4~6']['自行車竊盜']")
    assert totals != bike, (totals, bike)
    expect(cell).to_have_attribute("value",str(totals))
    case.select_option("自行車竊盜")
    expect(cell).to_have_attribute("value",str(bike))
    year.select_option("107")
    expect(case).to_have_value("自行車竊盜")
    all_cases, just_bikes = page.evaluate("[dpData['大安區']['4~6'],dpcData['大安區']['4~6']['自行車竊盜']]")
    assert all_cases != just_bikes, (all_cases, just_bikes)
    expect(cell).to_have_attribute("value",str(just_bikes))
    case.select_option("All")
    expect(cell).to_have_attribute("value",str(all_cases))
    assert not any(u.endswith(".csv") or "d3js.org" in u for u in requests), requests
    assert not errors, errors

    # These deliberately bad rows are fictional and never leave the test.
    midnight = page.evaluate("""() => {
      const status = processData([
        {案類:'自行車竊盜',發生日期:'1070101',發生地點:'大安區合成例',發生時段:'23~01'},
        {案類:'自行車竊盜',發生日期:'1070101',發生地點:'無法解析',發生時段:'00~02'},
        {案類:'自行車竊盜',發生日期:'1070101',發生地點:'大安區合成例',發生時段:'04~60'},
        {案類:'自行車竊盜',發生日期:'1070230',發生地點:'大安區合成例',發生時段:'00~02'},
      ]);
      return [periodCount['0~2'],periodCount['12~14'],dpData['北投區']['0~2'],
              Object.keys(dpData).length,districtCount['大安區'],status];
    }""")
    assert midnight == [1, 0, 0, 12, 2, {"invalidRows":2,"unclassifiedTimes":1}], midnight
    raw_filenames = ["臺北市" + kind + "點位資訊-UTF8.csv"
                     for kind in ("自行車竊盜", "住宅竊盜", "汽車竊盜", "機車竊盜")]
    raw_filenames.extend(["臺北市街頭隨機強盜案件點位資訊.csv", "臺北市街頭隨機搶奪案件點位資訊.csv"])
    for raw in raw_filenames:
        for prefix in ("", "monthly/", "labs/nba-explorer/"):
            assert page.request.get(url+prefix+quote(raw)).status == 404
    page.close()
    print("Exact initial SVG parity; native hover/reset and year/case retention; midnight and bad rows; 18 raw routes absent.")


def check_sparse_district(browser, url):
    page = browser.new_page(viewport={"width":1920,"height":1280})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("window.originalFixtureWithoutBeitou107 = true;")
    page.goto(url)
    chart_ready(page)
    page.locator("#selectYearButton").select_option("107")
    expect(page.locator('#heatmapDP rect[xLabel="北投區"][yLabel="0~2"]')).to_have_attribute("value","0")
    assert page.evaluate("districtCount['北投區']") == 0
    hover_area(page, "北投區")
    page.wait_for_function("""() => [...document.querySelectorAll('#barchart #graph rect')]
      .every(rect => Number(rect.getAttribute('height')) === 0)""")
    assert bar_counts(page) == ["0"] * 6
    page.wait_for_function("""() => [...document.querySelectorAll('#linechart #dots circle')]
      .every(dot => Number(dot.getAttribute('cy')) === 300)""")
    assert not errors, errors
    page.close()
    print("Sparse municipality: zero-filled 144-cell grid and true zero-valued bars/line on native hover.")


def check_fail_closed_and_mobile(browser, url, screenshots):
    page = browser.new_page(viewport={"width":390,"height":844}, has_touch=True)
    requests = []
    page.on("request", lambda request: requests.append(request.url))
    page.route("**/fixture-transport.js", lambda route: route.abort())
    page.goto(url)
    expect(page.locator("#original-error")).to_be_visible()
    assert not any(u.endswith(".csv") or u.endswith("/main.js") for u in requests)
    page.unroute("**/fixture-transport.js")
    page.reload()
    chart_ready(page)
    scope = page.evaluate("""({screen:innerWidth, page:document.documentElement.scrollWidth,
        scene:document.querySelector('.dv-canvas').scrollWidth,
        intrinsic:Number(document.querySelector('.dv-canvas svg').getAttribute('width'))})""")
    assert scope["screen"] == 390 and scope["page"] <= 390 and scope["scene"] >= 2048 and scope["intrinsic"] == 2048
    viewport = page.get_by_role("region", name="原版圖表，可左右捲動")
    expect(page.get_by_text("可左右滑動查看完整圖表", exact=True)).to_be_visible()
    viewport.focus()
    page.keyboard.press("ArrowRight")
    page.wait_for_function("() => document.querySelector('.dv-canvas').scrollLeft > 0")
    page.evaluate("document.querySelector('.dv-canvas').scrollLeft = 0")
    if screenshots:
        page.screenshot(path=screenshots/"original-synthetic-390.png")
    page.get_by_role("link", name="真實公開月報").click()
    expect(page.locator("#total")).to_have_text("3,948")
    page.close()
    print("Missing fixture fails closed; the original 2048px chart scrolls inside the mobile frame and monthly remains reachable.")


if __name__ == "__main__":
    dist=ROOT/"dist"
    assert (dist/"monthly/index.html").is_file(), "run node build-pages.mjs first"
    screenshots=Path(os.environ["SCREENSHOT_DIR"]) if os.getenv("SCREENSHOT_DIR") else None
    if screenshots:
        screenshots.mkdir(parents=True,exist_ok=True)
    with TemporaryDirectory() as tmp:
        copytree(dist,Path(tmp)/SITE)
        reference="archived-reference"
        run(["node", "build-original-preview.mjs", str(Path(tmp)/reference)],
            cwd=ROOT, check=True, capture_output=True)
        with ThreadingHTTPServer(("127.0.0.1",0),partial(Quiet,directory=tmp)) as server, sync_playwright() as p:
            Thread(target=server.serve_forever,daemon=True).start()
            origin=f"http://127.0.0.1:{server.server_port}"
            url=f"{origin}/{SITE}/"
            browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                args=["--disable-gpu", "--renderer-process-limit=1", "--disable-background-networking"])
            try:
                check_original(browser,url,f"{origin}/{reference}/",screenshots)
                check_sparse_district(browser,url)
                check_fail_closed_and_mobile(browser,url,screenshots)
            finally:
                browser.close()
                server.shutdown()
