"""Prepare icons in the deployment checkout without modifying the SVG sources."""
import base64
import io
from pathlib import Path
import sys

from PIL import Image, ImageOps
import resvg_py


logo = Path("orma-icon-editable.svg")
pin = Path("map_pin_green_single.svg")
base = "https://raw.githubusercontent.com/KUWAnOTi/orma/"

html_path = Path("index.html")
html = html_path.read_text(encoding="utf-8")
for svg in (logo, pin, Path("nearby-alert.svg")):
    url = base + "main/" + svg.name
    if url not in html:
        raise ValueError(f"Missing icon reference: {svg.name}")
    encoded = base64.b64encode(svg.read_bytes()).decode("ascii")
    html = html.replace(url, "data:image/svg+xml;base64," + encoded)

image = Image.open(io.BytesIO(resvg_py.svg_to_bytes(svg_path=str(pin), width=360))).convert("RGBA")
image = ImageOps.contain(image, (180, 180), Image.Resampling.LANCZOS)
canvas = Image.new("RGBA", (180, 180))
canvas.alpha_composite(image, ((180-image.width)//2, (180-image.height)//2))
if not canvas.getbbox():
    raise ValueError("The generated favicon is empty")
canvas.save(sys.argv[1])
html_path.write_text(html, encoding="utf-8")
