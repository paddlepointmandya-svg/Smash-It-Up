"""Single-service hosting helpers: serve the built web app from the API process, and an in-process sweeper.

Used where one free web service must host everything (e.g. Render free + Neon). With Docker Compose the bundled
nginx serves the web app instead and the `sweeper` profile runs `courtos expire-holds`.
"""

import logging
import mimetypes
import threading
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response

log = logging.getLogger("courtos.web")

# Same policy as frontend/nginx.conf. frame-src: the map on the Visit page (OpenStreetMap embed).
CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; "
    "connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; "
    "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; frame-src https://www.openstreetmap.org"
)


_PRECOMPRESSED = (".js", ".css", ".html", ".svg", ".json", ".webmanifest", ".xml", ".txt")


def _file(target: Path, request: Request, headers: dict[str, str]) -> FileResponse:
    """The file itself, or its build-time .br/.gz copy when the browser accepts that encoding."""
    if target.suffix in _PRECOMPRESSED:
        accept = request.headers.get("accept-encoding", "").lower()
        media_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        for encoding, ext in (("br", ".br"), ("gzip", ".gz")):
            variant = target.with_name(target.name + ext)
            if encoding in accept and variant.is_file():
                return FileResponse(
                    variant,
                    media_type=media_type,
                    headers={**headers, "Content-Encoding": encoding, "Vary": "Accept-Encoding"},
                )
    return FileResponse(target, headers=headers)


def mount_web_app(app: FastAPI, static_dir: str) -> None:
    root = Path(static_dir).resolve()
    index = root / "index.html"
    if not index.is_file():
        raise RuntimeError(f"STATIC_DIR={static_dir} has no index.html (build the frontend first)")

    @app.get("/{path:path}", include_in_schema=False)
    def web_app(path: str, request: Request) -> Response:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404)
        target = (root / path).resolve()
        if path and target.is_file() and target.is_relative_to(root):
            if path.startswith("assets/"):  # Vite fingerprints these: cache forever
                cache = "public, max-age=31536000, immutable"
            elif path.startswith(("media/", "brand/")):  # photos, video, logos: rarely change
                cache = "public, max-age=604800"
            else:
                cache = "public, max-age=3600"
            return _file(target, request, {"Cache-Control": cache, "Content-Security-Policy": CSP})
        if path.startswith("assets/"):
            raise HTTPException(status_code=404)  # a missing chunk must not get index.html
        return _file(index, request, {"Cache-Control": "no-cache", "Content-Security-Policy": CSP})


class Sweeper:
    """Runs bookings.sweep every N minutes in a daemon thread (one API instance only)."""

    def __init__(self, interval_minutes: int) -> None:
        self.interval = interval_minutes * 60
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name="courtos-sweeper", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        from app.core.db import SessionLocal
        from app.modules.bookings.service import sweep

        while not self._stop.wait(self.interval):
            try:
                with SessionLocal() as db:
                    result = sweep(db)
                    db.commit()
                if any(result.values()):
                    log.info("sweep", extra={"result": result})
            except Exception:  # keep the thread alive; the next run retries
                log.exception("sweep_failed")
