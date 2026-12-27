"""Run with a local production build (pip install playwright; playwright install chromium).

Optional APP_URL and CHROMIUM_PATH override http://127.0.0.1:3000 and Playwright's
bundled browser. Tests only use the isolated browser-only guest workspace.
"""
import os
import re
from playwright.sync_api import sync_playwright

WIDTHS = [(360, 740), (390, 844), (430, 932), (844, 390), (1440, 900)]

with sync_playwright() as playwright:
    browser_options = {"args": ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-zygote"]}
    if os.getenv("CHROMIUM_PATH"):
        browser_options["executable_path"] = os.environ["CHROMIUM_PATH"]
    browser = playwright.chromium.launch(**browser_options)
    for width, height in WIDTHS:
        compact = width <= 1023
        context = browser.new_context(
            viewport={"width": width, "height": height},
            is_mobile=compact,
            has_touch=compact,
        )
        page = context.new_page()
        requests, errors = [], []
        page.on("request", lambda request: requests.append(request.url))
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(os.getenv("APP_URL", "http://127.0.0.1:3000"), wait_until="domcontentloaded")

        def activate(locator):
            locator.tap() if compact else locator.click()

        activate(page.locator("#btn-try-demo"))
        page.locator(".react-flow__node").first.wait_for()
        page.locator(".react-flow__edge").first.wait_for(state="attached")
        page.wait_for_timeout(500)  # initial fit/handle reposition
        metrics = page.evaluate("""() => ({
            width: document.documentElement.scrollWidth,
            canvasWidth: document.querySelector('.react-flow').getBoundingClientRect().width,
            canvasHeight: document.querySelector('.react-flow').getBoundingClientRect().height,
            controls: [...document.querySelectorAll('.react-flow__controls-button')].map(x => x.getBoundingClientRect().width),
            panels: [...document.querySelectorAll('aside')].map(x => x.getBoundingClientRect().width),
            edges: document.querySelectorAll('.react-flow__edge').length,
            nodes: document.querySelectorAll('.react-flow__node').length
        })""")
        assert metrics["width"] <= width + 1, metrics
        assert metrics["canvasWidth"] >= (width - 3 if compact else 550), metrics
        assert metrics["canvasHeight"] > 160, metrics
        assert metrics["nodes"] == 4 and metrics["edges"] == 3, metrics

        if compact:
            assert metrics["panels"] == [0, 0], metrics
            assert all(size >= 44 for size in metrics["controls"]), metrics

        activate(page.locator("#btn-run"))
        page.get_by_text("Local simulation finished; no external actions performed.").wait_for()
        assert "4 / 4" in page.locator("body").inner_text()
        assert page.get_by_text("Email simulated").count()

        activate(page.get_by_role("button", name="Inspect AI Agent"))
        assert page.get_by_placeholder("Enter node name").input_value() == "AI Agent"
        if compact:
            inspector = page.locator("#workflow-node-inspector")
            inspector.get_by_placeholder("Enter node name").fill("Demo Agent")
            activate(page.get_by_role("button", name="Close inspector", exact=True))
            assert not inspector.is_visible()
            activate(page.get_by_role("button", name="Add nodes", exact=True))
            palette = page.locator("#workflow-node-palette")
            activate(palette.get_by_role("button", name=re.compile("HTTP Request")))
            assert inspector.get_by_placeholder("Enter node name").input_value() == "HTTP Request"
            activate(page.get_by_role("button", name="Close inspector", exact=True))
            activate(page.locator(".workflow-mobile-toolbar").get_by_role("button", name="Save", exact=True))
            assert "Demo edits are kept in this tab only" in page.locator("body").inner_text()
            activate(page.locator("#btn-guide"))
            page.get_by_role("dialog", name="Workflow Guide").wait_for()
            activate(page.get_by_role("button", name="Close guide"))
            assert not page.get_by_role("dialog", name="Workflow Guide").is_visible()
        else:
            assert metrics["panels"][0] > 100 and metrics["panels"][1] > 200, metrics

        activate(page.get_by_role("button", name="Exit demo", exact=True))
        page.locator("#btn-try-demo").wait_for()
        assert not errors, errors
        assert not [url for url in requests if re.search(r"/api/(auth/(demo|me)|workflows|actions/)", url)]
        print(f"PASS {width}×{height} {metrics}", flush=True)
        context.close()
    browser.close()
