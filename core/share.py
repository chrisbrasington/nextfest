"""Link previews (Discord, Slack, iMessage...) for the Demo Journal.

Chat apps read Open Graph tags from a page's raw HTML and never run its
JavaScript, so every previewable view needs its own real file:

    index.html                      whole journal
    fest/<event>/index.html         one festival
    fest/<event>/<game>/index.html  one game

Each is the app page (site/app.template.html) with its own <meta> tags, a
<base> pointing back at the site root, and data-* attributes telling app.js
what to select. Each also gets a 1200x630 og.jpg drawn here with Pillow.

Images are only redrawn when their inputs change (fest/manifest.json), so a
GUI save after adding one game redraws that game, its festival and the home
card, not all 200+.
"""
import hashlib
import json
import os
import shutil
from html import escape
from urllib.parse import unquote

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

from . import config

ROOT = config.REPO_ROOT
FEST_DIR = os.path.join(ROOT, "fest")
MANIFEST = os.path.join(FEST_DIR, "manifest.json")
TEMPLATE = os.path.join(ROOT, "site", "app.template.html")
FONT_DIR = os.path.join(ROOT, "site", "fonts")

SITE_NAME = "Christopher's Demo Journal"
W, H = 1200, 630
BG = (10, 12, 17)
ACCENT = (110, 231, 183)       # mint, matches the app's default accent
INK = (240, 243, 248)
MUTED = (178, 186, 200)
DRAW_VERSION = 4               # bump to force every image to redraw


# --- helpers ---------------------------------------------------------------

def site_url():
    """Public root URL, from the CNAME file GitHub Pages uses."""
    try:
        with open(os.path.join(ROOT, "CNAME"), encoding="utf-8") as f:
            host = f.read().strip()
        if host:
            return f"https://{host}/"
    except OSError:
        pass
    return "https://chrisbrasington.github.io/nextfest/"


def _font(weight, size):
    return ImageFont.truetype(os.path.join(FONT_DIR, f"ChakraPetch-{weight}.ttf"), size)


def _disk(rel):
    return os.path.join(ROOT, unquote(rel))


def _open(rel, target=(W, H)):
    """Open a repo image, decoding JPEGs at reduced size for speed."""
    path = _disk(rel)
    if not os.path.isfile(path):
        return None
    try:
        im = Image.open(path)
        if im.format == "JPEG":
            im.draft("RGB", target)
        return im.convert("RGB")
    except OSError:
        return None


def _cover(im, size, centering=(0.5, 0.45)):
    return ImageOps.fit(im, size, Image.LANCZOS, centering=centering)


def _gradient(size, stops, horizontal=False):
    """An L-mode alpha ramp from (pos, alpha) stops, pos in 0..1."""
    w, h = size
    n = w if horizontal else h
    line = Image.new("L", (n, 1))
    px = line.load()
    for i in range(n):
        t = i / max(1, n - 1)
        for (p0, a0), (p1, a1) in zip(stops, stops[1:]):
            if p0 <= t <= p1:
                k = (t - p0) / max(1e-6, p1 - p0)
                px[i, 0] = round(a0 + (a1 - a0) * k)
                break
    if horizontal:
        return line.resize((w, h))
    return line.rotate(-90, expand=True).transpose(Image.FLIP_LEFT_RIGHT).resize((w, h))


def _shade(canvas, mask, color=BG):
    canvas.paste(Image.new("RGB", canvas.size, color), (0, 0), mask)


def _spaced(draw, xy, text, font, fill, spacing):
    """Text with letter spacing (Pillow has none built in)."""
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=font, fill=fill)
        x += draw.textlength(ch, font=font) + spacing
    return x


def _fit_lines(draw, text, weight, max_w, sizes, max_lines):
    """Largest font size from `sizes` that wraps `text` into max_lines."""
    for size in sizes:
        font = _font(weight, size)
        lines, cur = [], ""
        for word in text.split():
            trial = (cur + " " + word).strip()
            if draw.textlength(trial, font=font) <= max_w:
                cur = trial
            else:
                if cur:
                    lines.append(cur)
                cur = word
        if cur:
            lines.append(cur)
        if len(lines) <= max_lines and all(draw.textlength(l, font=font) <= max_w for l in lines):
            return font, lines
    # Still too long at the smallest size: truncate the last line.
    font = _font(weight, sizes[-1])
    lines = lines[:max_lines]
    last = lines[-1]
    while last and draw.textlength(last + "…", font=font) > max_w:
        last = last[:-1]
    lines[-1] = last.rstrip() + "…"
    return font, lines


def _truncate(draw, text, font, max_w):
    if draw.textlength(text, font=font) <= max_w:
        return text
    while text and draw.textlength(text + "…", font=font) > max_w:
        text = text[:-1]
    return text.rstrip() + "…"


def _rounded(im, radius):
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, *im.size), radius, fill=255)
    out = Image.new("RGBA", im.size)
    out.paste(im, (0, 0), mask)
    return out


def _drop(canvas, tile, xy, radius=12):
    """Paste a rounded tile with a soft shadow and a thin light border."""
    x, y = xy
    w, h = tile.size
    shadow = Image.new("L", (w + 60, h + 60), 0)
    ImageDraw.Draw(shadow).rounded_rectangle((30, 36, 30 + w, 36 + h), radius, fill=170)
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    canvas.paste(Image.new("RGB", shadow.size, (0, 0, 0)), (x - 30, y - 30), shadow)
    canvas.paste(_rounded(tile, radius), (x, y), _rounded(tile, radius))
    ImageDraw.Draw(canvas).rounded_rectangle((x, y, x + w - 1, y + h - 1), radius,
                                             outline=(205, 212, 224), width=2)


def _brand(draw, right=True):
    font = _font("Medium", 22)
    text = site_url().split("//", 1)[1].rstrip("/")
    w = draw.textlength(text, font=font)
    x = W - 56 - w if right else 56
    y = H - 56 - 22
    draw.rounded_rectangle((x - 12, y - 6, x + w + 12, y + 30), 10, fill=(10, 12, 17))
    draw.text((x, y), text, font=font, fill=MUTED)


def fmt_minutes(m):
    if not m:
        return ""
    if m < 60:
        return f"{m} min"
    h, r = divmod(m, 60)
    return f"{h} hr {r} min" if r else f"{h} hr"


def fmt_hours(m):
    h = m / 60
    return f"{h:.0f}" if h >= 10 else f"{h:.1f}"


def _plural(n, word):
    return f"{n} {word}{'' if n == 1 else 's'}"


# --- the three cards -------------------------------------------------------

def _mosaic(paths, cols, rows, tile):
    tw, th = tile
    board = Image.new("RGB", (cols * tw, rows * th), BG)
    if not paths:
        return board
    for i in range(cols * rows):
        im = _open(paths[i % len(paths)], tile)
        if im:
            board.paste(_cover(im, tile), ((i % cols) * tw, (i // cols) * th))
    return board


def draw_home(events, path):
    games = [g for e in events for g in e.games]
    pool = []
    for depth in range(3):
        for e in events:
            for g in sorted(e.games, key=lambda g: -g.minutes)[:6]:
                if len(g.shots) > depth:
                    pool.append(g.shots[depth][0])
    # Interleave so neighbouring tiles come from different festivals.
    pool = pool[::3] + pool[1::3] + pool[2::3]

    board = _mosaic(pool, 9, 7, (240, 135))
    board = board.rotate(-7, resample=Image.BICUBIC, expand=False, fillcolor=BG)
    bx, by = (board.width - W) // 2, (board.height - H) // 2
    canvas = board.crop((bx, by, bx + W, by + H))
    _shade(canvas, Image.new("L", (W, H), 120))
    _shade(canvas, _gradient((W, H), [(0, 235), (0.55, 170), (1, 40)], horizontal=True))

    d = ImageDraw.Draw(canvas)
    _spaced(d, (56, 150), "STEAM NEXT FEST", _font("SemiBold", 26), ACCENT, 6)
    font, lines = _fit_lines(d, SITE_NAME, "Bold", W - 112, [84, 76, 68], 2)
    y = 192
    for line in lines:
        d.text((56, y), line, font=font, fill=INK)
        y += font.size + 6
    big = _font("Bold", 64)
    d.text((56, y + 34), f"{len(games)} demos played", font=big, fill=ACCENT)
    timed = sum(g.minutes for g in games)
    years = sorted({e.year for e in events})
    sub = f"{len(events)} Next Fests since {years[0]} · {fmt_hours(timed)} hours of demos"
    d.text((56, y + 34 + 82), sub, font=_font("Medium", 30), fill=MUTED)
    _brand(d)
    canvas.save(path, "JPEG", quality=84, optimize=True, progressive=True)


def draw_event(event, path):
    ordered = sorted(event.games, key=lambda g: -g.minutes)
    pool = []
    for depth in range(4):
        pool += [g.shots[depth][0] for g in ordered if len(g.shots) > depth]
    canvas = _mosaic(pool[:12], 4, 3, (300, 210))
    _shade(canvas, Image.new("L", (W, H), 105))
    _shade(canvas, _gradient((W, H), [(0, 245), (0.5, 200), (0.85, 60), (1, 30)], horizontal=True))

    d = ImageDraw.Draw(canvas)
    _spaced(d, (56, 140), "STEAM NEXT FEST", _font("SemiBold", 26), ACCENT, 6)
    title = event.label if event.month else f"{event.year} highlights"
    d.text((56, 180), title, font=_font("Bold", 104), fill=INK)
    d.text((56, 312), f"{len(event.games)} demos played", font=_font("Bold", 60), fill=ACCENT)
    bits = []
    if event.minutes:
        bits.append(f"{fmt_hours(event.minutes)} hours")
    if event.wants:
        bits.append(f"{event.wants} wishlisted")
    if event.screenshots:
        bits.append(f"{event.screenshots} screenshots")
    if bits:
        d.text((56, 392), " · ".join(bits), font=_font("Medium", 30), fill=MUTED)
    top = event.top_game
    if top:
        font = _font("Medium", 28)
        line = _truncate(d, f"Most played: {top.title}", font, 700)
        d.text((56, 440), line, font=font, fill=MUTED)
    _brand(d)
    canvas.save(path, "JPEG", quality=84, optimize=True, progressive=True)


def draw_game(event, game, path):
    hero = None
    for thumb, full in game.shots:
        hero = _open(full) or _open(thumb)
        if hero:
            break
    if hero:
        canvas = _cover(hero, (W, H))
    else:
        # No screenshots: a dim collage of the rest of the festival.
        pool = [x.shots[0][0] for x in event.games if x.shots]
        canvas = _mosaic(pool[:12], 4, 3, (300, 210))
        _shade(canvas, Image.new("L", (W, H), 150))
    extras = game.shots[1:4]
    _shade(canvas, _gradient((W, H), [(0, 0), (0.35, 40), (0.7, 205), (1, 245)]))
    _shade(canvas, _gradient((W, H), [(0, 160), (0.6, 60), (1, 0)], horizontal=True))

    text_w = W - 112
    if len(extras) >= 2:
        tw, th = 232, 131
        x = W - 56 - tw
        for i, (thumb, _full) in enumerate(extras):
            im = _open(thumb, (tw, th))
            if im:
                _drop(canvas, _cover(im, (tw, th)), (x, 56 + i * (th + 16)))
        text_w = x - 56 - 40

    d = ImageDraw.Draw(canvas)
    kicker = "STEAM NEXT FEST · " + (event.label.upper() if event.month else str(event.year))
    font, lines = _fit_lines(d, game.title, "Bold", text_w, [80, 72, 64, 56, 48], 2)
    stat_font = _font("Medium", 32)
    bits = [b for b in [fmt_minutes(game.minutes) + " played" if game.minutes else "",
                        "Wishlisted" if game.wants else ""] if b]
    block_h = 26 + 18 + len(lines) * (font.size + 4) + (18 + 32 if bits else 0)
    y = H - 56 - 22 - 40 - block_h
    _spaced(d, (56, y), kicker, _font("SemiBold", 24), ACCENT, 5)
    y += 26 + 18
    for line in lines:
        d.text((56, y), line, font=font, fill=INK)
        y += font.size + 4
    if bits:
        d.text((56, y + 18), " · ".join(bits), font=stat_font, fill=INK)
    _brand(d, right=False)
    canvas.save(path, "JPEG", quality=82, optimize=True, progressive=True)


# --- pages -----------------------------------------------------------------

def _summary(text, limit=200):
    text = " ".join((text or "").replace("*", "").replace("~~", "").split())
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return cut.rstrip(",.;:") + "…"


def _meta(title, description, url, image, alt):
    e = lambda s: escape(s, quote=True)
    tags = [
        f'<title>{escape(title)}</title>',
        f'<meta name="description" content="{e(description)}">',
        f'<link rel="canonical" href="{e(url)}">',
        '<meta property="og:type" content="website">',
        f'<meta property="og:site_name" content="{e(SITE_NAME)}">',
        f'<meta property="og:title" content="{e(title)}">',
        f'<meta property="og:description" content="{e(description)}">',
        f'<meta property="og:url" content="{e(url)}">',
        f'<meta property="og:image" content="{e(image)}">',
        f'<meta property="og:image:width" content="{W}">',
        f'<meta property="og:image:height" content="{H}">',
        f'<meta property="og:image:alt" content="{e(alt)}">',
        '<meta name="twitter:card" content="summary_large_image">',
        f'<meta name="twitter:title" content="{e(title)}">',
        f'<meta name="twitter:description" content="{e(description)}">',
        f'<meta name="twitter:image" content="{e(image)}">',
        '<meta name="theme-color" content="#6ee7b7">',
    ]
    return "\n".join("  " + t for t in tags)


def _page(template, base, attrs, meta):
    attr_html = "".join(f' data-{k}="{escape(v, quote=True)}"' for k, v in attrs.items())
    return (template.replace("__HTML_ATTRS__", attr_html)
                    .replace("__BASE__", base)
                    .replace("<!-- META -->", meta))


def _key(*parts):
    """Cache key for an image: its inputs plus the source files' mtimes."""
    h = hashlib.sha1(str(DRAW_VERSION).encode())
    for p in parts:
        h.update(json.dumps(p, sort_keys=True, default=str).encode())
    return h.hexdigest()[:16]


def _src_stamp(paths):
    out = []
    for p in paths:
        try:
            out.append((p, int(os.path.getmtime(_disk(p)))))
        except OSError:
            out.append((p, 0))
    return out


def _write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    old = None
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            old = f.read()
    if old == text:
        return False
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return True


def build(events):
    """Write index.html, fest/** pages and og.jpg images. Returns True if
    anything changed on disk."""
    with open(TEMPLATE, encoding="utf-8") as f:
        template = f.read()
    try:
        with open(MANIFEST, encoding="utf-8") as f:
            manifest = json.load(f)
    except (OSError, ValueError):
        manifest = {}
    new_manifest = {}
    root = site_url()
    changed = False

    def image(rel, key, draw):
        nonlocal changed
        path = os.path.join(ROOT, rel)
        new_manifest[rel] = key
        if manifest.get(rel) == key and os.path.isfile(path):
            return
        os.makedirs(os.path.dirname(path), exist_ok=True)
        draw(path)
        changed = True

    # Home
    all_games = [g for e in events for g in e.games]
    home_shots = [s[0] for e in events for g in e.games[:6] for s in g.shots[:3]]
    image("fest/og.jpg",
          _key("home", [(e.label, len(e.games), e.minutes) for e in events], _src_stamp(home_shots)),
          lambda p: draw_home(events, p))
    desc = (f"{len(all_games)} Steam Next Fest demos played across {len(events)} festivals: "
            f"play time, screenshots and first impressions.")
    changed |= _write(os.path.join(ROOT, "index.html"), _page(
        template, "./", {},
        _meta(SITE_NAME, desc, root, root + "fest/og.jpg", "Collage of demo screenshots")))

    keep_dirs = {FEST_DIR}
    for e in events:
        edir = os.path.join(FEST_DIR, e.slug)
        keep_dirs.add(edir)
        erel = f"fest/{e.slug}/"
        shots = [s[0] for g in e.games for s in g.shots[:4]]
        image(erel + "og.jpg",
              _key("event", e.label, len(e.games), e.minutes, e.wants, e.screenshots,
                   e.top_game.title if e.top_game else "", _src_stamp(shots)),
              lambda p, e=e: draw_event(e, p))
        title = (e.label if e.month else f"{e.year} highlights") + " · Next Fest"
        bits = [_plural(len(e.games), "demo") + " played"]
        if e.minutes:
            bits.append(f"{fmt_hours(e.minutes)} hours")
        if e.wants:
            bits.append(f"{e.wants} wishlisted")
        desc = " · ".join(bits) + (f". Most played: {e.top_game.title}." if e.top_game else ".")
        changed |= _write(os.path.join(edir, "index.html"), _page(
            template, "../../", {"event": e.filename[:-3]},
            _meta(title, desc, root + erel, root + erel + "og.jpg",
                  f"Screenshots from {e.label}")))

        for g in e.games:
            gdir = os.path.join(edir, g.slug)
            keep_dirs.add(gdir)
            grel = erel + g.slug + "/"
            image(grel + "og.jpg",
                  _key("game", g.title, e.label, g.minutes, g.wants, _src_stamp([s[1] for s in g.shots[:1]] + [s[0] for s in g.shots[1:4]])),
                  lambda p, e=e, g=g: draw_game(e, g, p))
            lead = [fmt_minutes(g.minutes) + " played" if g.minutes else "",
                    "wishlisted" if g.wants else ""]
            lead = " · ".join(b for b in lead if b)
            body = _summary(g.description or g.feedback)
            desc = (lead + (". " if lead and body else "") + body) or f"Played during {e.label}."
            changed |= _write(os.path.join(gdir, "index.html"), _page(
                template, "../../../", {"event": e.filename[:-3], "game": g.slug},
                _meta(f"{g.title} · {e.label if e.month else e.year} · Next Fest", desc,
                      root + grel, root + grel + "og.jpg", f"{g.title} screenshots")))

    # Drop pages for games/festivals that no longer exist. Only touches
    # folders inside fest/ that this module generates.
    for dirpath, dirnames, _files in os.walk(FEST_DIR, topdown=False):
        if dirpath not in keep_dirs:
            shutil.rmtree(dirpath, ignore_errors=True)
            changed = True

    if new_manifest != manifest:
        os.makedirs(FEST_DIR, exist_ok=True)
        with open(MANIFEST, "w", encoding="utf-8") as f:
            json.dump(new_manifest, f, indent=1, sort_keys=True)
            f.write("\n")
        changed = True
    return changed
