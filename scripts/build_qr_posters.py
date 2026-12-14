# /// script
# requires-python = ">=3.11"
# dependencies = ["segno>=1.6", "reportlab>=4.2", "fonttools>=4.50"]
# ///
"""Print-ready files for Smash It Up's permanent QR codes (ADR-030).

    uv run scripts/build_qr_posters.py --out <folder> [--base https://smashitup.in]

Writes one PDF with an A4 poster per code plus a cut-out sheet of all five, and a plain SVG and PNG of each code
for a print shop. The codes only ever point at the venue's own domain, so they never need reprinting:

  Court 1        /q/court-1       opens the booking page with Court 1 chosen
  Court 2        /q/court-2       opens the booking page with Court 2 chosen
  Both courts    /q/smash-it-up   opens the booking page with both courts
  Find us        /directions      hands over to Google Maps
  Website        /                the home page

Posters carry nothing that can change (no prices, hours or phone numbers), only what the code opens and the
domain printed under it, so players can check a sticker hasn't been covered by a fake one.
"""

from __future__ import annotations

import argparse
import tempfile
from dataclasses import dataclass
from pathlib import Path

import segno
from fontTools.ttLib import TTFont as FontFile
from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

ROOT = Path(__file__).resolve().parents[1]
FONTS = ROOT / "frontend/node_modules/@fontsource"
LOGO = ROOT / "frontend/public/brand/smash-it-up-logo-original.jpg"

NAVY = HexColor("#04294A")
INK = HexColor("#07131C")  # same dark as the app's QR renderer: navy-black on white scans best
LIME = HexColor("#C7F317")
GREY = HexColor("#4A5560")

# Owner-confirmed address (frontend/src/site/content.ts).
ADDRESS = ("KT No 71, 9th Cross, Chamundeswari Nagar", "Opposite District Jail, Bannur Road", "Mandya 571401")


@dataclass(frozen=True)
class Code:
    key: str  # file name stem
    path: str
    title: str
    action: str
    extra: tuple[str, ...] = ()


CODES = (
    Code("court-1", "/q/court-1", "COURT 1", "Scan to book Court 1"),
    Code("court-2", "/q/court-2", "COURT 2", "Scan to book Court 2"),
    Code("both-courts", "/q/smash-it-up", "BOOK A COURT", "Scan to book Court 1 or Court 2"),
    Code("find-us", "/directions", "FIND US", "Scan for directions in Google Maps", ADDRESS),
    Code("website", "", "OUR WEBSITE", "Scan for prices, photos, the tour and booking"),
)


def _font(name: str, family: str, weight: int, work: Path) -> None:
    """Fontsource ships web fonts only; ReportLab needs TrueType, so unwrap the WOFF into a private folder."""
    woff = FONTS / family / "files" / f"{family}-latin-{weight}-normal.woff"
    ttf = work / f"{family}-{weight}.ttf"
    font = FontFile(str(woff))
    font.flavor = None
    font.save(str(ttf))
    pdfmetrics.registerFont(TTFont(name, str(ttf)))


def _qr(url: str) -> segno.QRCode:
    # Level Q (25% recovery) and never a Micro QR: same settings as app.modules.qr.service.render.
    return segno.make(url, error="q", micro=False)


def _draw_qr(c: Canvas, qr: segno.QRCode, x: float, y: float, size: float) -> None:
    """Modules as merged horizontal runs: crisp at any print size, no hairline gaps between squares."""
    rows = list(qr.matrix_iter(scale=1, border=4))
    module = size / len(rows)
    c.setFillColor(white)
    c.rect(x, y, size, size, stroke=0, fill=1)
    c.setFillColor(INK)
    for r, row in enumerate(rows):
        top = y + size - (r + 1) * module
        start = None
        for col, dark in enumerate([*row, 0]):
            if dark and start is None:
                start = col
            elif not dark and start is not None:
                c.rect(x + start * module, top, (col - start) * module, module, stroke=0, fill=1)
                start = None


def _text(c: Canvas, text: str, centre_x: float, y: float, font: str, size: float, color, space: float = 0) -> None:
    width = pdfmetrics.stringWidth(text, font, size) + space * (len(text) - 1)
    c.saveState()  # letter spacing is graphics state in PDF: keep it from leaking into later text
    t = c.beginText(centre_x - width / 2, y)
    t.setFont(font, size)
    t.setFillColor(color)
    t.setCharSpace(space)
    t.textOut(text)
    c.drawText(t)
    c.restoreState()


def _centered(c: Canvas, text: str, y: float, font: str, size: float, color, space: float = 0) -> None:
    _text(c, text, A4[0] / 2, y, font, size, color, space)


def _shown(url: str) -> str:
    return url.removeprefix("https://").removeprefix("http://")


def _logo(c: Canvas, x: float, y: float, size: float, radius: float) -> None:
    c.saveState()
    p = c.beginPath()
    p.roundRect(x, y, size, size, radius)
    c.clipPath(p, stroke=0, fill=0)
    c.drawImage(str(LOGO), x, y, size, size)
    c.restoreState()


def poster(c: Canvas, code: Code, url: str) -> None:
    w, h = A4
    _logo(c, (w - 46 * mm) / 2, h - 61 * mm, 46 * mm, 5 * mm)
    _centered(c, code.title, h - 84 * mm, "Condensed-900", 60, NAVY, 1.5)
    _centered(c, code.action, h - 96 * mm, "Barlow-600", 19, INK)

    # Smaller code when the poster also carries an address, so the footer keeps its breathing room.
    frame, qr_size = (120 * mm, 106 * mm) if code.extra else (132 * mm, 118 * mm)
    fx, fy = (w - frame) / 2, h - 108 * mm - frame
    c.setFillColor(white)
    c.setStrokeColor(LIME)
    c.setLineWidth(2.4 * mm)
    c.roundRect(fx, fy, frame, frame, 7 * mm, stroke=1, fill=1)
    _draw_qr(c, _qr(url), (w - qr_size) / 2, fy + (frame - qr_size) / 2, qr_size)

    y = fy - 13 * mm
    _centered(c, _shown(url), y, "Barlow-700", 24, NAVY, 0.5)
    for line in code.extra:
        y -= 6.5 * mm
        _centered(c, line, y, "Barlow-500", 12.5, GREY)

    c.setFillColor(LIME)
    c.rect(0, 0, w, 3 * mm, stroke=0, fill=1)
    warning = "Only pay on smashitup.in. If the address under the code is different, please tell the desk."
    _centered(c, warning, 14 * mm, "Barlow-400", 10.5, GREY)
    _centered(c, "PLAY HARD. STAY ACTIVE.", 8 * mm, "Condensed-800", 11, NAVY, 2)
    c.showPage()


def sheet(c: Canvas, base: str) -> None:
    """All five on one page, for small stickers or the desk. Dashed lines are cut lines."""
    w, h = A4
    _centered(c, "SMASH IT UP · QR CODES", h - 17 * mm, "Condensed-900", 22, NAVY, 1)
    cols, cell_w, cell_h = 2, 90 * mm, 84 * mm
    left = (w - cols * cell_w) / 2
    top = h - 26 * mm
    c.setDash(2, 3)
    c.setStrokeColor(GREY)
    c.setLineWidth(0.3)
    for i, code in enumerate(CODES):
        col, row = i % cols, i // cols
        x = left + col * cell_w if i < 4 else (w - cell_w) / 2
        y = top - (row + 1) * cell_h
        c.rect(x, y, cell_w, cell_h, stroke=1, fill=0)
        url = base + code.path
        q = 56 * mm
        _draw_qr(c, _qr(url), x + (cell_w - q) / 2, y + 17 * mm, q)
        _text(c, code.title, x + cell_w / 2, y + 76 * mm, "Condensed-900", 17, NAVY, 0.5)
        _text(c, _shown(url), x + cell_w / 2, y + 10 * mm, "Barlow-700", 10.5, NAVY)
        _text(c, code.action, x + cell_w / 2, y + 5 * mm, "Barlow-400", 8.5, GREY)
    c.showPage()


def _write(out: Path, base: str) -> None:
    """The posters PDF (with the cut sheet), then a plain SVG and PNG of each code."""
    pdf = out / "Smash It Up QR posters.pdf"
    c = Canvas(str(pdf), pagesize=A4)
    c.setTitle("Smash It Up QR posters")
    c.setAuthor("KVS Ventures")
    for code in CODES:
        poster(c, code, base + code.path)
    sheet(c, base)
    c.save()

    for code in CODES:
        qr = _qr(base + code.path)
        stem = out / f"Smash It Up QR {code.key}"
        qr.save(f"{stem}.svg", scale=10, border=4, dark="#07131C", light="#FFFFFF")
        qr.save(f"{stem}.png", scale=40, border=4, dark="#07131C", light="#FFFFFF")
        print(f"{code.title:<13} {base + code.path}")
    print(f"wrote {pdf}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--base", default="https://smashitup.in")
    args = parser.parse_args()
    base = args.base.rstrip("/")
    args.out.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="siu-fonts-") as work:
        for name, family, weight in (
            ("Condensed-900", "barlow-condensed", 900),
            ("Condensed-800", "barlow-condensed", 800),
            ("Barlow-400", "barlow", 400),
            ("Barlow-500", "barlow", 500),
            ("Barlow-600", "barlow", 600),
            ("Barlow-700", "barlow", 700),
        ):
            _font(name, family, weight, Path(work))
        _write(args.out, base)


if __name__ == "__main__":
    main()
