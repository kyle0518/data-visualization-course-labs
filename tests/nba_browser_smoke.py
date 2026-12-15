"""Validate both course demos under the next GitHub Pages project prefix."""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import quote

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SITE = "data-visualization-course-labs"


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def scatter_drag(page, mobile):
    page.locator("#scatter").scroll_into_view_if_needed()
    a, b = page.evaluate("""() => {
      const g = document.querySelector('#scatter .scatter-brush');
      const source = document.querySelector('#scatter [data-player="G01"]').transform.baseVal[0].matrix;
      const target = document.querySelector('#scatter [data-player="C03"]').transform.baseVal[0].matrix;
      const svg = g.ownerSVGElement;
      function p(height, pts) {
        const v = svg.createSVGPoint();
        v.x = source.e + (height - 187) / (218 - 187) * (target.e - source.e);
        v.y = source.f + (pts - 18) / (24 - 18) * (target.f - source.f);
        const at = v.matrixTransform(g.getScreenCTM());
        return [at.x, at.y];
      }
      return [p(190, 23), p(205, 17)];
    }""")
    if mobile:
        cdp = page.context.new_cdp_session(page)
        for mode, t in [("touchStart", 0), ("touchMove", .5), ("touchMove", 1), ("touchEnd", 1)]:
            points = [] if mode == "touchEnd" else [{"x":a[0]+(b[0]-a[0])*t,"y":a[1]+(b[1]-a[1])*t,"id":1}]
            cdp.send("Input.dispatchTouchEvent", {"type":mode,"touchPoints":points})
    else:
        page.mouse.move(*a)
        page.mouse.down()
        page.mouse.move(*b, steps=8)
        page.mouse.up()


def expect_ids(page, names):
    expected = page.locator("#players button")
    expect(expected).to_have_count(len(names))
    assert expected.all_text_contents() == names


def check(browser, url, w, h, snapshots):
    mobile = w < 550
    page = browser.new_page(viewport={"width":w, "height":h}, has_touch=mobile)
    page.set_default_timeout(8500)
    requests, errors = [], []
    page.on("request", lambda request: requests.append(request.url))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    def course_frame(active):
        nav = page.get_by_role("navigation", name="資料視覺化作品集")
        assert nav.get_by_role("link").count() == 3
        selected = nav.get_by_role("link", name=active, exact=True)
        expect(selected).to_have_attribute("aria-current", "page")
        assert nav.locator('a').evaluate_all(
            "nodes => nodes.every(link => link.getBoundingClientRect().height >= 44)")
        return page.evaluate("""() => {
          const masthead = document.querySelector('.dv-masthead');
          const heading = document.querySelector('.dv-intro h1');
          return [masthead.getBoundingClientRect().height, getComputedStyle(masthead).backgroundColor,
            getComputedStyle(heading).fontSize, getComputedStyle(heading).fontFamily];
        }""")

    page.goto(url)
    expect(page.locator(".dv-source")).to_contain_text("合成示例")
    frame = course_frame("原版期末專題")
    if mobile:
        expect(page.get_by_text("可左右滑動查看完整圖表", exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    expect(page.locator("#map path")).to_have_count(12)
    page.get_by_role("link", name="真實公開月報").click()
    assert page.url == url + "monthly/"
    assert course_frame("真實公開月報") == frame
    expect(page.locator("#total")).to_have_text("3,948")
    page.locator("#selectYearButton").select_option("2018")
    expect(page.locator("#total")).to_have_text("959")
    page.locator("#selectCaseButton").select_option("自行車竊盜")
    expect(page.locator("#total")).to_have_text("98")
    page.locator("#district").select_option("大安區")
    expect(page.locator("#total")).to_have_text("39")
    assert not any(u.endswith(".csv") or u.endswith("/data.mjs") for u in requests)
    for raw in ["data.mjs", "臺北市住宅竊盜點位資訊-UTF8.csv", "labs/nba-explorer/NBA1516.csv",
                "labs/nba-explorer/TeamLoc.csv", "labs/nba-explorer/us-states.json"]:
        assert page.request.get(url + quote(raw)).status == 404, raw
    page.get_by_role("link", name="NBA 球員探索").click()
    assert page.url == url + "labs/nba-explorer/"
    assert course_frame("NBA 球員探索") == frame
    expect(page.locator("#match-count")).to_have_text("9 / 9")
    expect(page.locator("#source-badge")).to_contain_text("非 NBA 真實統計")
    assert page.evaluate("d3.version") == "5.16.0"
    expect(page.locator(".hist-card")).to_have_count(6)
    expect(page.locator("#team-map")).to_be_visible()
    page.locator("#view-mode").select_option("size")
    scatter_drag(page,mobile)
    expect_ids(page,["G02","F01","F02"])
    expect(page.locator("#mean-pts")).to_have_text("20.3")
    expect(page.locator("#mean-ast")).to_have_text("5.3")
    page.locator("#position").select_option("F")
    expect_ids(page,["F01","F02"])
    expect(page.locator("#mean-pts")).to_have_text("20")
    expect(page.locator("#mean-ast")).to_have_text("4")
    eastern = page.locator("#team-list button").filter(has_text="東岸組")
    eastern.press("Enter")
    expect_ids(page,["F01"])
    expect(eastern).to_be_focused()
    eastern.press("Enter")
    expect_ids(page,["F01","F02"])
    expect(eastern).to_be_focused()
    if snapshots:
        page.evaluate("scrollTo(0,0)")
        page.screenshot(path=snapshots/f"nba-{w}-filtered.png",full_page=True)
    points = page.locator('.hist-card[data-stat="pts"]')
    points.locator("summary").click()
    points.get_by_role("spinbutton", name="場均得分下限").fill("20")
    points.get_by_role("spinbutton", name="場均得分上限").fill("23")
    points.get_by_role("button", name="套用").click()
    expect_ids(page,["F02"])
    points.get_by_role("button", name="清除").click()
    expect_ids(page,["F01","F02"])
    player = page.get_by_role("button", name="查看 F01")
    player.focus()
    expect(page.locator("#player-detail")).to_contain_text("F01")
    if not mobile:
        # Hovering plots labels without blocking rectangle selection.
        page.locator("#scatter").scroll_into_view_if_needed()
        loc = page.locator("#scatter [data-player='F02']").bounding_box()
        page.mouse.move(loc["x"] + loc["width"]/2,loc["y"] + loc["height"]/2)
        expect(page.locator("#player-detail")).to_contain_text("F02")
    page.locator("#position").select_option("C")
    expect(page.locator("#match-count")).to_have_text("0 / 9")
    expect(page.locator("#empty")).to_be_visible()
    expect(page.locator("#mean-pts")).to_have_text("—")
    page.locator("#reset").click()
    expect(page.locator("#match-count")).to_have_text("9 / 9")
    # The keyboard/touch form produces the same rectangle as D3's actual drag.
    page.locator(".scatter-panel summary").click()
    for label,value in [("X 軸下限","190"),("X 軸上限","205"),("Y 軸下限","17"),("Y 軸上限","23")]:
        page.get_by_role("spinbutton",name=label).fill(value)
    page.locator("#apply-box").click()
    expect_ids(page,["G02","F01","F02"])
    page.get_by_role("spinbutton",name="X 軸下限").fill("9999")
    page.get_by_role("spinbutton",name="X 軸上限").fill("10000")
    page.locator("#apply-box").click()
    expect(page.locator("#match-count")).to_have_text("0 / 9")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.locator("#clear-box").click()
    expect(page.locator("#match-count")).to_have_text("9 / 9")
    fixture = ROOT / "labs/nba-explorer/sample.csv"
    page.locator("#csv").set_input_files({
        "name":"local.csv","mimeType":"text/csv","buffer":fixture.read_bytes().replace(b"G01",b"OWN01"),
    })
    expect(page.locator("#source-badge")).to_contain_text("本機資料")
    expect(page.locator("#team-map")).to_be_hidden()
    expect(page.get_by_role("button",name="查看 OWN01")).to_be_visible()
    page.locator("#csv").set_input_files({"name":"bad.csv","mimeType":"text/csv","buffer":b"broken\n"})
    expect(page.locator("#file-status")).to_contain_text("目前資料未更換")
    expect(page.get_by_role("button",name="查看 OWN01")).to_be_visible()
    page.locator("#restore-sample").click()
    expect(page.locator("#source-badge")).to_contain_text("合成資料")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    csv_requests = [u for u in requests if u.endswith(".csv")]
    assert csv_requests == [url + "labs/nba-explorer/sample.csv"], csv_requests
    # The first half of the journey covers Taipei original → monthly → NBA.
    # Exercise the other four directional links as real browser navigations.
    for label, suffix in [
        ("原版期末專題", ""), ("NBA 球員探索", "labs/nba-explorer/"),
        ("真實公開月報", "monthly/"), ("原版期末專題", ""),
    ]:
        page.get_by_role("navigation", name="資料視覺化作品集").get_by_role("link", name=label).click()
        assert page.url == url + suffix
        assert course_frame(label) == frame
    assert not errors, errors
    page.close()
    print(f"{w}x{h}: linked NBA brush/ranges and Taipei 959→98→39; no raw paths or CSV uploads",flush=True)


if __name__ == "__main__":
    dist=ROOT/"dist"
    assert (dist/"labs/nba-explorer/index.html").is_file(), "run node build-pages.mjs first"
    snaps=Path(os.environ["SCREENSHOT_DIR"]) if os.getenv("SCREENSHOT_DIR") else None
    if snaps:
        snaps.mkdir(exist_ok=True,parents=True)
    with TemporaryDirectory() as tmp:
        copytree(dist, Path(tmp)/SITE)
        with ThreadingHTTPServer(("127.0.0.1",0),partial(Quiet,directory=tmp)) as server, sync_playwright() as p:
            Thread(target=server.serve_forever,daemon=True).start()
            url=f"http://127.0.0.1:{server.server_port}/{SITE}/"
            browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                args=["--disable-gpu", "--renderer-process-limit=1", "--disable-background-networking"])
            try:
                for w,h in [(1280,960),(390,844),(320,720)]:
                    check(browser,url,w,h,snaps)
            finally:
                browser.close()
                server.shutdown()
