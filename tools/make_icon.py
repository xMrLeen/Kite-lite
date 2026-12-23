# Draws the app icon: three status lamps on a slate tile.  python tools/make_icon.py
import pathlib
from PIL import Image, ImageDraw
root = pathlib.Path(__file__).resolve().parent.parent
n = 1024
img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((40, 40, n - 40, n - 40), radius=230, fill=(36, 41, 51, 255))
for x, h, col in ((232, 300, (76, 194, 255)), (447, 520, (255, 178, 36)), (662, 380, (74, 222, 128))):
    d.rounded_rectangle((x, (n - h) // 2, x + 130, (n + h) // 2), radius=65, fill=col + (255,))
img.resize((256, 256), Image.LANCZOS).save(root / "ui" / "icon.png")
img.resize((256, 256), Image.LANCZOS).save(root / "ui" / "icon.ico", sizes=[(s, s) for s in (16, 20, 24, 32, 40, 48, 64, 128, 256)])
