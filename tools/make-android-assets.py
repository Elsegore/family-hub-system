#!/usr/bin/env python3
"""Generate Android launcher icons + mint splash screens for parent-app and clara-app.

Art: a friendly family monster (green for Parent, pink for Clara) with a gold star.
Requires Pillow (PIL). Usage:
    python tools/make-android-assets.py [--root <repo root>]
Writes into <app>/android/app/src/main/res for each app that has an android/ folder.
"""
import math
import os
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps

S = 1024
DENSITIES = [('mdpi', 1.0), ('hdpi', 1.5), ('xhdpi', 2.0), ('xxhdpi', 3.0), ('xxxhdpi', 4.0)]

MINT = (232, 243, 228)
CREAM = (247, 243, 227)
PINK_CREAM = (253, 236, 238)
INK = (18, 53, 36)
GOLD = (255, 183, 3)
GOLD_LIGHT = (255, 209, 102)
WHITE = (255, 255, 255)

PALETTES = {
    'parent': {
        'bg_top': MINT, 'bg_bottom': CREAM, 'adaptive_bg': '#e8f3e4',
        'body_top': (58, 154, 102), 'body_bottom': (24, 99, 61), 'ear': (24, 99, 61),
        'belly': (150, 216, 176), 'cheek': (255, 158, 180),
        'title': 'Family Hub', 'subtitle': 'Parent',
        'sparkles': False,
    },
    'clara': {
        'bg_top': MINT, 'bg_bottom': PINK_CREAM, 'adaptive_bg': '#e8f3e4',
        'body_top': (247, 140, 168), 'body_bottom': (216, 72, 116), 'ear': (216, 72, 116),
        'belly': (255, 212, 222), 'cheek': (255, 120, 150),
        'title': 'Chore Stars', 'subtitle': 'Clara',
        'sparkles': True,
    },
}

SPLASH_SIZES = {
    'drawable': (480, 320),
    'drawable-land-mdpi': (480, 320),
    'drawable-land-hdpi': (800, 480),
    'drawable-land-xhdpi': (1280, 720),
    'drawable-land-xxhdpi': (1600, 960),
    'drawable-land-xxxhdpi': (1920, 1280),
    'drawable-port-mdpi': (320, 480),
    'drawable-port-hdpi': (480, 800),
    'drawable-port-xhdpi': (720, 1280),
    'drawable-port-xxhdpi': (960, 1600),
    'drawable-port-xxxhdpi': (1280, 1920),
}

ICON_SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
FOREGROUND_SIZES = {'mdpi': 108, 'hdpi': 162, 'xhdpi': 216, 'xxhdpi': 324, 'xxxhdpi': 432}


def vertical_gradient(size, top, bottom):
    w, h = size
    gray = Image.linear_gradient('L').resize((w, h))
    return ImageOps.colorize(gray, top, bottom).convert('RGBA')


def diagonal_gradient(size, top, bottom):
    """Soft top-left -> bottom-right gradient."""
    w, h = size
    # Build a small gradient mask and scale up for smoothness.
    small = Image.new('L', (64, 64))
    px = small.load()
    for y in range(64):
        for x in range(64):
            t = (x / 63.0 * 0.45) + (y / 63.0 * 0.55)
            px[x, y] = int(round(255 * t))
    gray = small.resize((w, h), Image.BICUBIC)
    return ImageOps.colorize(gray, top, bottom).convert('RGBA')


def star_points(cx, cy, outer, inner, n=5, rotation=-90):
    pts = []
    for i in range(2 * n):
        r = outer if i % 2 == 0 else inner
        a = math.radians(rotation + i * 180.0 / n)
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def sparkle(draw, cx, cy, r, fill):
    """Four-point sparkle."""
    pts = []
    for i in range(8):
        rr = r if i % 2 == 0 else r * 0.32
        a = math.radians(-90 + i * 45)
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    draw.polygon(pts, fill=fill)


def make_art(pal):
    """Draw monster + star on a transparent 1024x1024 canvas."""
    art = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(art)

    # Ears behind the body
    for cx in (338, 686):
        d.ellipse([cx - 66, 176, cx + 66, 308], fill=pal['ear'] + (255,))

    # Body with vertical gradient, clipped to rounded blob
    body_mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(body_mask).rounded_rectangle([242, 252, 782, 792], radius=224, fill=255)
    body = vertical_gradient((S, S), pal['body_top'], pal['body_bottom'])
    art.paste(body, (0, 0), body_mask)
    d = ImageDraw.Draw(art)

    # Soft highlight on upper-left of body
    hl = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(hl).ellipse([288, 286, 492, 388], fill=(255, 255, 255, 38))
    hl.putalpha(ImageChops.multiply(hl.getchannel('A'), body_mask))
    art = Image.alpha_composite(art, hl)

    # Belly patch clipped to body
    belly = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(belly).ellipse([358, 560, 666, 762], fill=pal['belly'] + (185,))
    belly.putalpha(ImageChops.multiply(belly.getchannel('A'), body_mask))
    art = Image.alpha_composite(art, belly)

    # Cheeks
    cheeks = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    cd = ImageDraw.Draw(cheeks)
    cd.ellipse([258, 584, 350, 646], fill=pal['cheek'] + (185,))
    cd.ellipse([674, 584, 766, 646], fill=pal['cheek'] + (185,))
    cheeks.putalpha(ImageChops.multiply(cheeks.getchannel('A'), body_mask))
    art = Image.alpha_composite(art, cheeks)

    d = ImageDraw.Draw(art)
    # Eyes
    for cx, px in ((414, 428), (610, 596)):
        d.ellipse([cx - 78, 430, cx + 78, 586], fill=WHITE + (255,))
        d.ellipse([px - 41, 474, px + 41, 556], fill=INK + (255,))
        d.ellipse([px - 20, 482, px + 6, 508], fill=WHITE + (235,))

    # Open smile with tongue, clipped to mouth shape
    mouth_mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mouth_mask).pieslice([444, 560, 580, 684], 0, 180, fill=255)
    mouth = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    md = ImageDraw.Draw(mouth)
    md.pieslice([444, 560, 580, 684], 0, 180, fill=INK + (255,))
    tongue = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(tongue).ellipse([480, 640, 544, 688], fill=(255, 138, 160, 255))
    tongue.putalpha(ImageChops.multiply(tongue.getchannel('A'), mouth_mask))
    mouth = Image.alpha_composite(mouth, tongue)
    mouth.putalpha(ImageChops.multiply(mouth.getchannel('A'), mouth_mask))
    art = Image.alpha_composite(art, mouth)

    # Optional sparkles for Clara (outside the body silhouette so they don't cover the face)
    if pal.get('sparkles'):
        outside = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        od = ImageDraw.Draw(outside)
        sparkle(od, 286, 244, 44, GOLD_LIGHT + (255,))
        sparkle(od, 212, 356, 25, GOLD + (235,))
        outside.putalpha(ImageChops.multiply(outside.getchannel('A'), ImageOps.invert(body_mask)))
        art = Image.alpha_composite(art, outside)

    # Gold star badge (dark green border + gold gradient + highlight sparkle)
    scx, scy = 742, 724
    border = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(border).polygon(star_points(scx, scy, 176, 88), fill=INK + (255,))
    art = Image.alpha_composite(art, border)

    star_mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(star_mask).polygon(star_points(scx, scy, 148, 66), fill=255)
    gold = vertical_gradient((S, S), GOLD_LIGHT, GOLD)
    art.paste(gold, (0, 0), star_mask)

    d = ImageDraw.Draw(art)
    sparkle(d, scx - 34, scy - 30, 34, WHITE + (235,))

    return art


def alpha_bbox_and_radius(art):
    bbox = art.getchannel('A').getbbox()
    crop = art.crop(bbox)
    w, h = crop.size
    small = crop.getchannel('A').resize((96, 96))
    px = small.load()
    max_r = 0.0
    for y in range(96):
        for x in range(96):
            if px[x, y] > 24:
                dx = (x + 0.5 - 48.0) * (w / 96.0)
                dy = (y + 0.5 - 48.0) * (h / 96.0)
                max_r = max(max_r, math.hypot(dx, dy))
    return crop, max_r


def fit_art(art, canvas_size, radius_fraction=None, box_fraction=None):
    """Return art scaled/centered on a transparent canvas of canvas_size."""
    crop, max_r = alpha_bbox_and_radius(art)
    cw, ch = crop.size
    if radius_fraction is not None:
        scale = (radius_fraction * canvas_size) / max_r
    else:
        scale = (box_fraction * canvas_size) / max(cw, ch)
    nw, nh = max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))
    resized = crop.resize((nw, nh), Image.LANCZOS)
    out = Image.new('RGBA', (canvas_size, canvas_size), (0, 0, 0, 0))
    out.alpha_composite(resized, ((canvas_size - nw) // 2, (canvas_size - nh) // 2))
    return out


def rounded_bg(size, pal, shape='square'):
    bg = diagonal_gradient((size, size), pal['bg_top'], pal['bg_bottom'])
    mask = Image.new('L', (size, size), 0)
    md = ImageDraw.Draw(mask)
    if shape == 'circle':
        md.ellipse([0, 0, size - 1, size - 1], fill=255)
    else:
        md.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.22), fill=255)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    return out


def legacy_icon(art, size, pal, round_icon=False):
    base = rounded_bg(size, pal, 'circle' if round_icon else 'square')
    fitted = fit_art(art, size, radius_fraction=0.40 if round_icon else 0.455)
    return Image.alpha_composite(base, fitted)


def adaptive_foreground(art, size):
    # 66dp safe circle of the 108dp canvas = 0.3056 * size radius; keep a hair inside.
    return fit_art(art, size, radius_fraction=0.30)


def load_font(px, bold=True):
    candidates = [
        r'C:\Windows\Fonts\segoeuib.ttf' if bold else r'C:\Windows\Fonts\segoeui.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
        '/Library/Fonts/Arial Bold.ttf',
    ]
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, px)
    return ImageFont.load_default()


def centered_text(draw, cx, y, text, font, fill):
    bbox = draw.textbbox((0, 0), text, font=font)
    w = bbox[2] - bbox[0]
    h = bbox[3] - bbox[1]
    draw.text((cx - w / 2 - bbox[0], y - bbox[1]), text, font=font, fill=fill)
    return h


def make_splash(art, pal, size):
    w, h = size
    img = diagonal_gradient((w, h), pal['bg_top'], pal['bg_bottom'])
    d = ImageDraw.Draw(img)
    mn = min(w, h)

    # Faint decorative sparkles / dots in the corners
    deco = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    dd = ImageDraw.Draw(deco)
    sparkle(dd, w * 0.14, h * 0.14, mn * 0.055, (255, 255, 255, 165))
    sparkle(dd, w * 0.87, h * 0.20, mn * 0.035, GOLD_LIGHT + (120,))
    sparkle(dd, w * 0.82, h * 0.83, mn * 0.050, (255, 255, 255, 130))
    sparkle(dd, w * 0.16, h * 0.78, mn * 0.032, GOLD_LIGHT + (95,))
    img = Image.alpha_composite(img, deco)
    d = ImageDraw.Draw(img)

    # Logo + text block, vertically centered together
    logo_px = int(mn * 0.50)
    title_px = max(18, int(mn * 0.085))
    sub_px = max(11, int(mn * 0.040))
    title_font = load_font(title_px, True)
    sub_font = load_font(sub_px, True)

    # Measure text heights
    tb = d.textbbox((0, 0), pal['title'], font=title_font)
    sb = d.textbbox((0, 0), pal['subtitle'], font=sub_font)
    title_h = tb[3] - tb[1]
    sub_h = sb[3] - sb[1]
    gap = int(mn * 0.025)
    block_h = logo_px + gap + title_h + gap * 0.6 + sub_h
    top = (h - block_h) / 2

    fitted = fit_art(art, logo_px, radius_fraction=0.44)
    img.alpha_composite(fitted, (int((w - logo_px) / 2), int(top)))

    y_title = top + logo_px + gap
    centered_text(d, w / 2, y_title, pal['title'], title_font, INK + (255,))
    y_sub = y_title + title_h + gap * 0.6
    centered_text(d, w / 2, y_sub, pal['subtitle'], sub_font, (107, 125, 111, 255))
    return img.convert('RGB')


def write_res(res_dir, pal, art):
    # Legacy + adaptive launcher icons
    for dens, factor in DENSITIES:
        d = os.path.join(res_dir, 'mipmap-' + dens)
        os.makedirs(d, exist_ok=True)
        n = ICON_SIZES[dens]
        legacy_icon(art, n, pal, False).save(os.path.join(d, 'ic_launcher.png'))
        legacy_icon(art, n, pal, True).save(os.path.join(d, 'ic_launcher_round.png'))
        fn = FOREGROUND_SIZES[dens]
        adaptive_foreground(art, fn).save(os.path.join(d, 'ic_launcher_foreground.png'))

    # Splash screens (legacy + Android 12 splash logo)
    for folder, (w, h) in SPLASH_SIZES.items():
        d = os.path.join(res_dir, folder)
        os.makedirs(d, exist_ok=True)
        make_splash(art, pal, (w, h)).save(os.path.join(d, 'splash.png'))

    for dens, factor in DENSITIES:
        d = os.path.join(res_dir, 'drawable-' + dens)
        os.makedirs(d, exist_ok=True)
        n = int(round(288 * factor))
        adaptive_foreground(art, n).save(os.path.join(d, 'splash_logo.png'))

    # Adaptive icon XML + colors
    anydpi = os.path.join(res_dir, 'mipmap-anydpi-v26')
    os.makedirs(anydpi, exist_ok=True)
    for name in ('ic_launcher.xml', 'ic_launcher_round.xml'):
        with open(os.path.join(anydpi, name), 'w', encoding='utf-8', newline='\n') as f:
            f.write(
                '<?xml version="1.0" encoding="utf-8"?>\n'
                '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
                '    <background android:drawable="@color/ic_launcher_background"/>\n'
                '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
                '</adaptive-icon>\n'
            )
    values = os.path.join(res_dir, 'values')
    os.makedirs(values, exist_ok=True)
    with open(os.path.join(values, 'ic_launcher_background.xml'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<resources>\n'
            '    <color name="ic_launcher_background">' + pal['adaptive_bg'] + '</color>\n'
            '</resources>\n'
        )


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    args = sys.argv[1:]
    if '--root' in args:
        root = os.path.abspath(args[args.index('--root') + 1])
    if '--preview' in args:
        out = os.path.abspath(args[args.index('--preview') + 1])
        os.makedirs(out, exist_ok=True)
        for app, pal in PALETTES.items():
            art = make_art(pal)
            legacy_icon(art, 512, pal, False).convert('RGB').save(os.path.join(out, app + '-icon.png'))
            make_splash(art, pal, (720, 1280)).save(os.path.join(out, app + '-splash.png'))
        print('Preview written to ' + out)
        return

    for app, folder in (('parent', 'parent-app'), ('clara', 'clara-app')):
        pal = PALETTES[app]
        android_dir = os.path.join(root, folder, 'android')
        res_dir = os.path.join(android_dir, 'app', 'src', 'main', 'res')
        if not os.path.isdir(android_dir):
            print('skip ' + folder + ' (no android project yet)')
            continue
        art = make_art(pal)
        write_res(res_dir, pal, art)
        print('Generated icons + splash for ' + folder + ' -> ' + res_dir)


if __name__ == '__main__':
    main()
