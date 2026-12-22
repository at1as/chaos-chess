"""Exercise the public game or a local static server with Python Playwright and Chrome."""
import os
import sys
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright


def check(page, base):
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("response", lambda response: errors.append(response.url) if response.status >= 400 else None)
    find = page.locator

    def visit(query):
        page.goto(urljoin(base, query))
        expect(find(".square")).to_have_count(64)

    def click(name):
        find("#" + name).click()

    def square(name):
        return find('[data-square="' + name + '"]')

    def move(uci):
        square(uci[:2]).click()
        square(uci[2:]).click()

    visit("")
    expect(page.get_by_role("link", name="About Jason Willems")).to_have_attribute("href", "https://www.jasonwillems.com/")
    expect(page.get_by_role("link", name="View code on GitHub")).to_have_attribute("href", "https://github.com/at1as/chaos-chess")
    expect(find("#variants input")).to_have_count(5)
    expect(find("#friendlyFire")).to_be_checked()
    expect(find("#opening-count")).to_contain_text("39 possible opening moves")
    for width, height in [(320, 640), (390, 844), (768, 1024), (980, 720), (1024, 768), (1280, 720), (1440, 900)]:
        page.set_viewport_size({"width": width, "height": height})
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
        for target in ["#variants label", "#new-game-button"]:
            for item in find(target).all():
                expect(item).to_be_visible()
                rect = item.bounding_box()
                assert rect["y"] + rect["height"] <= height, (width, target, rect)
    click("ai-note")
    expect(find("#info")).to_be_visible()
    page.keyboard.press("Escape")
    click("example")
    expect(square("d1")).to_have_attribute("data-piece", "wk")
    click("example")
    expect(square("d1")).to_have_attribute("data-piece", "wq")
    # Simulate the deferred analytics tag observing history changes after startup.
    page.evaluate("""() => {
        const replace = history.replaceState.bind(history);
        window.extraViews = 0;
        history.replaceState = (...args) => { window.extraViews++; replace(...args); };
    }""")
    find("#opponent").select_option("human")
    click("example")
    click("continue-example")
    expect(square("d1")).to_have_attribute("data-piece", "wk")
    assert "?play=1.e1d1" in page.url
    assert page.evaluate("window.extraViews") == 0
    expect(find("#status-text")).to_have_text("Black to move")
    visit("")
    click("wrapAround")
    click("example")
    expect(square("h5")).to_have_attribute("data-piece", "wn")
    click("all-rules")
    expect(find("#variants input:checked")).to_have_count(5)
    click("daily")
    expect(find("#calendar")).to_be_visible()
    click("play")
    expect(find("#variants input:checked")).to_have_count(5)
    click("classic")
    expect(find("#variants input:checked")).to_have_count(0)
    expect(find("#engine option:checked")).to_contain_text("Stockfish")
    click("friendlyFire")
    click("kamikaze")
    find("#opponent").select_option("human")
    move("f1e2")
    expect(square("e2")).to_have_attribute("data-piece", "")
    expect(find("#move-log li")).to_have_count(1)
    assert "?play=3.f1e2" in page.url
    click("classic")
    expect(find("#new-game")).to_be_visible()
    click("cancel-setup")
    expect(square("e2")).to_have_attribute("data-piece", "")
    expect(find("#variants input:checked")).to_have_count(2)
    visit("")
    click("classic")
    click("wrapAround")
    click("example")
    click("new-game-button")
    page.wait_for_timeout(900)
    expect(square("b1")).to_have_attribute("data-piece", "wn")
    expect(find("#move-log li")).to_have_count(0)
    visit("?puzzle=2026-12-13")
    for width, height in [(320, 640), (390, 844), (768, 1024), (1280, 720)]:
        page.set_viewport_size({"width": width, "height": height})
        rect = find("#board").bounding_box()
        assert rect["y"] + rect["height"] <= height, rect
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    page.set_viewport_size({"width": 390, "height": 844})
    move("h2h4")
    expect(find("#status-text")).to_contain_text("Black can still move")
    click("hint")
    click("hint")
    expect(find(".hinted")).to_have_attribute("data-square", "h1")
    move("h1h2")
    expect(find("#status-text")).to_contain_text("Checkmate")
    click("share-puzzle")
    result = find("#share-link").input_value()
    assert "2 tries" in result and "with a hint" in result and "h1h2" not in result
    friend = page.context.browser.new_page()
    friend.goto(result.splitlines()[-1])
    expect(friend.locator("#status-text")).to_have_text("White to move")
    friend.close()
    page.goto(result.splitlines()[-1])
    expect(find("#status-text")).to_have_text("White to move")
    expect(square("h1")).to_have_attribute("data-piece", "wr")
    click("share-puzzle")
    assert result == find("#share-link").input_value()
    page.keyboard.press("Escape")
    click("next")
    move("a5c6")
    expect(find("#status-text")).to_have_text("Stalemate")
    click("solution")
    expect(find("#status-text")).to_contain_text("Solution")
    click("next")
    move("f4h5")
    expect(square("h5")).to_have_attribute("data-piece", "")
    expect(find("#status-text")).to_contain_text("Checkmate")
    click("play")
    expect(find("#edit-match")).to_contain_text("ML Hybrid")
    click("edit-match")
    click("random")
    assert find("#variants input:checked").count()
    click("classic")
    find("#opponent").select_option("human")
    click("new-game-button")
    for uci in ["a2a4", "b7b5", "a4b5", "a7a6", "b5a6", "h7h6", "a6a7", "h6h5", "a7b8"]:
        move(uci)
    expect(find("#promotion-panel")).to_be_visible()
    page.keyboard.press("Escape")
    move("a7b8")
    find('#promotion-options [data-piece="n"]').click()
    expect(square("b8")).to_have_attribute("data-piece", "wn")
    click("share-game")
    challenge = find("#share-link").input_value()
    find("#share-options button").last.click()
    replay = find("#share-link").input_value()
    page.goto(challenge)
    expect(square("b8")).to_have_attribute("data-piece", "wn")
    expect(find("#match")).to_contain_text("You play Black")
    page.goto(replay)
    expect(square("b8")).to_have_attribute("data-piece", "bn")
    click("forward")
    click("back")
    find("#timeline").press("End")
    expect(square("b8")).to_have_attribute("data-piece", "wn")
    click("action")
    expect(find("#match")).to_contain_text("You play Black")
    visit("?play=9")
    move("e2f1")
    expect(find("#promotion-panel")).not_to_be_visible()
    expect(square("f1")).to_have_attribute("data-piece", "wp")
    click("undo-button")
    expect(square("f1")).to_have_attribute("data-piece", "wb")
    visit("?play=1")
    page.evaluate("""() => {
      window.tasks = [];
      new PerformanceObserver(list => list.getEntries().forEach(entry => tasks.push(entry.duration)))
        .observe({type:'longtask'});
    }""")
    with page.expect_worker() as worker:
        move("e2e4")
    assert "variant-worker.js" in worker.value.url
    expect(find("#move-log li")).to_have_count(2)
    assert "unavailable" not in find("#detail").inner_text()
    assert max(page.evaluate("window.tasks"), default=0) < 350
    click("undo-button")
    expect(square("e2")).to_have_attribute("data-piece", "wp")
    move("d2d4")
    click("undo-button")
    page.wait_for_timeout(900)
    expect(find("#move-log li")).to_have_count(0)
    click("flip")
    assert square("a1").bounding_box()["y"] < square("a8").bounding_box()["y"]

    # Play Black's reply from the README demo with the model offline.
    visit("?play=5.b1a3.g8f6.a3h5")
    expect(find("#match")).to_have_text("ML Hybrid · You play Black")
    expect(square("h5")).to_have_attribute("data-piece", "wn")
    weights = "**/assets/models/variant-ml-hybrid-v1.json"
    page.context.route(weights, lambda route: route.abort())
    try:
        move("f6h5")
        expect(find("#move-log li")).to_have_count(5)
        expect(find("#match")).to_have_text("Variant Search · You play Black")
        expect(find("#detail")).to_contain_text("Model unavailable")
    finally:
        page.context.unroute(weights)

    visit("?play=0")
    move("e2e4")
    expect(find("#move-log li")).to_have_count(2)
    visit("?replay=0.f2f3.e7e5.g2g4.d8h4")
    find("#timeline").press("End")
    expect(find("#action")).to_be_disabled()
    click("daily")
    expect(find("#action")).to_be_enabled()
    visit("?play=1.e2e5")
    expect(find("#notice")).to_be_visible()
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=os.environ.get("CHROME_CHANNEL", "chrome"))
        check(browser.new_page(), sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000/")
        browser.close()
    print("Browser checks passed")
