"""Saved books end-to-end checks, run by phone_capture.py with the local emulators."""
import hashlib
import json
import tempfile
from urllib.parse import urlparse

from playwright.sync_api import expect

from manual_selection import COVER, PLACEHOLDER, ROOT, STUB, linked_fixture, picture


# Deliver the request to the real emulator, withholding just its response in this tab.
HOLD_DATABASE_REPLY = """
window.databaseWrites = 0;
window.WebSocket = class extends WebSocket {
  send(message) {
    let request;
    try { request = JSON.parse(message)?.d; } catch {}
    if (request?.b?.p?.startsWith('/libraries/')) {
      if (['m', 'p'].includes(request.a)) window.databaseWrites++;
      if (window.holdAction === request.a) {
        this.held = request.r;
        window.holdAction = null;
      }
    }
    super.send(message);
  }
  set onmessage(handler) {
    super.onmessage = event => {
      let reply;
      try { reply = JSON.parse(event.data)?.d; } catch {}
      if (this.held !== undefined && reply?.r === this.held) {
        this.held = undefined;
        window.releaseReply = () => { window.releaseReply = null; handler(event); };
      } else handler(event);
    };
  }
};
"""

def hold_reply(tab, action):
    tab.evaluate("action => { window.releaseReply = null; window.holdAction = action; }", action)
    return tab.evaluate("databaseWrites")


def check_library(pw, dist, database):
    ai_calls = []
    errors = []
    title = "Focus on What Matters: A Collection of Stoic Letters on Living Well"
    author = "Darius Foroux"
    isbns = ["9783952506905", "9789354421679"]
    lookup = {"title": title, "author": author, "isbn": isbns[0], "googleBooksId": "XXXXXXXXXXXX"}
    def open_browser(profile):
        chrome = pw.chromium.launch_persistent_context(profile, channel="chrome", headless=True,
                                                       viewport=dict(width=390, height=900))
        chrome.grant_permissions(["local-network-access"])
        chrome.add_init_script("window.__FIREBASE_DEFAULTS__={emulatorHosts:{database:'127.0.0.1:9000',auth:'127.0.0.1:9099'}};" + STUB + HOLD_DATABASE_REPLY)
        def route(r):
            url = urlparse(r.request.url)
            if url.hostname == "127.0.0.1" and url.port in (9099, 9000):
                return r.continue_()
            if url.hostname == "localhost":
                return r.fulfill(path=str(dist / (url.path.strip("/") or "index.html")))
            if "exchangeDebugToken" in url.path:
                return r.fulfill(json={"token": "test", "ttl": "3600s"})
            if "generateContent" in url.path:
                body = r.request.post_data_json
                ai_calls.append(body)
                result = {"content": {"role": "model", "parts": [{"text": json.dumps({"notes": "Summary", "title": "", "author": ""})}]}}
                if "tools" in body:
                    result["content"]["parts"][0]["text"] = json.dumps(lookup)
                    result["groundingMetadata"] = {"groundingChunks": [{"web": {"uri": "https://example.org/catalogue"}}]}
                return r.fulfill(json={"candidates": [dict(result, finishReason="STOP")]})
            if url.hostname in ("books.google.com", "covers.openlibrary.org"):
                return r.fulfill(body=PLACEHOLDER if url.hostname == "books.google.com" else COVER, content_type="image/png")
            return r.abort()
        chrome.route("**/*", route)
        chrome.on("page", lambda p: p.on("pageerror", lambda err: errors.append(str(err))))
        tab = chrome.new_page()
        tab.goto("http://localhost/")
        return chrome, tab

    with tempfile.TemporaryDirectory() as profile:
        chrome, tab = open_browser(profile)
        shelf = tab.get_by_role("region", name="Saved books")
        form = tab.get_by_role("region", name="Save page", exact=True)
        save = form.get_by_role("button", name="Save page", exact=True)
        opened = shelf.get_by_role("button", name="Manual book")
        expect(shelf.get_by_text("No saved books yet.")).to_be_visible()
        file, fixture = linked_fixture()
        tab.evaluate("s => window.scanFixture = s", fixture)
        tab.locator("input[type=file]").set_input_files(file)
        expect(form).to_contain_text("Held passages excluded")
        form.get_by_label("Book title").fill("Manual book")
        label = form.get_by_label("Page number")
        label.fill("")
        expect(save).to_be_disabled()
        label.fill("12")
        rules = json.loads((ROOT / "database.rules.json").read_text())
        # Reproduce the production failure with the previous, pairing-only rules.
        try:
            pairing_only = {"rules": {"phoneRooms": rules["rules"]["phoneRooms"]}}
            assert database(".settings/rules", "PUT", pairing_only, "owner")[0] == 200
            save.click()
            expect(form).to_contain_text("Firebase denied access", timeout=15000)
            events = tab.evaluate("""() => Object.keys(localStorage).filter(k => k.startsWith('commonplace.scan'))
                .flatMap(k => JSON.parse(localStorage[k])).filter(e => e.stage === 'page_save')""")
            assert [e["outcome"] for e in events if e["outcome"] != "pending"] == ["started", "failed"]
            assert events[-1]["reason"] == "permission_denied"
            assert events[-1]["step"] == "books" and events[-1]["elapsedMs"] >= 0
        finally:
            assert database(".settings/rules", "PUT", rules, "owner")[0] == 200
        shelf.get_by_role("button", name="Retry library").click()
        writes = hold_reply(tab, "g")
        save.click()
        expect(form.get_by_text("Firebase took too long", exact=False)).to_be_visible(timeout=22000)
        tab.evaluate("releaseReply()")
        expect(save).to_be_enabled()
        assert tab.evaluate("databaseWrites") == writes

        writes = hold_reply(tab, "m")
        # Reject the first independent read. Checking again must only read.
        tab.route("**/libraries/**.json?**", lambda route: route.abort(), times=1)
        save.click()
        check = form.get_by_role("button", name="Check again")
        expect(check).to_be_visible(timeout=22000)
        for width in (1100, 390, 360):
            tab.set_viewport_size(dict(width=width, height=900))
            check.focus()
            expect(check).to_be_focused()
            assert tab.evaluate("document.documentElement.scrollWidth <= innerWidth")
        # The expected revision alone cannot confirm another writer's text.
        def different_page(route):
            response = route.fetch()
            data = response.json()
            data["items"][0]["text"] = "A different saved passage"
            route.fulfill(response=response, json=data)
        tab.route("**/libraries/**.json?**", different_page, times=1)
        check.click()
        expect(check).to_be_enabled()
        check.click()
        expect(form.get_by_text("Saved.", exact=True)).to_be_visible()
        assert tab.evaluate("databaseWrites") == writes + 1
        tab.evaluate("releaseReply()")
        assert tab.evaluate("""Object.keys(localStorage).filter(k => k.startsWith('commonplace.scan'))
            .flatMap(k => JSON.parse(localStorage[k])).filter(e => e.stage === 'page_save').at(-1).reason""") == "verified"
        opened.click()
        expect(shelf.get_by_text("invalid region", exact=True)).to_be_visible()
        expect(shelf.get_by_text("Passage 2", exact=True)).to_be_visible()
        expect(shelf.get_by_text("Passage 3", exact=True)).to_have_count(0)
        assert not ai_calls

        tab.get_by_role("button", name="Select manually").click()
        tab.locator(".annotation-item").filter(has_text="arrow note").click()
        tab.get_by_label("Note text").fill("Edited margin")
        tab.get_by_label("Linked passage", exact=True).select_option(label="Unlinked")
        link = tab.get_by_label("Linked passage", exact=True)
        for kind, text, quote in [
            ("Sticky note", "Sticky reminder", "Upper quote"), ("Page tab", "Chapter marker", "Lower quote"),
            ("Sticky note", "", "Lower quote"), ("Page tab", "", "Upper quote"), ("Page tab", "", None),
        ]:
            tab.get_by_role("radio", name=kind, exact=True).check()
            tab.get_by_role("button", name=f"Add {kind.lower()} box").click()
            tab.get_by_label("Visible label").fill(text)
            target = link.get_by_role("option", name=quote).get_attribute("value") if quote else "unlinked"
            link.select_option(target)
        assert tab.get_by_role("checkbox", checked=True).count() == 0
        book = form.get_by_label("Book", exact=True)
        book.select_option(label="Manual book")
        save.click()
        replace = form.get_by_role("button", name="Replace saved page")
        expect(replace).to_be_visible()
        cancel_replace = form.get_by_role("button", name="Cancel replacement")
        expected_gap = tab.evaluate("parseFloat(getComputedStyle(document.documentElement).fontSize) * .75")
        for width in (1100, 390, 360):
            tab.set_viewport_size(dict(width=width, height=900))
            first, second = replace.bounding_box(), cancel_replace.bounding_box()
            if width == 1100:
                assert abs(first["y"] - second["y"]) < 1
                assert second["x"] - first["x"] - first["width"] >= expected_gap - 1
            else:
                assert abs(second["x"] - first["x"]) < 1
                assert second["y"] - first["y"] - first["height"] >= expected_gap - 1
            assert tab.evaluate("document.documentElement.scrollWidth <= innerWidth")
        cancel_replace.click()
        expect(shelf.get_by_text("arrow note", exact=True)).to_be_visible()
        save.click()
        expect(replace).to_be_visible()

        # A different session updates the revision while the replacement prompt is open.
        libraries = database("libraries", token="owner")[1]
        uid, data = next((uid, lib) for uid, lib in libraries.items() if any(b["title"] == "Manual book" for b in lib["books"].values()))
        book_id, pages = next(iter(data["pages"].items()))
        page_id, original = next(iter(pages.items()))
        path = f"libraries/{uid}/pages/{book_id}/{page_id}"
        assert set(original) == {"label", "header", "items", "revision"}
        assert all(set(item) <= {"kind", "id", "text", "passageId"} for item in original["items"])
        original_items = {item["text"]: item for item in original["items"]}
        assert original_items["arrow note"]["passageId"] == original_items["Lower quote"]["id"]
        assert original_items["upper margin"]["passageId"] == original_items["Upper quote"]["id"]
        assert original["revision"] == 1
        database(path, "PATCH", {"header": "Newer saved version", "revision": 2}, "owner")
        replace.click()
        expect(form.get_by_text("Newer saved version", exact=True)).to_be_visible()
        replace.click()
        expect(form.get_by_text("Saved.", exact=True)).to_be_visible()
        updated = database(path, token="owner")[1]
        assert updated["revision"] == 3
        assert {i["text"] for i in updated["items"] if i["kind"] == "passage"} == {"Upper quote", "Lower quote"}
        quotes = {i["id"]: i["text"] for i in updated["items"] if i["kind"] == "passage"}
        markers = [i for i in updated["items"] if i["kind"] in ("sticky", "tab")]
        assert [(i["kind"], i["text"], quotes[i["passageId"]]) for i in markers] == [
            ("sticky", "Sticky reminder", "Upper quote"), ("tab", "Chapter marker", "Lower quote"),
            ("sticky", "", "Lower quote"), ("tab", "", "Upper quote")]
        assert "passageId" not in next(i for i in updated["items"] if i["text"] == "Edited margin")
        assert not ai_calls

        # Reject a save on the server, restore the demo rules and retry the same draft.
        blocked = json.loads(json.dumps(rules))
        blocked["rules"]["libraries"]["$uid"]["pages"]["$book"]["$page"][".write"] = False
        label.fill("iv")
        try:
            assert database(".settings/rules", "PUT", blocked, "owner")[0] == 200
            save.click()
            expect(form).to_contain_text("Firebase denied access")
        finally:
            assert database(".settings/rules", "PUT", rules, "owner")[0] == 200
        save.click()
        expect(form.get_by_text("Saved.", exact=True)).to_be_visible()
        label.fill("2")
        save.click()
        expect(shelf.get_by_role("heading")).to_have_text(["Saved books", "Page iv", "Page 2", "Page 12"])
        expect(form.get_by_text("Saved.", exact=True)).to_be_visible()

        tab.evaluate("window.scanFixture = undefined")
        tab.locator("input[type=file]").set_input_files(picture())
        tab.get_by_role("button", name="Send to Cloud AI").click()
        expect(book).to_have_value("matched")
        label.fill("21")
        save.click()
        expect(form.get_by_text("Saved.", exact=True)).to_be_visible()
        lookup["isbn"] = isbns[1]
        tab.locator("input[type=file]").set_input_files(picture())
        tab.get_by_role("button", name="Send to Cloud AI").click()
        expect(book).to_have_value("matched")
        label.fill("24")
        save.click()
        expect(form.get_by_text("Saved.", exact=True)).to_be_visible()
        saved_option = book.get_by_role("option").filter(has_text=author)
        expect(saved_option).to_have_count(1)
        stored = database(f"libraries/{uid}", token="owner")[1]
        [focus_id] = [k for k, v in stored["books"].items() if v["title"] == title]
        assert not focus_id.startswith("isbn-")
        assert len(stored["pages"][focus_id]) == 2
        assert len(ai_calls) == 4
        assert all("private auto note" not in json.dumps(body) for body in ai_calls)
        chrome.close()

        chrome, tab = open_browser(profile)
        shelf = tab.get_by_role("region", name="Saved books")
        focus = shelf.get_by_role("button", name=title)
        expect(focus).to_have_count(1)
        cover = shelf.get_by_alt_text(f"Cover of {title}")
        expect(cover).to_have_attribute("src", "https://covers.openlibrary.org/b/isbn/9783952506905-M.jpg?default=false")
        focus.click()
        expect(shelf.get_by_role("heading")).to_have_text(["Saved books", "Page 21", "Page 24"])
        shelf.get_by_role("button", name="Manual book").click()
        expect(shelf.get_by_role("heading")).to_have_text(["Saved books", "Page iv", "Page 2", "Page 12"])
        expect(shelf.get_by_text("Edited margin", exact=True)).to_have_count(3)
        saved = shelf.locator("article").filter(has=tab.get_by_role("heading", name="Page 12", exact=True))
        labels = saved.locator("dt").all_text_contents()
        values = saved.locator("dd").all_text_contents()
        passage = None
        reopened = []
        for label, value in zip(labels, values, strict=True):
            if label.startswith("Passage "):
                passage = value
            elif label in ("Sticky note", "Page tab"):
                reopened.append((passage, label, value))
        assert sorted(reopened) == sorted([
            ("Upper quote", "Sticky note", "Sticky reminder"), ("Upper quote", "Page tab", "Unlabeled"),
            ("Lower quote", "Page tab", "Chapter marker"), ("Lower quote", "Sticky note", "Unlabeled"),
        ]), reopened
        assert tab.evaluate("reads.length") == 0 and len(ai_calls) == 4
        assert tab.evaluate("document.documentElement.scrollWidth <= innerWidth")
        # Recreate the old two-ISBN shelf, including two different saved versions of page 21.
        left, right = ["isbn-" + isbn for isbn in isbns]
        page21 = hashlib.sha256(b"21").hexdigest()
        page24 = hashlib.sha256(b"24").hexdigest()
        pages = stored["pages"][focus_id]
        seed = {
            f"books/{focus_id}": None, f"pages/{focus_id}": None,
            f"books/{left}": stored["books"][focus_id],
            f"books/{right}": dict(title=title, author=author, isbn=isbns[1]),
            f"books/other-author": dict(title=title, author="Another writer"),
            f"pages/{left}/{page21}": dict(pages[page21], header="First saved copy"),
            f"pages/{right}/{page21}": dict(pages[page21], header="Second saved copy"),
            f"pages/{right}/{page24}": pages[page24],
        }
        assert database(f"libraries/{uid}", "PATCH", seed, "owner")[0] == 200
        focus = shelf.get_by_role("button", name=f"{title} {author}")
        expect(focus).to_have_count(1)
        expect(shelf.get_by_role("button", name=f"{title} Another writer")).to_be_visible()
        focus.click()
        expect(shelf.get_by_role("heading")).to_have_text(["Saved books", "Page 21", "Page 21", "Page 24"])
        tab.locator("input[type=file]").set_input_files(picture())
        form = tab.get_by_role("region", name="Save page", exact=True)
        # A manually entered title and author with no ISBN resolves to the same book.
        form.get_by_label("Book title").fill(title.upper())
        form.get_by_label("Author (optional)").fill("Ｄarius   Foroux ")
        label = form.get_by_label("Page number")
        label.fill("25")
        save = form.get_by_role("button", name="Save page", exact=True)
        save.click()
        expect(form.get_by_text("Saved.", exact=True)).to_be_visible()
        expect(shelf.get_by_role("heading", name="Page 25")).to_be_visible()
        label.fill("21")
        save.click()
        expect(form.get_by_text("First saved copy")).to_be_visible()
        expect(form.get_by_text("Second saved copy")).to_be_visible()
        form.get_by_role("button", name="Replace version 2").click()
        expect(form.get_by_text("Saved.", exact=True)).to_be_visible()
        stored = database(f"libraries/{uid}", token="owner")[1]
        assert set(stored["books"]) == {book_id, left, right, "other-author"}
        assert stored["pages"][left][page21]["header"] == "First saved copy"
        assert stored["pages"][right][page21]["revision"] == 2
        assert len(stored["pages"][left]) == 2

        # Two tabs saving a new book and page together get one save and one replacement prompt.
        other = chrome.new_page()
        other.goto("http://localhost/")
        other.locator("input[type=file]").set_input_files(picture())
        for page in [tab, other]:
            panel = page.get_by_role("region", name="Save page", exact=True)
            panel.get_by_label("Book title").fill("Concurrent book")
            panel.get_by_label("Author (optional)").fill("")
            panel.get_by_label("Page number").fill("1")
            expect(panel.get_by_role("button", name="Save page", exact=True)).to_be_enabled()
        for page in [tab, other]:
            page.get_by_role("button", name="Save page", exact=True).evaluate("(button) => button.click()")
        for page in [tab, other]:
            panel = page.get_by_role("region", name="Save page", exact=True)
            expect(panel.get_by_text("Saved.", exact=True).or_(panel.get_by_role("button", name="Replace saved page"))).to_be_visible()
        assert sum(page.get_by_role("button", name="Replace saved page").count() for page in [tab, other]) == 1
        # Search an unopened book, including metadata held only by its second legacy edition.
        search = shelf.get_by_role("searchbox", name="Search saved books")
        opened = shelf.get_by_role("button", name="Manual book")
        initial_reads = tab.evaluate("reads.length")
        initial_calls = len(ai_calls)
        database(f"libraries/{uid}/books/{right}", "PATCH", {"publisher": "Shelf Press", "year": "1991"}, "owner")
        for width in (360, 390, 1100):
            tab.set_viewport_size(dict(width=width, height=900))
            for query in ("978-9354 421679", "ＳＨＥＬＦ  1991", "sEcOnD", "chapter marker", "sticky reminder",
                          "manual edited margin", "manual upper quote", "manual 12"):
                search.fill(query)
                if query == "sEcOnD":
                    # Version two was replaced above, removing the old header.
                    expect(shelf.get_by_text("No matching books or pages.")).to_be_visible()
                elif query.startswith(("978", "Ｓ")):
                    expect(focus).to_be_visible()
                else:
                    expect(opened).to_be_visible()
                assert tab.evaluate("document.documentElement.scrollWidth <= innerWidth")
            search.fill("foroux first saved")
            expect(shelf.get_by_text("Matching pages · 21")).to_be_visible()
            focus.focus()
            tab.keyboard.press("Enter")
            expect(shelf.get_by_role("heading")).to_have_text(["Saved books", "Page 21"])
            focus.press("Tab")
            delete_book = shelf.get_by_role("button", name="Delete book")
            expect(delete_book).to_be_focused()
            button = delete_book.bounding_box()
            divider = shelf.get_by_role("article").first.bounding_box()
            clearance = divider["y"] - button["y"] - button["height"]
            assert clearance >= expected_gap - 1, (width, clearance, expected_gap)
            focus.click()
            search.fill("")
            expect(shelf.get_by_role("heading", name="Page 25")).to_be_visible()

        # Metadata search opens every page, ordered across the two storage IDs.
        search.fill("shelf press")
        focus.click()
        expect(shelf.get_by_role("heading")).to_have_text(["Saved books", "Page 21", "Page 21", "Page 24", "Page 25"])
        search.fill("")
        # A confirmation applies to the selected copy, even if the same page label occurs twice.
        first = shelf.get_by_role("article").filter(has_text="First saved copy")
        confirm = shelf.get_by_role("button", name="Confirm deletion")
        first.get_by_role("button", name="Delete page").click()
        cancel = shelf.get_by_role("button", name="Cancel", exact=True)
        expect(cancel).to_be_focused()
        cancel.press("Enter")
        expect(first).to_be_visible()
        first.get_by_role("button", name="Delete page").click()
        path = f"libraries/{uid}/pages/{left}/{page21}"
        assert database(path, "PATCH", {"revision": 2, "header": "Updated before deletion"}, "owner")[0] == 200
        confirm.click()
        confirmation = shelf.get_by_role("group", name="Confirm deletion")
        expect(confirmation.get_by_text("Updated before deletion")).to_be_visible()
        assert database(path, token="owner")[1]["revision"] == 2
        writes = hold_reply(tab, "p")
        confirm.click()
        expect(shelf.get_by_text(f"Deleted page 21 of {title} · {author}.")).to_be_visible(timeout=22000)
        expect(shelf.get_by_role("article").filter(has_text="Updated before deletion")).to_have_count(0)
        assert tab.evaluate("databaseWrites") == writes + 1
        tab.evaluate("releaseReply()")
        assert database(path, token="owner") == (200, None)
        assert database(f"libraries/{uid}/pages/{right}/{page21}", token="owner")[1]

        # A live search observes the deletion of a book's last page in another tab.
        other_shelf = other.get_by_role("region", name="Saved books")
        concurrent = other_shelf.get_by_role("button", name="Concurrent book", exact=True)
        concurrent.click()
        search.fill("concurrent 1")
        expect(shelf.get_by_text("Matching pages · 1")).to_be_visible()
        other_shelf.get_by_role("button", name="Delete page").click()
        other_shelf.get_by_role("button", name="Confirm deletion").click()
        expect(other_shelf.get_by_text("No saved pages yet.")).to_be_visible()
        expect(shelf.get_by_text("No matching books or pages.")).to_be_visible()
        search.fill("concurrent")
        expect(shelf.get_by_role("button", name="Concurrent book", exact=True)).to_be_visible()
        expect(form.get_by_label("Book", exact=True).get_by_role("option", name="Concurrent book")).to_have_count(1)

        page25 = hashlib.sha256(b"25").hexdigest()
        database(f"libraries/{uid}/pages/{left}/{page25}", "PATCH", {"header": "Selected chapter", "revision": 2}, "owner")
        search.fill("foroux selected chapter")
        focus.click()
        expect(shelf.get_by_role("heading")).to_have_text(["Saved books", "Page 25"])
        delete = shelf.get_by_role("button", name="Delete book")
        delete.click()
        expect(confirmation).to_contain_text("including pages hidden by search")
        cancel.click()
        delete.click()
        # Roll back a rejected optimistic write, then retry the same confirmation.
        denied = json.loads(json.dumps(rules))
        denied["rules"]["libraries"]["$uid"]["pages"]["$book"][".write"] = False
        try:
            assert database(".settings/rules", "PUT", denied, "owner")[0] == 200
            confirm.click()
            expect(shelf.get_by_text("Could not delete.", exact=False)).to_be_visible()
            assert database(f"libraries/{uid}/books/{left}", token="owner")[1]
        finally:
            assert database(".settings/rules", "PUT", rules, "owner")[0] == 200
        writes = hold_reply(tab, "m")
        confirm.click()
        expect(shelf.get_by_text(f"Deleted {title} · {author}.")).to_be_visible(timeout=22000)
        tab.evaluate("releaseReply()")
        assert tab.evaluate("databaseWrites") == writes + 1
        verified = tab.evaluate("""Object.keys(localStorage).filter(k => k.startsWith('commonplace.library'))
            .flatMap(k => JSON.parse(localStorage[k])).filter(e => e.reason === 'verified').map(e => e.stage)""")
        assert sorted(verified) == ["book_delete", "page_delete"]
        expect(shelf.get_by_text("No matching books or pages.")).to_be_visible()
        stored = database(f"libraries/{uid}", token="owner")[1]
        for branch in ("pages", "books"):
            assert left not in stored[branch] and right not in stored[branch]
        assert "other-author" in stored["books"] and book_id in stored["pages"]
        search.fill("")
        expect(shelf.get_by_role("button", name=f"{title} Another writer")).to_be_visible()
        # A denied page subscription must show a retry rather than a false empty result.
        denied = json.loads(json.dumps(rules))
        denied["rules"]["libraries"]["$uid"]["pages"]["$book"][".read"] = False
        try:
            assert database(".settings/rules", "PUT", denied, "owner")[0] == 200
            search.fill("edited margin")
            retry = shelf.get_by_role("button", name="Retry pages")
            expect(retry).to_be_visible()
            expect(shelf.get_by_text("No matching books or pages.")).to_have_count(0)
        finally:
            assert database(".settings/rules", "PUT", rules, "owner")[0] == 200
        retry.click()
        expect(shelf.get_by_text("Matching pages · iv, 2, 12")).to_be_visible()
        assert tab.evaluate("reads.length") == initial_reads and len(ai_calls) == initial_calls
        chrome.close()
        assert not errors, errors
