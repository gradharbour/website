"""Build the public site's image assets locally (no external services).

Run from the 01_Website folder:  python tools/make-public-assets.py
Needs Pillow. Writes into dist/:
  favicon.svg, favicon-32.png, favicon-192.png, favicon-512.png, apple-touch-icon.png, logo-76.png
  og-image.png (1200x630 default share image: logo + headline)
  grads-640.webp, grads-1200.webp, dashboard-preview.webp
  tour-overview-1200.webp, tour-overview-720.webp, tour-drawer-1200.webp, tour-drawer-720.webp
The tour images come from the real dashboard screenshots in docs/design/after.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist'
AFTER = ROOT / 'docs' / 'design' / 'after'
TEAL = (15, 77, 68)
INK = (18, 44, 42)
MUTED = (66, 94, 89)
CANVAS = (241, 243, 242)
FONTS = Path('C:/Windows/Fonts')


def font(name, size):
    for candidate in (name, 'arial.ttf'):
        try:
            return ImageFont.truetype(str(FONTS / candidate), size)
        except OSError:
            continue
    return ImageFont.load_default()


logo = Image.open(DIST / 'logo.png').convert('RGBA')

# Icons. The logo is a 192px square; scale down with a high-quality filter.
for size, name in ((32, 'favicon-32.png'), (192, 'favicon-192.png'), (76, 'logo-76.png')):
    logo.resize((size, size), Image.LANCZOS).save(DIST / name, optimize=True)
logo.resize((512, 512), Image.LANCZOS).save(DIST / 'favicon-512.png', optimize=True)
# Apple touch icon: opaque, 180px, small margin so iOS rounding does not clip the mark.
touch = Image.new('RGBA', (180, 180), TEAL + (255,))
touch.alpha_composite(logo.resize((180, 180), Image.LANCZOS))
touch.convert('RGB').save(DIST / 'apple-touch-icon.png', optimize=True)

# SVG favicon: the logo embedded as a small PNG so it matches the brand mark exactly.
import base64, io
buffer = io.BytesIO()
logo.resize((64, 64), Image.LANCZOS).save(buffer, 'PNG', optimize=True)
(DIST / 'favicon.svg').write_text(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
    f'<image width="64" height="64" href="data:image/png;base64,{base64.b64encode(buffer.getvalue()).decode()}"/></svg>\n',
    encoding='utf-8')

# Default social share image, 1200x630.
og = Image.new('RGB', (1200, 630), CANVAS)
draw = ImageDraw.Draw(og)
draw.rounded_rectangle((48, 48, 1152, 582), radius=36, fill=(255, 255, 255), outline=(222, 228, 226), width=2)
og.paste(logo.resize((96, 96), Image.LANCZOS), (112, 112), logo.resize((96, 96), Image.LANCZOS))
draw.text((228, 128), 'GradHarbour', font=font('segoeuib.ttf', 54), fill=INK)
draw.text((112, 268), 'Your job search in Ireland,', font=font('segoeuib.ttf', 66), fill=INK)
draw.text((112, 350), 'with a team behind you.', font=font('segoeuib.ttf', 66), fill=TEAL)
draw.text((112, 472), 'Shortlists and tailored CVs. You approve every application.', font=font('segoeui.ttf', 32), fill=MUTED)
og.save(DIST / 'og-image.png', optimize=True)

# Photos: WebP copies in two widths for srcset.
grads = Image.open(DIST / 'grads.jpg').convert('RGB')
grads.save(DIST / 'grads-1200.webp', quality=78, method=6)
grads.resize((640, round(640 * grads.height / grads.width)), Image.LANCZOS).save(DIST / 'grads-640.webp', quality=78, method=6)
Image.open(DIST / 'dashboard-preview.jpg').convert('RGB').save(DIST / 'dashboard-preview.webp', quality=80, method=6)

# Dashboard tour: the overview (top of the page, header to stat cards) and the job drawer.
overview = Image.open(AFTER / 'after-dashboard-v2-desktop-light.png').convert('RGB').crop((0, 0, 1440, 820))
drawer = Image.open(AFTER / 'after-dashboard-v2-drawer-desktop-light.png').convert('RGB')
for image, stem in ((overview, 'tour-overview'), (drawer, 'tour-drawer')):
    for width in (1200, 720):
        image.resize((width, round(width * image.height / image.width)), Image.LANCZOS).save(
            DIST / f'{stem}-{width}.webp', quality=80, method=6)

print('Assets written to', DIST)
