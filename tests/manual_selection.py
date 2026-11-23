"""Run with python tests/manual_selection.py (Playwright for Python, Pillow, desktop Chrome).

Offline checks for automatic selection followed by manual box drawing with a mouse, touch and keyboard.
Chrome's on-device model is stubbed and network requests are intercepted.
"""
import io
import json
import os
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from PIL import Image, ImageDraw
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def picture():
    image = Image.new("RGB", (400, 500), "white")
    pen = ImageDraw.Draw(image)
    for y in (45, 210, 330):
        for x in range(55, 245, 8):
            pen.line((x, y, x + 4, y + 30), fill="black", width=2)
    file = io.BytesIO()
    image.save(file, "PNG")
    return dict(name="fixture.png", mimeType="image/png", buffer=file.getvalue())


def png(width, height):
    file = io.BytesIO()
    Image.new("RGB", (width, height), "white").save(file, "PNG")
    return file.getvalue()


PLACEHOLDER = png(128, 170)  # Google Books' "image not available" picture
COVER = png(128, 200)

STUB = """window.FIREBASE_APPCHECK_DEBUG_TOKEN='dummy';
window.reads=[]; window.LanguageModel={availability:async()=>'available',create:async()=>({destroy(){},
  prompt:async(messages,opts)=>{
    const words=JSON.stringify(messages);
    if(opts.responseConstraint.properties.handwritten_note){
      window.reads.push('page');
      return JSON.stringify({handwritten_note:'private auto note',underlined_passage:'Auto printed passage',
        page_header:'Printed header',page_number:'12',
        handwritten_note_box:[80,120,160,640],underlined_passage_box:[410,120,490,640]});
    }
    const kind=words.includes('printed book page')?'passage':words.includes('handwritten note')?'note':'marker';
    window.reads.push(kind);
    return JSON.stringify({text:kind==='passage'?'Drawn printed text':kind==='note'?'private drawn note':''});
  }})};"""


def verify(browser, dist, width, motion):
    touch = width < 640
    context = browser.new_context(viewport=dict(width=width, height=900), reduced_motion=motion, has_touch=touch)
    page = context.new_page()
    calls, errors, books_queries, cover_ids = [], [], [], []
    books_api = dict(phase="edition")
    page.on("pageerror", lambda error: errors.append(str(error)))

    def respond(route):
        url = urlparse(route.request.url)
        if url.hostname == "localhost":
            return route.fulfill(path=str(dist / (url.path.strip("/") or "index.html")))
        if "exchangeDebugToken" in url.path:
            return route.fulfill(json=dict(token="test", ttl="3600s"))
        if "generateContent" in url.path:
            body = route.request.post_data_json
            assert "inlineData" not in json.dumps(body)
            calls.append(("tools" in body, json.loads(body["contents"][0]["parts"][1]["text"])))
            if "tools" not in body:
                text = json.dumps(dict(notes="Summary", title="", author=""))
                return route.fulfill(json={"candidates": [{"content": {"role": "model", "parts": [{"text": text}]}, "finishReason": "STOP"}]})
            # A matched edition whose Google Books ID only yields the "image not available" placeholder.
            edition = dict(title="Printed Book", author="", publisher="", year="", isbn="9783952506905", googleBooksId="XXXXXXXXXXXX")
            return route.fulfill(json={"candidates": [{"content": {"role": "model", "parts": [{"text": "Catalogue match. " + json.dumps(edition)}]},
                "finishReason": "STOP", "groundingMetadata": {"groundingChunks": [{"web": {"uri": "https://example.org/book", "title": "Catalogue"}}]}}]})
        if url.hostname == "www.googleapis.com" and url.path == "/books/v1/volumes":
            query = parse_qs(url.query)
            assert query["key"] == ["test-key"]
            books_queries.append(query["q"][0])
            def volume(id, title, isbn=None):
                info = {"title": title, "imageLinks": {"thumbnail":
                    f"http://books.google.com/books/content?id={id}&printsec=frontcover&img=1&zoom=1&edge=curl&source=gbs_api"}}
                if isbn:
                    info["industryIdentifiers"] = [{"type": "ISBN_13", "identifier": isbn}]
                return {"id": id, "volumeInfo": info}
            # Lookalike titles and another edition come back alongside the edition with the lookup's ISBN.
            lookalikes = [volume("SUMMARY12345", "Summary of Printed Book"), volume("OTHEREDITION", "Printed Book")]
            items = {"edition": lookalikes + [volume("REALCOVER123", "Printed Book: A Subtitle", "9783952506905")],
                     "title": lookalikes}[books_api["phase"]]
            return route.fulfill(json={"items": items} if query["q"][0].startswith("intitle:") else {})
        if url.hostname == "books.google.com":
            assert "edge=curl" not in route.request.url and route.request.url.startswith("https:")
            cover_ids.append(parse_qs(url.query)["id"][0])
            real = "id=REALCOVER123" in route.request.url
            return route.fulfill(body=COVER if real else PLACEHOLDER, content_type="image/png")
        if url.hostname == "covers.openlibrary.org":
            return route.fulfill(status=404)
        return route.abort()

    page.route("**/*", respond)
    page.add_init_script(STUB)
    page.goto("http://localhost/")
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    reads = lambda: page.evaluate("reads")
    button("Prepare local model").click()
    page.locator("input[type=file]").set_input_files(picture())

    # Automatic selection runs first and enriches its passage as before.
    expect(page.get_by_text("Auto printed passage").first).to_be_visible()
    expect(page.get_by_text("Summary", exact=True)).to_be_visible()
    expect(page.get_by_text("ISBN 9783952506905")).to_be_visible()
    page.wait_for_function("""Object.keys(localStorage).filter(k=>k.startsWith('commonplace.scan'))
      .flatMap(k=>JSON.parse(localStorage[k])).some(e=>e.stage==='book_cover' && e.outcome==='succeeded')""")
    covers = page.evaluate("""Object.keys(localStorage).filter(k=>k.startsWith('commonplace.scan'))
      .flatMap(k=>JSON.parse(localStorage[k])).filter(e=>e.stage==='book_cover')""")
    # One title query finds the book; the edition carrying the ISBN beats lookalikes and other editions.
    assert [(e["outcome"], e.get("coverSource")) for e in covers] == [("started", None), ("succeeded", "google_books_search")], covers
    assert covers[0]["coverSources"] == ["google_books_search", "google_books", "open_library"]
    assert (covers[0]["isbnClue"], covers[0]["volumeIdClue"], covers[0]["coverSearch"]) == ("valid", "valid", "matched_title_isbn")
    assert (covers[1]["imageWidth"], covers[1]["imageHeight"]) == (128, 200)
    assert books_queries == ['intitle:"Printed Book"'] and cover_ids == ["REALCOVER123"]
    books_api["phase"] = "title"
    assert reads() == ["page"]
    button("Draw my own boxes").click()
    manual = page.locator(".manual-selection")
    boxes = manual.locator(".manual-box:not(.draft)")
    expect(boxes).to_have_count(2)
    expect(page.locator(".flight")).to_have_count(0)
    assert reads() == ["page"], "Switching to manual selection must not rescan"

    photo = manual.locator(".manual-photo")
    photo.scroll_into_view_if_needed()
    rect = photo.bounding_box()
    at = lambda fx, fy: (rect["x"] + rect["width"] * fx, rect["y"] + rect["height"] * fy)
    cdp = context.new_cdp_session(page) if touch else None

    def drag(start, end):
        if touch:
            cdp.send("Input.dispatchTouchEvent", dict(type="touchStart", touchPoints=[dict(x=start[0], y=start[1])]))
            for i in range(1, 6):
                x = start[0] + (end[0] - start[0]) * i / 5
                y = start[1] + (end[1] - start[1]) * i / 5
                cdp.send("Input.dispatchTouchEvent", dict(type="touchMove", touchPoints=[dict(x=x, y=y)]))
            cdp.send("Input.dispatchTouchEvent", dict(type="touchEnd", touchPoints=[]))
        else:
            page.mouse.move(*start)
            page.mouse.down()
            page.mouse.move(*end, steps=5)
            page.mouse.up()

    # Draw a printed passage around the third row of strokes. Drawing must not scroll the page.
    scroll = page.evaluate("scrollY")
    drag(at(.1, .64), at(.66, .74))
    expect(boxes).to_have_count(3)
    expect(manual.locator(".annotation-item").filter(has_text="Drawn printed text")).to_have_count(1)
    assert page.evaluate("scrollY") == scroll
    assert reads() == ["page", "passage"]

    # A drag too small to read is discarded, and a tap on empty paper clears the selection.
    drag(at(.5, .9), at(.51, .9))
    expect(boxes).to_have_count(3)
    expect(manual.locator(".manual-box[aria-pressed=true]")).to_have_count(0)
    manual.locator(".annotation-item").filter(has_text="Drawn printed text").click()
    photo.scroll_into_view_if_needed()

    # Move the drawn box, then resize it by a corner handle: each change is read again.
    selected = manual.locator(".manual-box[aria-pressed=true]")
    b = selected.bounding_box()
    drag((b["x"] + b["width"] / 2, b["y"] + b["height"] / 2), (b["x"] + b["width"] / 2 + 10, b["y"] + b["height"] / 2 + 6))
    page.wait_for_function("reads.length===3")
    handle = selected.locator(".manual-handle.se").bounding_box()
    drag((handle["x"] + handle["width"] / 2, handle["y"] + handle["height"] / 2),
         (handle["x"] + handle["width"] / 2 + 12, handle["y"] + handle["height"] / 2 + 8))
    page.wait_for_function("reads.length===4")
    assert reads()[1:] == ["passage"] * 3

    # Relabel the automatic passage as a note: it is read again as handwriting and leaves the send list.
    manual.locator(".annotation-item").filter(has_text="Auto printed passage").click()
    page.get_by_label("Box type").select_option("note")
    expect(manual.locator(".annotation-item").filter(has_text="private drawn note")).to_have_count(1)
    assert reads()[-1] == "note"

    # Keyboard only: add a box, nudge and resize it, then delete it.
    manual.get_by_role("radio", name="Handwritten note").check()
    button("Add handwritten note box").click()
    expect(boxes).to_have_count(4)
    focused = page.locator(".manual-box:focus")
    expect(focused).to_have_count(1)
    before = len(reads())
    for key in ("ArrowRight", "ArrowRight", "Shift+ArrowDown"):
        page.keyboard.press(key)
    page.wait_for_function(f"reads.length==={before + 1}")
    page.keyboard.press("Delete")
    expect(boxes).to_have_count(3)

    # Only the confirmed printed text and header leave the device.
    preview = manual.locator(".send-preview dd").last
    expect(preview).to_have_text("Drawn printed text")
    sent = len(calls)
    button("Enrich selected passages").click()
    expect(manual.get_by_text("Summary", exact=True)).to_be_visible()
    assert calls[sent] == (False, {"underlined_passage": "Drawn printed text", "page_header": "Printed header"})
    # Without the ISBN among the results, the exact title wins over the summary. Its placeholder counts as a failure,
    # as does the one behind Gemini's ID, then Open Library fails.
    page.wait_for_function("""Object.keys(localStorage).filter(k=>k.startsWith('commonplace.scan'))
      .flatMap(k=>JSON.parse(localStorage[k])).filter(e=>e.stage==='book_cover' && e.attempt===2).length===4""")
    second = page.evaluate("""Object.keys(localStorage).filter(k=>k.startsWith('commonplace.scan'))
      .flatMap(k=>JSON.parse(localStorage[k])).filter(e=>e.stage==='book_cover' && e.attempt===2)""")
    assert second[0]["coverSources"] == ["google_books_search", "google_books", "open_library"], second
    assert second[0]["coverSearch"] == "matched_title", second
    assert [(e["outcome"], e.get("coverSource"), e.get("reason")) for e in second[1:]] == [
        ("failed", "google_books_search", "placeholder"), ("failed", "google_books", "placeholder"), ("failed", "open_library", None)], second
    assert books_queries[1:] == ['intitle:"Printed Book"'] and cover_ids[1:] == ["OTHEREDITION", "XXXXXXXXXXXX"]
    expect(manual.locator(".book-cover")).to_have_count(0)

    assert page.evaluate("document.getAnimations().filter(a=>a.playState==='running').length") == 0
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not errors, errors
    log = page.evaluate("JSON.stringify(localStorage)")
    stages = page.evaluate("""Object.keys(localStorage).filter(k=>k.startsWith('commonplace.scan'))
      .flatMap(k=>JSON.parse(localStorage[k]).map(e=>e.stage+':'+e.outcome))""")
    assert {"manual:started", "manual:succeeded", "box_read:started", "box_read:succeeded"} <= set(stages), stages
    assert all(word not in log for word in ("private", "Drawn", "Auto printed", "Printed header", "9783952506905", "XXXXXXXXXXXX", "REALCOVER", "OTHEREDITION", "SUMMARY", "test-key", "http"))
    context.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        dist = Path(tmp) / "dist"
        config = dict(VITE_FIREBASE_API_KEY="test", VITE_FIREBASE_PROJECT_ID="demo-test",
                      VITE_FIREBASE_APP_ID="1:123:web:dummy", VITE_RECAPTCHA_SITE_KEY="test", VITE_GOOGLE_BOOKS_API_KEY="test-key")
        subprocess.run(["node_modules/.bin/vite", "build", "--outDir", str(dist)], env={**os.environ, **config}, cwd=ROOT, check=True)
        browser = pw.chromium.launch(channel="chrome", headless=True)
        for width, motion in [(1100, "no-preference"), (390, "no-preference"), (390, "reduce")]:
            verify(browser, dist, width, motion)
            print(f"Manual selection checks passed at {width}px ({motion})", flush=True)
        browser.close()
