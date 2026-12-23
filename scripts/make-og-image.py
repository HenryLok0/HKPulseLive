#!/usr/bin/env python3
"""Generate assets/og-cover.png (1200x630) + PWA icons locally with Pillow.
The GitHub connector used by Muse cannot push binary files, so the repo
ships og-cover.svg/icon.svg; run this and commit the PNGs from a normal
checkout if a raster social preview is preferred."""
import random
from PIL import Image, ImageDraw, ImageFont
random.seed(23)
W, H = 1200, 630
img = Image.new("RGB", (W, H), (7, 11, 20)); d = ImageDraw.Draw(img, "RGBA")
d.polygon([(80,320),(420,260),(760,290),(1120,240),(1120,350),(700,400),(350,410),(80,390)], fill=(18,42,58))
d.polygon([(120,490),(500,440),(900,470),(1120,450),(1120,630),(120,630)], fill=(14,34,48))
colors = [(255,59,78),(0,229,195),(255,176,32),(91,140,255),(244,114,182),(52,211,153)]
for _ in range(2600):
    x = random.gauss(600,330); y = random.choice([random.gauss(340,60), random.gauss(510,55)])
    if 0 < x < W and 190 < y < H:
        r = random.choice([2,3]); d.ellipse([x-r,y-r,x+r,y+r], fill=random.choice(colors)+(215,))
d.rectangle([0,0,W,190], fill=(2,6,23,225))
try:
    f1 = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 76)
    f2 = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 34)
except Exception:
    f1 = f2 = ImageFont.load_default()
d.text((56,38), "HK Pulse Live", font=f1, fill=(248,250,252))
d.text((58,128), "Hong Kong citizen activity simulation", font=f2, fill=(186,230,253))
img.save("assets/og-cover.png")
for size, name in [(192,"icon-192.png"),(512,"icon-512.png"),(512,"icon-maskable-512.png")]:
    ic = Image.new("RGB",(size,size),(7,11,20)); dd = ImageDraw.Draw(ic)
    dd.ellipse([size*.18,size*.18,size*.82,size*.82], outline=(0,229,195), width=max(6,size//24))
    dd.ellipse([size*.38,size*.38,size*.62,size*.62], fill=(255,59,78))
    ic.save(f"assets/{name}")
print("wrote assets/og-cover.png + icons")
