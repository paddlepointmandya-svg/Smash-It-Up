"""Small web copies of the two logos for places that show them at icon size (header, footer, credits).

The full logos stay as they are (the 3D paddle and print pages use them); this only writes new files next to them.
Usage: python3 -I scripts/build_brand_icons.py frontend/public/brand
"""

import sys
from pathlib import Path

from PIL import Image

brand = Path(sys.argv[1])

# source file -> (output stem, widths)
JOBS = {
    "smash-it-up-logo.webp": ("smash-it-up-logo", [96, 160, 256]),
    "kvs-ventures-logo.png": ("kvs-ventures-logo", [64, 240]),
}

for source, (stem, widths) in JOBS.items():
    img = Image.open(brand / source).convert("RGBA")
    for w in widths:
        target = brand / f"{stem}-{w}.webp"
        img.resize((w, round(img.height * w / img.width)), Image.LANCZOS).save(
            target, "WEBP", quality=82, alpha_quality=85, method=6
        )
        print(f"{target.name}: {target.stat().st_size // 1024} KB")
