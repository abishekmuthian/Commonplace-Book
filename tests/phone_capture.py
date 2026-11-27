"""Run with the demo-phone Auth and Database emulators, desktop Chrome, Playwright, Pillow and pyzbar."""
import base64
import io
import json
import os
import subprocess
import tempfile
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

from PIL import Image
from playwright.sync_api import expect, sync_playwright
from pyzbar.pyzbar import decode

from saved_books import check_library
from manual_selection import ROOT, STUB, picture, stop_reading

NAMESPACE = "demo-phone-default-rtdb"


def request(url, method, data=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = Request(url, data=json.dumps(data).encode() if data is not None else None, headers=headers, method=method)
    try:
        with urlopen(req, timeout=10) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, None


def database(path, method="GET", data=None, token=None):
    url = f"http://127.0.0.1:9000/{path}.json?ns={NAMESPACE}"
    if token and token != "owner":
        return request(url + "&auth=" + token, method, data)
    return request(url, method, data, token)


def check_rules():
    def account():
        status, info = request("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=test",
                               "POST", {"returnSecureToken": True})
        assert status == 200
        return info["localId"], info["idToken"]

    desktop, host_token = account()
    phone, phone_token = account()
    other, other_token = account()
    path = f"phoneRooms/{desktop}/{uuid4().hex}"
    room = dict(desktop=desktop, created={".sv": "timestamp"}, offer="offer")
    assert database(path, "PUT", room, other_token)[0] == 401
    assert database(path, "PUT", room, host_token)[0] == 200
    assert database("phoneRooms", token=host_token)[0] == 401
    assert database(path, token=other_token)[0] == 401
    assert database(path + "/phone", "PUT", phone, phone_token)[0] == 200
    assert database(path + "/phone", "PUT", other, other_token)[0] == 401
    books = f"libraries/{desktop}/books"
    pages = f"libraries/{desktop}/pages/book"
    payload = {"label": "21", "header": "", "items": [{"id": "1", "kind": "note", "text": "test note"}], "revision": 1}
    assert database(books + "/book", "PUT", {"title": "A book"}, host_token)[0] == 200
    assert database(pages + "/page", "PUT", payload, host_token)[0] == 200
    for token in [None, phone_token, other_token]:
        assert database(books, token=token)[0] == 401
        assert database(pages, token=token)[0] == 401
        assert database(pages + "/another", "PUT", payload, token)[0] == 401
    assert database(pages + "/page", "PUT", payload, host_token)[0] == 401
    assert database(pages + "/another", "PUT", {**payload, "photo": "image"}, host_token)[0] == 401
    assert database(pages + "/page", "PUT", {**payload, "revision": 2}, host_token)[0] == 200
    for kind in ("tab", "sticky", "note", "passage"):
        for linked in (False, True):
            item = {"kind": kind, "id": "marker", "text": ""}
            if linked:
                item["passageId"] = "quote"
            items = [{"kind": "passage", "id": "quote", "text": "Printed text"}, item]
            expected = 200 if linked and kind in ("tab", "sticky") else 401
            assert database(f"{pages}/{kind}-{linked}", "PUT", {**payload, "items": items}, host_token)[0] == expected
    delete_book = {"books/book": None, "pages/book": None}
    for token in [None, other_token]:
        assert database(pages + "/page", "DELETE", token=token)[0] == 401
        assert database(f"libraries/{desktop}", "PATCH", delete_book, token)[0] == 401
    assert database(books + "/book", "DELETE", token=host_token)[0] == 401
    assert database(pages, "DELETE", token=host_token)[0] == 401
    assert database(f"libraries/{desktop}", "PATCH", delete_book, host_token)[0] == 200
    assert database(path + "/offer", token=phone_token) == (200, "offer")
    assert database(path + "/answer", "PUT", "answer", other_token)[0] == 401
    assert database(path + "/answer", "PUT", "answer", phone_token)[0] == 200
    assert database(path + "/photo", "PUT", "private", phone_token)[0] == 401
    assert database(path + "/offer", "PUT", "changed", host_token)[0] == 401
    assert database(path, "DELETE", token=host_token)[0] == 200
    # Seed an expired unclaimed room using only the local emulator administrator.
    assert database(path, "PUT", {**room, "created": 1}, "owner")[0] == 200
    assert database(path + "/phone", "PUT", phone, phone_token)[0] == 401
    assert database(path, token=host_token)[0] == 401
    assert database(path, "DELETE", token=host_token)[0] == 200


def check_transfer(browser, dist):
    defaults = "window.__FIREBASE_DEFAULTS__ = {emulatorHosts:{database:'127.0.0.1:9000',auth:'127.0.0.1:9099'}};"
    errors = []

    def page(width):
        context = browser.new_context(viewport=dict(width=width, height=900))
        context.grant_permissions(["local-network-access", "camera"])
        context.add_init_script(defaults + STUB)
        def route(request):
            url = urlparse(request.request.url)
            if url.hostname == "127.0.0.1" and url.port in (9000, 9099):
                return request.continue_()
            if url.hostname == "localhost":
                path = "index.html" if url.path in ("/", "/capture") else url.path.lstrip("/")
                return request.fulfill(path=str(dist / path))
            if "exchangeDebugToken" in url.path:
                return request.fulfill(json=dict(token="test", ttl="3600s"))
            return request.abort()
        context.route("**/*", route)
        tab = context.new_page()
        tab.on("pageerror", lambda error: errors.append(str(error)))
        return tab

    desktop, phone = page(1100), page(390)
    desktop.goto("http://localhost/")
    desktop.evaluate("window.scanFixture = {handwritten_note:'private note',underlined_passage:'',page_header:'',page_number:''}")
    phone_camera = desktop.get_by_role("button", name="Use phone camera").element_handle()
    phone_camera.click()
    qr = desktop.get_by_alt_text("Scan to pair your phone camera")
    def scan_code():
        expect(qr).to_be_visible(timeout=20000)
        image = Image.open(io.BytesIO(base64.b64decode(qr.get_attribute("src").split(",")[1])))
        return decode(image)[0].data.decode()

    link = scan_code()
    assert link.startswith("https://localhost/capture#")
    for width in (360, 390, 1100):
        desktop.set_viewport_size(dict(width=width, height=900))
        assert desktop.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
    phone.goto(link)
    expect(phone.get_by_text("Desktop connected.", exact=True)).to_be_visible(timeout=20000)
    for width in (360, 390, 1100):
        phone.set_viewport_size(dict(width=width, height=900))
        assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
    phone.set_viewport_size(dict(width=390, height=900))
    assert phone.evaluate("location.hash") == ""
    owner, room = urlparse(link).fragment.split(".")
    assert database(f"phoneRooms/{owner}/{room}", token="owner") == (200, None)
    phone.evaluate("""() => {
      window.getCamera = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async () => {throw new DOMException('', 'NotAllowedError')};
    }""")
    phone.get_by_role("button", name="Take photo").click()
    expect(phone.get_by_role("alert")).to_contain_text("Camera access was denied")
    choose = phone.get_by_label("Choose photo")
    send = phone.get_by_role("button", name="Send to desktop")
    phone.evaluate("() => { navigator.mediaDevices.getUserMedia = getCamera; }")
    phone.get_by_role("button", name="Take photo").click()
    phone.get_by_role("button", name="Use photo").click()
    send.click()
    expect(desktop.get_by_role("button", name="Left page")).to_be_visible()
    expect(phone.get_by_text("Desktop received your photo.")).to_be_visible()
    # Exercise chunking and backpressure with a multi-megabyte library photo.
    big = io.BytesIO()
    Image.effect_noise((1500, 1800), 80).save(big, "PNG")
    assert len(big.getvalue()) > 1024 * 1024
    large_photo = dict(name="page.png", mimeType="image/png", buffer=big.getvalue())
    choose.set_input_files(large_photo)
    expect(send).to_be_disabled()
    desktop.evaluate("window.pausePageRead = true")
    desktop.get_by_role("button", name="Left page").click()
    expect(send).to_be_disabled()
    stop_reading(desktop, phone_camera, "Use phone camera")
    expect(send).to_be_enabled()
    assert desktop.evaluate("reads.filter(kind => kind === 'page').length") == 1
    phone.get_by_role("button", name="Disconnect").click()
    fresh = desktop.get_by_role("button", name="Create fresh code")
    expect(fresh).to_be_visible()
    desktop.get_by_role("button", name="Retry reading").click()
    expect(desktop.get_by_text("Page read on this desktop.")).to_be_visible()
    expect(desktop.get_by_role("button", name="Retry reading")).to_have_count(0)
    assert desktop.evaluate("reads.filter(kind => kind === 'page').length") == 2

    fresh.click()
    phone.goto(scan_code())
    expect(phone.get_by_text("Desktop connected.", exact=True)).to_be_visible(timeout=20000)
    choose.set_input_files(large_photo)
    send.click()
    expect(desktop.get_by_text("Page read on this desktop.")).to_be_visible()
    expect(phone.get_by_text("Desktop received your photo.")).to_be_visible()
    assert phone.evaluate("reads.length") == 0

    # Corrupt file and interrupted transmission both leave the last scan intact.
    choose.set_input_files(dict(name="bad.png", mimeType="image/png", buffer=b"bad"))
    send.click()
    expect(phone.get_by_role("alert")).to_contain_text("could not be read")
    choose.set_input_files(picture())
    phone.evaluate("""() => {
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function(value) {
        if (value instanceof ArrayBuffer) { this.close(); return; }
        return send.call(this, value);
      };
    }""")
    send.click()
    expect(desktop.get_by_role("button", name="Create fresh code")).to_be_visible()
    expect(desktop.get_by_text("private note", exact=True).last).to_be_visible()
    assert desktop.evaluate("reads.filter(kind => kind === 'page').length") == 3
    # A phone claims the invitation but cannot establish a route to the desktop.
    desktop.clock.install()
    fresh.click()
    blocked = page(390)
    blocked.add_init_script("RTCPeerConnection.prototype.setRemoteDescription = () => new Promise(() => {});")
    blocked.goto(scan_code())
    expect(desktop.get_by_text("Connecting to phone…")).to_be_visible()
    desktop.clock.fast_forward(31_000)
    expect(desktop.get_by_text("Could not connect directly.", exact=False)).to_be_visible()
    blocked.context.close()

    fresh.click()
    phone.goto(scan_code())
    expect(phone.get_by_text("Desktop connected.", exact=True)).to_be_visible(timeout=20000)
    phone.get_by_role("button", name="Disconnect").click()
    expect(fresh).to_be_visible()
    assert desktop.evaluate("reads.filter(kind => kind === 'page').length") == 3
    assert not errors, errors
    desktop.context.close()
    phone.context.close()


if __name__ == "__main__":
    check_rules()
    print("Pairing rules passed", flush=True)
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        dist = Path(tmp) / "dist"
        config = dict(VITE_FIREBASE_API_KEY="test", VITE_FIREBASE_PROJECT_ID="demo-phone",
                      VITE_FIREBASE_APP_ID="1:123:web:dummy", VITE_RECAPTCHA_SITE_KEY="test",
                      VITE_FIREBASE_DATABASE_URL=f"http://127.0.0.1:9000?ns={NAMESPACE}",
                      VITE_PHONE_CAPTURE_ORIGIN="https://localhost")
        subprocess.run(["node_modules/.bin/vite", "build", "--outDir", str(dist)],
                       env={**os.environ, **config}, cwd=ROOT, check=True)
        browser = pw.chromium.launch(channel="chrome", args=["--allow-loopback-in-peer-connection", "--use-fake-device-for-media-stream"])
        check_library(pw, dist, database)
        print("Saved books and browser restart checks passed", flush=True)
        check_transfer(browser, dist)
        browser.close()
    print("Two-browser QR capture passed")
