"""Single-service hosting: the built website served by the API (Render free)."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.web import mount_web_app


def _client(root: Path) -> TestClient:
    (root / "index.html").write_text("<!doctype html><title>Smash It Up</title>")
    (root / "media").mkdir()
    (root / "media" / "enter-720.mp4").write_bytes(b"0123456789" * 100)
    (root / "assets").mkdir()
    (root / "assets" / "index-abc123.js").write_text("console.log(1)")
    (root / "assets" / "index-abc123.js.br").write_bytes(b"brotli-bytes")
    app = FastAPI()
    mount_web_app(app, str(root))
    return TestClient(app)


def test_venue_video_is_cached_and_seekable(tmp_path: Path) -> None:
    # iPhones only play MP4 when the server answers byte-range requests.
    r = _client(tmp_path).get("/media/enter-720.mp4", headers={"Range": "bytes=0-99"})
    assert r.status_code == 206
    assert len(r.content) == 100
    assert r.headers["cache-control"] == "public, max-age=604800"


def test_fingerprinted_bundles_stay_immutable(tmp_path: Path) -> None:
    r = _client(tmp_path).get("/assets/index-abc123.js")
    assert r.headers["cache-control"] == "public, max-age=31536000, immutable"


def test_new_pages_boot_the_app_under_a_csp_that_only_adds_the_map(tmp_path: Path) -> None:
    client = _client(tmp_path)
    for path in ("/play", "/pricing", "/tour", "/gallery", "/about", "/contact", "/faq", "/privacy"):
        r = client.get(path)
        assert r.status_code == 200, path
        assert r.headers["cache-control"] == "no-cache"
    csp = client.get("/").headers["content-security-policy"]
    assert "script-src 'self';" in csp
    assert "frame-ancestors 'none'" in csp
    assert "frame-src https://www.openstreetmap.org" in csp
    assert "unsafe-inline" not in csp


def test_compressed_bundle_is_served_to_browsers_that_accept_it(tmp_path: Path) -> None:
    client = _client(tmp_path)
    r = client.get("/assets/index-abc123.js", headers={"Accept-Encoding": "gzip, deflate, br"})
    assert r.headers["content-encoding"] == "br"
    assert r.headers["vary"] == "Accept-Encoding"
    assert r.headers["content-type"].startswith(("text/javascript", "application/javascript"))
    plain = client.get("/assets/index-abc123.js", headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in plain.headers
    assert plain.text == "console.log(1)"
