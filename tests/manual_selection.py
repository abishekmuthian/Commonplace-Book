"""Run with python tests/manual_selection.py (Playwright for Python, Pillow, desktop Chrome).

Offline checks for automatic selection followed by manual box drawing with a mouse, touch and keyboard.
Chrome's on-device model is stubbed and network requests are intercepted.
"""
import base64
import io
import json
import math
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def picture(bracket=False, arrowhead=False, highlights=False):
    image = Image.new("RGB", (400, 500), "white")
    pen = ImageDraw.Draw(image)
    if highlights:
        for y in (210, 330):
            pen.rectangle((45, y, 248, y + 22), fill="yellow")
    for y in (45, 210, 330):
        for x in range(55, 245, 8):
            pen.line((x, y, x + 4, y + 30), fill="black", width=2)
    if bracket:
        pen.line([(48, 60), (32, 60), (32, 222), (38, 222)], fill="firebrick", width=2)
    if arrowhead:
        pen.line([(40, 216), (48, 222), (40, 228)], fill="firebrick", width=2)
    file = io.BytesIO()
    image.save(file, "PNG")
    return dict(name="fixture.png", mimeType="image/png", buffer=file.getvalue())


def linked_fixture():
    # Model coordinates are [top, left, bottom, right] on a 1000-square page.
    first, second = [200, 350, 260, 700], [400, 350, 460, 700]
    notes = [("arrow note", [200, 100, 260, 320]), ("lower margin", [400, 725, 460, 900]),
             ("upper margin", [200, 725, 260, 900]), ("between quotes", [310, 400, 350, 650])]
    image = Image.new("RGB", (1000, 1000), "white")
    pen = ImageDraw.Draw(image)
    for top, left, bottom, right in [first, second, *(box for _, box in notes)]:
        for x in range(left + 4, right - 10, 8):
            pen.line((x, top + 4, x + 5, bottom - 4), fill="black", width=2)
    file = io.BytesIO()
    image.save(file, "PNG")
    fixture = dict(handwritten_note=notes[0][0], handwritten_note_box=notes[0][1],
                   additional_handwritten_notes=[dict(text=t, box=b) for t, b in notes[1:]] +
                   [dict(text="invalid region", box=[10, 20, 12, 200])],
                   underlined_passage="Lower quote", underlined_passage_box=second,
                   additional_passages=[dict(text="Upper quote", box=first), dict(text="upper margin", box=[]),
                                        dict(text="margin", box=[])],
                   arrows=[dict(tail=[230, 312], head=[430, 360])],
                   page_header="Two quotes", page_number="2")
    return dict(name="links.png", mimeType="image/png", buffer=file.getvalue()), fixture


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
      if (window.failPageQuota) {
        window.failPageQuota = false;
        throw new DOMException('Page exceeds model capacity', 'QuotaExceededError');
      }
      if (window.pausePageRead) {
        window.pausePageRead = false;
        window.pageReadPaused = true;
        await new Promise((_, reject) => {
          opts.signal.throwIfAborted();
          opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true });
        });
      }
      window.sawTwoBands = words.includes('Inspect these 2 coloured bands');
      if (window.scanFixture) return JSON.stringify(window.scanFixture);
      return JSON.stringify({handwritten_note:'private auto note',underlined_passage:'Auto printed passage',
        page_header:'Printed header',page_number:'12',
        handwritten_note_box:[80,120,160,640],underlined_passage_box:[410,120,490,640]});
    }
    if(opts.responseConstraint.properties.passages || words.includes('marked line crop')){
      const crop=words.includes('marked line crop');
      window.reads.push(crop?'crop recovery':'page recovery');
      if(window.pauseRecovery){
        window.pauseRecovery=false;window.pageReadPaused=true;
        await new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}));
      }
      if(crop){
        const image=messages.flatMap(m=>m.content).find(p=>p.type==='image').value;
        const canvas=document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
        canvas.getContext('2d').drawImage(image,0,0);window.recoveryCrop=canvas.toDataURL();
        return JSON.stringify({text:window.cropText || ''});
      }
      if(window.failRecovery) throw new Error('Recovery failed');
      return JSON.stringify({passages:window.pageRecovery || []});
    }
    const kind=words.includes('printed book page')?'passage':words.includes('handwritten note')?'note':'marker';
    if (window.captureManualCrop) {
      const image = messages.flatMap(m => m.content).find(p => p.type === 'image').value;
      const canvas = document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
      canvas.getContext('2d').drawImage(image,0,0); window.manualCrop=canvas.toDataURL();
    }
    window.reads.push(kind);
    return JSON.stringify({text:kind==='passage'?'Drawn printed text':kind==='note'?'private drawn note':''});
  }})};"""


def stop_reading(page, original_button, name):
    stop = page.get_by_role("button", name="Stop reading", exact=True)
    expect(stop).to_be_enabled()
    page.wait_for_function("window.pageReadPaused")
    assert original_button.text_content().strip() == "Stop reading"
    stop.click()
    expect(page.get_by_text("Reading stopped. Retry reading this page or choose another photo.")).to_be_visible()
    expect(stop).to_have_count(0)
    expect(page.get_by_role("heading", name="Transcription")).to_have_count(0)
    expect(page.get_by_role("button", name=name, exact=True)).to_be_enabled()
    page.evaluate("window.pageReadPaused = false")


def verify_upload_cancellation(page):
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    before = page.evaluate("reads.slice()")
    upload = button("Choose file").element_handle()
    file_input = page.locator("input[type=file]")
    file_input.set_input_files(dict(name="wide.png", mimeType="image/png", buffer=png(500, 400)))
    expect(button("Left page")).to_be_visible()
    expect(button("Stop reading")).to_have_count(0)
    assert page.evaluate("reads") == before

    page.evaluate("window.pausePageRead = true")
    button("Left page").click()
    stop_reading(page, upload, "Choose file")
    retry = button("Retry reading")
    page.evaluate("window.failPageQuota = true")
    retry.click()
    expect(page.get_by_text("Chrome could not finish reading this page.", exact=False)).to_be_visible()
    retry.click()
    expect(page.get_by_role("heading", name="Transcription")).to_be_visible()
    expect(retry).to_have_count(0)
    expect(page.locator(".flight-photo img")).to_have_attribute("width", "250")
    expect(page.locator(".flight-photo img")).to_have_attribute("height", "400")
    scans = page.evaluate("""() => Object.keys(localStorage).filter(k => k.startsWith('commonplace.scan.v1.'))
        .sort().slice(-3).map(k => JSON.parse(localStorage[k]).filter(e => e.stage === 'extraction'))""")
    assert [events[0]["area"] for events in scans] == ["left"] * 3
    assert [events[-1]["outcome"] for events in scans] == ["failed", "failed", "succeeded"]
    assert scans[1][-1]["browserError"] == "QuotaExceededError"
    file_input.set_input_files(picture())
    expect(page.locator(".flight-photo img")).to_have_attribute("width", "400")
    expect(page.get_by_role("heading", name="Transcription")).to_be_visible()
    assert page.evaluate("reads") == before + ["page"] * 4


def verify(browser, dist, width, motion):
    touch = width < 640
    context = browser.new_context(viewport=dict(width=width, height=900), reduced_motion=motion, has_touch=touch)
    page = context.new_page()
    calls, errors, books_queries, cover_ids = [], [], [], []
    books_api = dict(phase="edition")
    fail_enrichment = False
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
                text = "{}" if fail_enrichment else json.dumps(dict(notes="Summary", title="", author=""))
                return route.fulfill(json={"candidates": [{"content": {"role": "model", "parts": [{"text": text}]}, "finishReason": "STOP"}]})
            # A matched edition whose Google Books ID only yields the "image not available" placeholder.
            edition = dict(title="Printed Book", author="", publisher="", year="", isbn="9783952506905", googleBooksId="XXXXXXXXXXXX")
            if books_api["phase"] == "title":
                edition["author"] = "Alex Reed"
            return route.fulfill(json={"candidates": [{"content": {"role": "model", "parts": [{"text": "Catalogue match. " + json.dumps(edition)}]},
                "finishReason": "STOP", "groundingMetadata": {"groundingChunks": [{"web": {"uri": "https://example.org/book", "title": "Catalogue"}}]}}]})
        if url.hostname == "www.googleapis.com" and url.path == "/books/v1/volumes":
            query = parse_qs(url.query)
            assert query["key"] == ["test-key"]
            books_queries.append(query["q"][0])
            def volume(id, title, isbn=None):
                info = {"title": title, "authors": ["Alex Reed"], "imageLinks": {"thumbnail":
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
    expect(button("Choose file")).to_be_enabled()
    expect(button("Open camera")).to_have_count(0)
    expect(button("Use phone camera")).to_be_enabled()
    expect(page.locator("input[type=file]")).to_be_hidden()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    options = button("Options")
    setup = page.get_by_text("Chrome setup", exact=True)
    settings = page.get_by_text("Settings", exact=True)
    expect(setup).to_be_hidden()
    options.press("Enter")
    expect(setup).to_be_visible()
    expect(settings).to_be_visible()
    panel = page.locator("#scanner-options").bounding_box()
    gear = options.bounding_box()
    assert abs(panel["x"] + panel["width"] - gear["x"] - gear["width"]) < 2, (panel, gear)
    options.press("Tab")
    expect(setup).to_be_focused()
    setup.press("Enter")
    expect(page.get_by_text("chrome://on-device-internals")).to_be_visible()
    settings.press("Enter")
    with page.expect_download() as download:
        button("Download log").click()
    assert download.value.suggested_filename == "commonplace-diagnostics.json"
    page.keyboard.press("Escape")
    expect(setup).to_be_hidden()
    expect(options).to_be_focused()

    if not touch:
        # A first-time download can require another click after the file picker consumes activation.
        page.evaluate("""() => {
          const create = LanguageModel.create;
          let firstAttempt = true;
          LanguageModel.availability = async () => window.modelDownloaded ? 'available' : 'downloadable';
          LanguageModel.create = async (options) => {
            if (firstAttempt) {
              firstAttempt = false;
              await new Promise(resolve => setTimeout(resolve, 0));
              throw new DOMException('', 'NotAllowedError');
            }
            if (!window.modelDownloaded) {
              if (!navigator.userActivation.isActive) throw new DOMException('', 'NotAllowedError');
              const monitor = new EventTarget();
              options.monitor(monitor);
              monitor.dispatchEvent(Object.assign(new Event('downloadprogress'), {loaded: 0.5}));
              await new Promise(resolve => { window.finishModelDownload = resolve; });
              window.modelDownloaded = true;
            }
            return create();
          };
        }""")
    with page.expect_file_chooser() as chooser:
        button("Choose file").press("Enter")
    chooser.value.set_files(picture())
    if not touch:
        expect(button("Read photo")).to_be_visible()
        assert reads() == []
        button("Read photo").click()
        expect(page.get_by_text("Downloading model · 50%")).to_be_visible()
        page.evaluate("window.finishModelDownload()")

    cloud = page.get_by_role("group", name="Cloud AI")
    send = cloud.get_by_role("button", name="Send to Cloud AI", exact=True)
    select_manually = button("Select manually")
    expect(page.get_by_text("Inference source · On device", exact=True)).to_be_visible()
    expect(cloud.locator(".flight-passage")).to_have_text("Auto printed passage")
    expect(cloud.get_by_text("Header · Printed header")).to_be_visible()
    image = page.locator(".flight-photo").bounding_box()
    control = select_manually.bounding_box()
    assert control["y"] >= image["y"] + image["height"] - 1
    assert image["x"] <= control["x"] + control["width"] / 2 <= image["x"] + image["width"]
    header = cloud.locator(".flight-chip").bounding_box()
    assert send.bounding_box()["y"] >= header["y"] + header["height"] - 1
    assert not calls and not books_queries
    save = page.get_by_role("region", name="Save page", exact=True)
    expect(page.get_by_role("region", name="Book details")).to_be_visible()
    expect(save.get_by_label("Page number")).to_have_value("12")
    save.get_by_label("Book title").fill("My chosen book")
    select_manually.focus()
    page.keyboard.press("Tab")
    expect(send).to_be_focused()
    send.press("Enter")
    expect(page.get_by_text("Summary", exact=True)).to_be_visible()
    expect(page.get_by_text("Inference source · In Cloud", exact=True)).to_be_visible()
    expect(page.get_by_text("ISBN 9783952506905")).to_be_visible()
    page.wait_for_function("""Object.keys(localStorage).filter(k=>k.startsWith('commonplace.scan'))
      .flatMap(k=>JSON.parse(localStorage[k])).some(e=>e.stage==='book_cover' && e.outcome==='succeeded')""")
    covers = page.evaluate("""Object.keys(localStorage).filter(k=>k.startsWith('commonplace.scan'))
      .flatMap(k=>JSON.parse(localStorage[k])).filter(e=>e.stage==='book_cover')""")
    expect(save.get_by_label("Book title")).to_have_value("My chosen book")
    expect(save.get_by_label("Book", exact=True)).to_have_value("manual")
    save.get_by_label("Book", exact=True).select_option("matched")
    expect(save.get_by_role("button", name="Save page")).to_be_enabled()
    assert [lookup for lookup, _ in calls] == [False, True]
    assert calls[0][1] == {"underlined_passage": "Auto printed passage", "page_header": "Printed header"}
    # One title query finds the book; the edition carrying the ISBN beats lookalikes and other editions.
    assert [(e["outcome"], e.get("coverSource")) for e in covers] == [("started", None), ("succeeded", "google_books_search")], covers
    assert covers[0]["coverSources"] == ["google_books_search", "google_books", "open_library"]
    assert (covers[0]["isbnClue"], covers[0]["volumeIdClue"], covers[0]["coverSearch"]) == ("valid", "valid", "matched_title_isbn")
    assert (covers[1]["imageWidth"], covers[1]["imageHeight"]) == (128, 200)
    assert books_queries == ['intitle:"Printed Book"'] and cover_ids == ["REALCOVER123"]
    books_api["phase"] = "title"
    assert reads() == ["page"]
    select_manually.click()
    manual = page.locator(".manual-selection")
    expect(manual.get_by_role("heading", name="Manual selection", exact=True)).to_be_visible()
    manual_cloud = manual.get_by_role("region", name="Cloud AI", exact=True)
    manual_send = manual_cloud.get_by_role("button", name="Send to Cloud AI", exact=True)
    book_details = manual.get_by_role("region", name="Book details", exact=True)
    expect(manual.get_by_role("region", name="Save page", exact=True)).to_be_visible()
    expect(manual_cloud.get_by_role("heading", name="Cloud AI", exact=True)).to_be_visible()
    expect(manual_send).to_be_visible()
    expect(book_details.get_by_role("heading", name="Book details")).to_be_visible()
    expect(manual_send).to_be_disabled()
    inclusion = manual.get_by_role("checkbox").first
    inclusion.check()
    expect(manual_cloud.locator("dd").last).to_have_text("Auto printed passage")
    expect(manual_send).to_be_enabled()
    inclusion.uncheck()
    expect(manual_send).to_be_visible()
    expect(manual_send).to_be_disabled()
    assert len(calls) == 2
    boxes = manual.locator(".manual-box:not(.draft)")
    expect(boxes).to_have_count(2)
    expect(manual.locator(".manual-box.passage")).to_have_css("border-top-style", "solid")
    expect(manual.locator(".manual-box.note")).to_have_css("border-top-style", "dashed")
    figure = manual.locator("figure").bounding_box()
    listing = manual.locator(".review-list").bounding_box()
    if touch:
        assert listing["y"] >= figure["y"] + figure["height"] - 1
    else:
        assert listing["x"] >= figure["x"] + figure["width"] - 1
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

    def midpoint(locator):
        bounds = locator.bounding_box()
        return (bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2)

    # An outside corner also works before selecting a box. On touch the selected box has a dedicated target.
    drawn = manual.locator(".manual-box.passage").nth(1)
    if touch:
        rotate = manual.locator(".touch-rotate")
        assert rotate.bounding_box()["width"] >= 44
    else:
        drag(at(.86, .9), at(.86, .9))
        expect(drawn).to_have_attribute("aria-pressed", "false")
        rotate = drawn.locator(".rotate-zone.ne")
        rotate.hover()
        assert "rotate-cursor.svg" in rotate.evaluate("e=>getComputedStyle(e).cursor")
    origin = midpoint(rotate)
    cx, cy = midpoint(drawn)
    dx, dy = origin[0] - cx, origin[1] - cy
    theta = math.radians(12)
    end = (cx + dx * math.cos(theta) - dy * math.sin(theta), cy + dy * math.cos(theta) + dx * math.sin(theta))
    if not touch:
        page.mouse.move(*origin)
        page.mouse.down()
        page.mouse.move(*end, steps=4)
        page.keyboard.press("Escape")
        page.mouse.up()
        expect(drawn).to_have_css("transform", "matrix(1, 0, 0, 1, 0, 0)")
        assert len(reads()) == 4
        page.mouse.move(*origin)
        page.mouse.down()
        page.mouse.move(*end, steps=4)
        page.mouse.move(*origin, steps=4)
        page.mouse.up()
        assert len(reads()) == 4
    else:
        cdp.send("Input.dispatchTouchEvent", dict(type="touchStart", touchPoints=[dict(x=origin[0], y=origin[1])]))
        cdp.send("Input.dispatchTouchEvent", dict(type="touchMove", touchPoints=[dict(x=end[0], y=end[1])]))
        cdp.send("Input.dispatchTouchEvent", dict(type="touchCancel", touchPoints=[]))
        expect(drawn).to_have_css("transform", "matrix(1, 0, 0, 1, 0, 0)")
        assert len(reads()) == 4
    drag(origin, end)
    page.wait_for_function("reads.length===5")
    expect(drawn).to_have_attribute("aria-pressed", "true")
    angle = drawn.evaluate("e=>parseFloat(e.style.transform.slice(7))")
    assert abs(angle - 12) < 1.5, angle
    assert math.dist(midpoint(drawn), (cx, cy)) < 1
    # Resize in the rotated frame while keeping the opposite corner fixed.
    nw = midpoint(drawn.locator(".manual-handle.nw"))
    se = midpoint(drawn.locator(".manual-handle.se"))
    drag(se, (se[0] + 8, se[1] + 5))
    page.wait_for_function("reads.length===6")
    assert math.dist(nw, midpoint(drawn.locator(".manual-handle.nw"))) < 1
    assert len(calls) == 2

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
    expect(focused.locator(".manual-handle")).to_have_count(4)
    focused.press("Tab")
    page.keyboard.press("Shift+Tab")
    expect(focused).to_be_focused()
    focused.hover()
    expect(focused).to_have_css("box-shadow", "rgb(255, 240, 77) 0px 0px 0px 6px")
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
    manual_send.click()
    expect(manual_send).to_be_disabled()
    expect(manual.get_by_text("Summary", exact=True)).to_be_visible()
    expect(manual.get_by_text("Inference source · In Cloud", exact=True)).to_be_visible()
    expect(book_details.get_by_text("ISBN 9783952506905")).to_be_visible()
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
    assert books_queries[1:] == ['intitle:"Printed Book" inauthor:"reed"'] and cover_ids[1:] == ["OTHEREDITION", "XXXXXXXXXXXX"]
    expect(manual.locator(".book-cover")).to_have_count(0)

    page_number = save.get_by_label("Page number")
    save_button = save.get_by_role("button", name="Save page", exact=True)
    book_choice = save.get_by_label("Book", exact=True)
    expect(book_choice).to_have_value("matched")
    before_edit = len(calls), len(books_queries)
    page_number.fill("")
    expect(save_button).to_be_disabled()
    page_number.press_sequentially("27")
    expect(page_number).to_have_value("27")
    expect(book_choice).to_have_value("matched")
    expect(book_details.get_by_text("Printed Book", exact=True)).to_be_visible()
    expect(book_details.get_by_text("Alex Reed", exact=True)).to_be_visible()
    expect(save_button).to_be_enabled()
    expect(manual_send).to_be_disabled()
    assert (len(calls), len(books_queries)) == before_edit

    assert page.evaluate("document.getAnimations().filter(a=>a.playState==='running').length") == 0
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not errors, errors
    log = page.evaluate("JSON.stringify(localStorage)")
    stages = page.evaluate("""Object.keys(localStorage).filter(k=>k.startsWith('commonplace.scan'))
      .flatMap(k=>JSON.parse(localStorage[k]).map(e=>e.stage+':'+e.outcome))""")
    assert {"manual:started", "manual:succeeded", "box_read:started", "box_read:succeeded"} <= set(stages), stages
    assert all(word not in log for word in ("private", "Drawn", "Auto printed", "Printed header", "9783952506905", "XXXXXXXXXXXX", "REALCOVER", "OTHEREDITION", "SUMMARY", "test-key", "http"))
    # A second upload has two separate quotes. A long arrow wins over a nearer quote.
    previous_calls = len(calls)
    file, fixture = linked_fixture()
    page.evaluate("s => window.scanFixture = s", fixture)
    page.locator("input[type=file]").set_input_files(file)
    expect(page.get_by_text("Marked passage 1", exact=True)).to_be_visible()
    transcript = page.locator("section").filter(has=page.get_by_role("heading", name="Transcription")).locator("dl").first
    linked = transcript.get_by_role("list", name="Linked handwritten notes")
    expect(linked.nth(0).get_by_role("listitem")).to_have_text(["upper margin"])
    expect(linked.nth(1).get_by_role("listitem")).to_have_text(["arrow note", "lower margin"])
    expect(transcript.get_by_text("Unlinked notes").locator("+ dd li")).to_have_text(["between quotes", "invalid region"])
    expect(cloud.locator(".flight-passage")).to_have_text("Upper quote\n\nLower quote")
    expect(cloud).not_to_contain_text("margin")
    assert len(calls) == previous_calls
    fail_enrichment = True
    send.click()
    retry = cloud.get_by_role("button", name="Retry Cloud AI")
    expect(retry).to_be_enabled()
    expect(cloud.locator(".flight-passage")).to_have_text("Upper quote\n\nLower quote")
    payload = (False, {"underlined_passage": "Upper quote\n\nLower quote", "page_header": "Two quotes"})
    assert calls[previous_calls:] == [payload]
    fail_enrichment = False
    retry.click()
    expect(page.get_by_text("Summary", exact=True)).to_be_visible()
    assert [call for call in calls[previous_calls:] if not call[0]] == [payload, payload]
    expect(page.locator(".flight-mark")).to_have_count(2)
    assert reads().count("page") == 2
    select_manually.click()
    items = manual.locator(".annotation-item")
    items.filter(has_text="arrow note").click()
    selector = manual.get_by_label("Linked passage", exact=True)
    upper = selector.get_by_role("option", name="Upper quote", exact=False).get_attribute("value")
    lower = selector.get_by_role("option", name="Lower quote", exact=False).get_attribute("value")
    expect(selector.locator("option:checked")).to_contain_text("Automatic · Passage")
    before = reads()
    selector.select_option(upper)
    manual.get_by_label("Note text").fill("edited margin")
    expect(selector).to_have_value(upper)
    expect(manual.get_by_role("checkbox", checked=True)).to_have_count(0)
    assert reads() == before
    selector.select_option("unlinked")
    expect(items.filter(has_text="edited margin")).to_contain_text("Unlinked")
    selector.select_option("auto")
    expect(items.filter(has_text="edited margin")).to_contain_text("Passage")
    selector.select_option(lower)
    marker_boxes = []
    for kind, margin, target in [("sticky", "upper margin", upper), ("tab", "lower margin", lower)]:
        items.filter(has_text=margin).click()
        manual.get_by_label("Box type").select_option(kind)
        expect(manual.get_by_label("Visible label")).to_be_enabled()
        marker = items.filter(has=page.locator("strong", has_text="Sticky note" if kind == "sticky" else "Page tab"))
        marker_boxes.append(marker)
        target_number = manual.locator(f'.manual-box[data-box="{target}"] .manual-chip').inner_text()
        expect(selector.locator("option:checked")).to_have_text(f"Automatic · Passage {target_number}")
        before, cloud_before = reads(), len(calls)
        selector.select_option("unlinked")
        expect(marker).to_contain_text("Unlinked")
        selector.select_option(lower)
        expect(marker).to_contain_text("Passage")
        expect(manual.get_by_role("checkbox", checked=True)).to_have_count(0)
        assert reads() == before and len(calls) == cloud_before
    items.filter(has_text="Lower quote").click()
    focused_passage = manual.locator(".manual-box[aria-pressed=true]")
    focused_passage.focus()
    old_number = focused_passage.locator(".manual-chip").inner_text()
    for _ in range(13):
        page.keyboard.press("ArrowUp")
    expect(focused_passage.locator(".manual-chip")).not_to_have_text(old_number)
    items.filter(has_text="edited margin").click()
    expect(selector).to_have_value(lower)
    for marker in marker_boxes:
        marker.click()
        expect(selector).to_have_value(lower)
    # Removing a chosen target leaves an explicit unlink, even when a closer passage exists.
    manual.locator(f'.manual-box[data-box="{lower}"]').focus()
    page.keyboard.press("Delete")
    items.filter(has_text="edited margin").click()
    expect(selector).to_have_value("unlinked")
    for marker in marker_boxes:
        marker.click()
        expect(selector).to_have_value("unlinked")
    items.filter(has_text="edited margin").click()
    # The retained arrow can acquire a newly drawn target while in automatic mode.
    selector.select_option("auto")
    expect(items.filter(has_text="edited margin")).to_contain_text("Unlinked")
    photo.scroll_into_view_if_needed()
    rect = photo.bounding_box()
    drag(at(.35, .4), at(.70, .46))
    expect(items.filter(has_text="edited margin")).to_contain_text("Passage")
    # Pin the recovered target, then change its type. It cannot remain a passage link.
    items.filter(has_text="edited margin").click()
    recovered = selector.locator("option").filter(has_text="Drawn printed text").get_attribute("value")
    selector.select_option(recovered)
    manual.locator(f'.manual-box[data-box="{recovered}"]').click()
    manual.get_by_label("Box type").select_option("sticky")
    items.filter(has_text="edited margin").click()
    expect(selector).to_have_value("unlinked")
    items.filter(has_text="Upper quote").click()
    manual.get_by_role("button", name="Remove box").click()
    items.filter(has=page.locator("strong", has_text="Page tab")).click()
    expect(selector.get_by_role("option")).to_have_text(["Automatic · Unlinked", "Unlinked"])
    expect(manual_send).to_be_visible()
    expect(manual_send).to_be_disabled()
    assert not errors, errors
    if width == 1100:
        fixture["arrows"].append(dict(tail=[230, 312], head=[240, 360]))
        page.evaluate("s => window.scanFixture = s", fixture)
        page.locator("input[type=file]").set_input_files(file)
        expect(transcript.get_by_text("Unlinked notes").locator("+ dd li")).to_have_text(
            ["arrow note", "between quotes", "invalid region"])
        geometry = dict(handwritten_note="Margin comment", handwritten_note_box=[80, 120, 160, 640],
                        underlined_passage="Marked quote", underlined_passage_box=[410, 120, 490, 640],
                        page_header="", page_number="")
        page.evaluate("s => window.scanFixture = s", geometry)
        for has_head in (False, True):
            page.locator("input[type=file]").set_input_files(picture(bracket=True, arrowhead=has_head))
            expect(transcript.get_by_text("Marked quote", exact=True)).to_be_visible()
            expect(linked).to_have_count(1 if has_head else 0)
            if has_head:
                expect(linked).to_have_text("Margin comment")
            expect(send).to_be_enabled()
        page.locator("input[type=file]").set_input_files(picture(highlights=True))
        expect(send).to_be_enabled()
        assert page.evaluate("window.sawTwoBands"), "Send both highlight locations to the on-device reader"
        # Rejected coordinates still allow an independent match from the transcriptions.
        note = "So periyar didn't dig Marxism much?"
        quote = "Periyar's works show that he did not engage much with Marxist theory."
        overlap = dict(geometry, handwritten_note=note, underlined_passage=quote,
                       handwritten_note_box=[80, 120, 160, 640], underlined_passage_box=[80, 120, 160, 640])
        for payload, expected in [
            (overlap, 1), (dict(overlap, handwritten_note="Read another author."), 0),
            (dict(overlap, additional_passages=[dict(text="Another quotation", box=[])]), 0),
            (dict(overlap, underlined_passage=note), 0),
        ]:
            page.evaluate("s => {window.scanFixture = s; window.pageRecovery = [{text:s.underlined_passage,box:[]}];}", payload)
            page.locator("input[type=file]").set_input_files(picture())
            expect(transcript.get_by_text(payload["handwritten_note"], exact=True).last).to_be_visible()
            expect(linked).to_have_count(expected)
            expect(page.locator(".flight-mark, .flight-crop")).to_have_count(0)
            if expected:
                expect(linked).to_have_text(note)
                send.click()
                expect(page.get_by_text("Summary", exact=True)).to_be_visible()
                assert (False, {"underlined_passage": quote, "page_header": ""}) in calls
        expect(cloud.get_by_text("No printed passage to send.")).to_be_visible()
        expect(cloud.get_by_role("button")).to_have_count(0)
        expect(select_manually).to_be_enabled()
        assert [call for call in calls if not call[0] and call[1]["underlined_passage"] == note] == []
        verify_recovery(page, calls)
    page.evaluate("window.scanFixture = undefined")
    verify_rotated_crop(page, calls)
    cloud_calls = len(calls)
    page.evaluate("window.scanFixture = undefined")
    verify_upload_cancellation(page)
    assert len(calls) == cloud_calls
    assert not errors, errors
    context.close()


def verify_rotated_crop(page, calls):
    # The keyboard-created box is centered at (200, 220), 160 by 40 source pixels.
    image = Image.new("RGB", (400, 500), "white")
    pen = ImageDraw.Draw(image)
    slope = math.tan(math.radians(18))
    for offset, color in [(0, "black"), (29, "blue")]:
        pen.line([(x, 220 + (x - 200) * slope + offset) for x in (135, 265)], fill=color, width=3)
    file = io.BytesIO()
    image.save(file, "PNG")
    page.evaluate("""()=>{window.captureManualCrop=true; window.scanFixture={handwritten_note:'',
      underlined_passage:'',page_header:'',page_number:'',handwritten_note_box:[],underlined_passage_box:[]}}""")
    page.locator("input[type=file]").set_input_files(dict(name="tilted.png", mimeType="image/png", buffer=file.getvalue()))
    select_manually = page.get_by_role("button", name="Select manually")
    select_manually.wait_for()
    page.evaluate("""() => {
      const decode = window.createImageBitmap;
      window.manualDecodes = 0;
      window.createImageBitmap = function(image, ...args) {
        if (image instanceof File && ++window.manualDecodes === 1)
          return Promise.reject(new DOMException('Test page decode failure', 'InvalidStateError'));
        return decode.call(window, image, ...args);
      };
    }""")
    select_manually.click()
    expect(page.locator(".manual-box")).to_have_count(0)
    before = page.evaluate("reads.length")
    page.get_by_role("button", name="Add printed passage box").click()
    box = page.locator(".manual-box")
    expect(box).to_be_focused()
    for key in ["]"] * 19 + ["["]:
        page.keyboard.press(key)
    expect(box).to_have_accessible_name(re.compile("Angle 18 degrees"))
    manual = page.locator(".manual-selection")
    retry = manual.get_by_role("button", name="Retry reading", exact=True)
    checkbox = manual.get_by_role("checkbox", name="Include printed passage 1 for Cloud AI")
    expect(retry).to_be_visible()
    expect(checkbox).to_be_visible()
    assert page.evaluate("manualDecodes === 1 && reads.length === " + str(before))
    failure = page.evaluate("""JSON.parse(localStorage[Object.keys(localStorage)
      .filter(k=>k.startsWith('commonplace.scan')).sort().pop()]).at(-1)""")
    assert (failure["boxReadStep"], failure["browserError"]) == ("decode", "InvalidStateError")
    retry.focus()
    retry.press("Tab")
    expect(checkbox).to_be_focused()
    assert checkbox.evaluate("e => e.matches(':focus-visible')")
    button_rect = retry.bounding_box()
    label_rect = checkbox.locator("..").bounding_box()
    gap = page.evaluate("parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.75")
    assert max(label_rect["x"] - button_rect["x"] - button_rect["width"],
               label_rect["y"] - button_rect["y"] - button_rect["height"]) >= gap - 0.5
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    checkbox.uncheck()
    sent = len(calls)
    retry.click()
    expect(manual.locator(".annotation-item")).to_contain_text("Drawn printed text")
    assert page.evaluate("manualDecodes") == 2 and page.evaluate("reads.length") == before + 1
    send = manual.get_by_role("button", name="Send to Cloud AI")
    expect(send).to_be_disabled()
    checkbox.check()
    expect(manual.locator(".send-preview dd").last).to_have_text("Drawn printed text")
    expect(send).to_be_enabled()
    assert len(calls) == sent
    send.click()
    expect(manual.get_by_text("ISBN 9783952506905")).to_be_visible()
    assert calls[sent] == (False, {"underlined_passage": "Drawn printed text", "page_header": ""})
    data = page.evaluate("manualCrop")
    crop = Image.open(io.BytesIO(base64.b64decode(data.split(",")[1]))).convert("RGB")
    assert crop.size == (160, 40), crop.size
    ink = [(x,y) for y in range(40) for x in range(160) if max(crop.getpixel((x,y))) < 100]
    xs, ys = zip(*ink)
    assert max(xs) - min(xs) >= 133 and max(ys) - min(ys) <= 4
    assert not any(b > r + 50 for r, _, b in zip(*[iter(crop.tobytes())] * 3))

    # Push the tilted selection to the upper edge. Turning farther would leave the page.
    box.focus()
    for _ in range(50):
        page.keyboard.press("ArrowUp")
    page.wait_for_function(f"reads.length === {before + 2}")
    assert page.evaluate("manualDecodes") == 2
    rect = page.locator(".manual-photo").bounding_box()
    assert abs(box.bounding_box()["y"] - rect["y"]) < .1
    page.keyboard.press("]")
    expect(box).to_have_accessible_name(re.compile("Angle 18 degrees"))
    assert abs(box.bounding_box()["y"] - rect["y"]) < .1
    page.evaluate("window.captureManualCrop=false")


def verify_recovery(page, calls):
    sentence = "One of my favorite Stoic philosophers is Seneca."
    sticky = "And the most quoted author by Seneca is Epicurus!"
    font = ImageFont.truetype("DejaVuSans.ttf", 16)
    image = Image.new("RGB", (600, 720), "white")
    pen = ImageDraw.Draw(image)
    pen.rectangle((40, 90, 490, 168), fill="yellow")
    pen.text((50, 115), sticky, fill="black", font=font)
    left, top = 45, 190
    pen.text((left, top), sentence, fill="black", font=font)
    right = left + round(pen.textlength(sentence, font=font))
    baseline = pen.textbbox((left, top), sentence, font=font)[3] + 2
    pen.line((left, baseline, right, baseline), fill="firebrick", width=2)
    pen.text((right+4, top), "He", fill="blue", font=font)
    pen.text((left, baseline+2), "was not only a thinker.", fill="blue", font=font)
    image = image.transform(image.size, Image.Transform.AFFINE, (1, 0, 0, -.06, 1, 0), fillcolor="white")
    file = io.BytesIO()
    image.save(file, "PNG")
    fixture = dict(name="slanted.png", mimeType="image/png", buffer=file.getvalue())
    fields = dict(handwritten_note=sentence+" He was not only a thinker.", handwritten_note_box=[],
                  underlined_passage=sticky, underlined_passage_box=[120, 65, 246, 820],
                  page_header="Darius Foroux", page_number="6")
    page.evaluate("([s,text])=>{window.scanFixture=s; window.cropText=text;}", [fields, sentence])
    before = len(calls)
    reads = page.evaluate("reads.length")
    upload = page.locator("input[type=file]")
    upload.set_input_files(fixture)
    cloud = page.get_by_role("group", name="Cloud AI")
    expect(cloud.locator(".flight-passage")).to_have_text(sentence)
    assert page.evaluate("reads")[reads:] == ["page", "crop recovery"]
    data = page.evaluate("window.recoveryCrop")
    crop = Image.open(io.BytesIO(base64.b64decode(data.split(",")[1]))).convert("RGB")
    # Check the actual pixels the SDK delivered to the model: the entire marked
    # sentence fits, but neither the sticky note nor the blue continuation fits.
    assert abs(crop.width - (right-left)) <= 4 and 10 <= crop.height <= 26, crop.size
    def pixels(im):
        return zip(*[iter(im.tobytes())] * 3)

    assert sum(max(p) < 50 for p in pixels(crop)) >= .96 * sum(max(p) < 50 for p in pixels(image.crop((0,175,600,265))))
    assert not any(b > r + 60 or min(r,g) > b + 80 for r,g,b in pixels(crop))
    assert len(calls) == before
    cloud.get_by_role("button", name="Send to Cloud AI").click()
    expect(page.get_by_text("Summary", exact=True)).to_be_visible()
    assert calls[before] == (False, {"underlined_passage": sentence, "page_header": fields["page_header"]})

    # The crop identifies a visible mark, but its transcription may still be handwriting.
    private = "This entire sentence is my handwritten note."
    for note, note_box, crop_text in [
        (private, [], "THIS entire sentence is my handwritten note!"),
        (private, [], "is my handwritten note."),
        (private, [250, 60, 370, 900], sentence),
    ]:
        page.evaluate("([s,text])=>{window.scanFixture=s;window.cropText=text;}", [
            dict(fields, handwritten_note=note, handwritten_note_box=note_box, underlined_passage=""), crop_text,
        ])
        before = sum(not lookup for lookup, _ in calls)
        reads = page.evaluate("reads.length")
        upload.set_input_files(fixture)
        expect(cloud.get_by_text("No printed passage to send.")).to_be_visible()
        expect(cloud.get_by_role("button", name="Send to Cloud AI")).to_have_count(0)
        assert page.evaluate("reads")[reads:] == ["page", "crop recovery"]
        assert sum(not lookup for lookup, _ in calls) == before

    # Empty response, exact repeat and wrapped ending without an independently located mark.
    for suspect in ("", fields["handwritten_note"], "not only a thinker."):
        page.evaluate("s=>{window.scanFixture=s;window.pageRecovery=[]}", dict(fields, underlined_passage=suspect))
        upload.set_input_files(picture())
        expect(cloud.get_by_text("No printed passage to send.")).to_be_visible()
    # A sticky note without a marked line gives the page reader no crop to confirm.
    plain = Image.new("RGB", image.size, "white")
    pen = ImageDraw.Draw(plain)
    pen.rectangle((40, 90, 490, 168), fill="yellow")
    pen.text((50, 115), sticky, fill="black", font=font)
    pen.text((left, top), sentence, fill="black", font=font)

    def upload_image(photo):
        data = io.BytesIO()
        photo.save(data, "PNG")
        upload.set_input_files(dict(name="page.png", mimeType="image/png", buffer=data.getvalue()))

    page.evaluate("s=>{window.scanFixture=s;window.pageRecovery=[]}", dict(fields, underlined_passage=""))
    upload_image(plain)
    expect(cloud.get_by_text("No printed passage to send.")).to_be_visible()
    assert page.evaluate("reads.at(-1)") == "page recovery"
    # Even a horizontal arrow below letters needs a real underline to warrant a crop.
    pen.line((left, baseline, right, baseline), fill="firebrick", width=2)
    pen.line([(right-12, baseline-8), (right, baseline), (right-12, baseline+8)], fill="firebrick", width=2)
    upload_image(plain)
    expect(cloud.get_by_text("No printed passage to send.")).to_be_visible()
    assert page.evaluate("reads.at(-1)") == "page recovery"

    # Preserve a verified quotation when recovery fails, and merge corroborated
    # quotations in page order without sending anything or duplicating the first.
    first = dict(fields, handwritten_note=sticky, underlined_passage="First printed quote",
                 underlined_passage_box=[410,120,490,640], additional_passages=[dict(text=sticky, box=[])])
    page.evaluate("s=>{window.scanFixture=s;window.failRecovery=true}", first)
    upload.set_input_files(picture(highlights=True))
    expect(cloud.locator(".flight-passage")).to_have_text("First printed quote")
    recovery_log = """Object.entries(localStorage).filter(([k])=>k.startsWith('commonplace.scan')).sort()
      .at(-1)[1]"""
    events = json.loads(page.evaluate(recovery_log))
    assert next(e["recovery"] for e in events if "recovery" in e)["outcome"] == "failed"
    page.evaluate("""()=>{window.failRecovery=false;window.pageRecovery=[
      {text:'First printed quote',box:[410,120,490,640]},
      {text:'Second printed quote',box:[80,120,160,640]},
      {text:'Private paraphrase',box:[80,120,160,640]},
      {text:'Second printed quote',box:[648,120,735,640]},{text:'Second printed quote',box:[]}];
      window.scanFixture.handwritten_note_box=[80,120,160,640];}""")
    upload.set_input_files(picture(highlights=True))
    expect(cloud.locator(".flight-passage")).to_have_text("First printed quote\n\nSecond printed quote")
    expect(page.locator(".flight-mark")).to_have_count(2)
    sent = len(calls)
    page.get_by_role("button", name="Select manually").click()
    expect(page.locator(".manual-box.passage")).to_have_count(2)
    assert len(calls) == sent

    upload.set_input_files(picture(highlights=True))
    expected = "First printed quote\n\nSecond printed quote"
    expect(cloud.locator(".flight-passage")).to_have_text(expected)
    cloud.get_by_role("button", name="Send to Cloud AI").click()
    expect(page.get_by_text("Summary", exact=True)).to_be_visible()
    assert calls[sent] == (False, {"underlined_passage": expected, "page_header": fields["page_header"]})

    page.evaluate("window.pauseRecovery=true")
    upload_button = page.get_by_role("button", name="Choose file").element_handle()
    upload.set_input_files(fixture)
    stop_reading(page, upload_button, "Choose file")


def verify_browser_support(browser, dist):
    def data(brand, platform="Windows", mobile=False):
        return dict(brands=[dict(brand="Chromium", version="150"), dict(brand=brand, version="150")], mobile=mobile, platform=platform)

    chrome = data("Google Chrome")
    for name, path, agent, heading in [
        ("Safari, Firefox or iOS", "/", None, "Open in Chrome"),
        ("Android phone", "/", data("Google Chrome", "Android", True), "Open in Chrome"),
        ("Android tablet", "/", data("Google Chrome", "Android"), "Open in Chrome"),
        ("Edge", "/", data("Microsoft Edge"), "Open in Chrome"),
        ("Desktop Chrome", "/", chrome, "Read an annotated page"),
        ("Phone capture on iOS", "/capture", None, "Send a page photo"),
    ]:
        for width in (1100, 390, 360):
            context = browser.new_context(viewport=dict(width=width, height=900))
            context.add_init_script("Object.defineProperty(Navigator.prototype, 'userAgentData', {get: () => (%s)})"
                                    % (json.dumps(agent) if agent else "undefined"))

            def respond(route):
                url = urlparse(route.request.url)
                if url.hostname != "localhost":
                    return route.abort()
                page_route = url.path in ("/", "/capture")
                route.fulfill(path=str(dist / ("index.html" if page_route else url.path.lstrip("/"))))

            context.route("**/*", respond)
            page = context.new_page()
            page.goto("http://localhost" + path)
            expect(page.get_by_role("heading", level=1), name).to_have_text(heading)
            scanner = int(heading == "Read an annotated page")
            for control in ("Choose file", "Use phone camera", "Options"):
                expect(page.get_by_role("button", name=control, exact=True)).to_have_count(scanner)
            if heading == "Open in Chrome":
                expect(page.get_by_text("works only in Google Chrome on a computer")).to_be_visible()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (name, width)
            context.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        dist = Path(tmp) / "dist"
        config = dict(VITE_FIREBASE_API_KEY="test", VITE_FIREBASE_PROJECT_ID="demo-test", VITE_FIREBASE_DATABASE_URL="",
                      VITE_FIREBASE_APP_ID="1:123:web:dummy", VITE_RECAPTCHA_SITE_KEY="test", VITE_GOOGLE_BOOKS_API_KEY="test-key")
        subprocess.run(["node_modules/.bin/vite", "build", "--outDir", str(dist)], env={**os.environ, **config}, cwd=ROOT, check=True)
        browser = pw.chromium.launch(channel="chrome", headless=True)
        verify_browser_support(browser, dist)
        print("Browser support checks passed", flush=True)
        for width, motion in [(1100, "no-preference"), (390, "no-preference"), (390, "reduce"), (360, "no-preference")]:
            verify(browser, dist, width, motion)
            print(f"Manual selection checks passed at {width}px ({motion})", flush=True)
        browser.close()
