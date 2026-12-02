"""Build the GitHub Pages data from the month files.

Two pages read it:

* index.html — the single-screen browser app (hand-written, static). It loads
  site/data.json, which this module writes.
* classic.html — the earlier card layout, generated in full from
  site/classic.template.html.

Each month's full write-up is read through view.html?md=<file>, which renders
the markdown in the browser. .nojekyll keeps Pages from converting the .md
files (the viewer fetches them raw).

Rebuild by hand with:  python -m core.config
"""
import json
import os
import random
import re
from urllib.parse import unquote
from dataclasses import dataclass, field
from html import escape

from . import config
from . import markdown as md

ROOT = config.REPO_ROOT
CLASSIC_TEMPLATE = os.path.join(ROOT, "site", "classic.template.html")
CLASSIC = os.path.join(ROOT, "classic.html")
DATA = os.path.join(ROOT, "site", "data.json")
NOJEKYLL = os.path.join(ROOT, ".nojekyll")

_ROW_RE = re.compile(
    r"^\|\s*\[(?P<title>[^\]]+)\]\(#(?P<anchor>[^)]*)\)\s*"
    r"\|(?P<time>[^|]*)\|(?P<buy>[^|]*)\|(?P<tags>[^|\n]*)",
    re.MULTILINE,
)
_YES_WORDS = ("yes", "yep", "likely", "likley", "probably")
_SHORT_MONTH = {1: "Jan", 2: "Feb", 3: "Mar", 4: "Apr", 5: "May", 6: "Jun",
                7: "Jul", 8: "Aug", 9: "Sep", 10: "Oct", 11: "Nov", 12: "Dec"}


# --- parsing ---------------------------------------------------------------

def minutes_from(text):
    """Best-effort minutes from the free-form play time column.

    Handles '45 minutes', '1.8 hours', '1 hour, 3 min', '35 minutes (offers
    more)' and a bare '45' (minutes). Returns 0 when nothing parses."""
    text = (text or "").lower()
    total = 0.0
    found = False
    for num, unit in re.findall(r"(\d+(?:\.\d+)?)\s*(hours?|hrs?|h\b|minutes?|mins?|m\b)?", text):
        if not num:
            continue
        found = True
        n = float(num)
        total += n * 60 if unit.startswith("h") else n
    return round(total) if found else 0


def github_slug(title):
    """Heading id the viewer assigns (same rule as view.html's slug())."""
    s = re.sub(r"[^\w\s-]", "", title.strip().lower())
    return re.sub(r"\s", "-", s)


def _exists(rel):
    # Gallery paths may be URL-encoded ('Screenshot%20from...'); check the
    # decoded name on disk but keep the encoded form for the browser.
    return os.path.isfile(os.path.join(ROOT, unquote(rel)))


def _shots(entry):
    """[(thumb, full)] for a gallery, using whichever files exist on disk."""
    out = []
    for full in entry.screenshot_paths:
        thumb = "img/thumbnails/" + full.rsplit("/", 1)[-1]
        has_thumb, has_full = _exists(thumb), _exists(full)
        if has_thumb or has_full:
            out.append((thumb if has_thumb else full, full if has_full else thumb))
    return out


def _notes(body):
    """Free-text notes for sections without the structured fields (2023.md):
    the body minus its heading, image lines and bare Steam URLs."""
    keep = []
    for line in body.split("\n")[1:]:
        s = line.strip()
        if s.startswith(("[![", "![")) or re.fullmatch(r"https?://\S+", s):
            continue
        keep.append(line)
    return "\n".join(keep).strip()


@dataclass
class Game:
    title: str
    anchor: str
    minutes: int = 0
    time: str = ""
    buy: str = ""
    wants: bool = False
    tags: str = ""
    description: str = ""
    feedback: str = ""
    verdict: str = ""            # the feedback emoji, e.g. '👍' or '👎'
    steam: str = ""
    shots: list = field(default_factory=list)   # [(thumb, full)]

    @property
    def thumbs(self):
        return [t for t, _f in self.shots]


@dataclass
class Event:
    filename: str
    year: int
    month: int
    label: str                  # 'June 2026' / '2023'
    games: list
    awards: str = None

    @property
    def minutes(self):
        return sum(g.minutes for g in self.games)

    @property
    def screenshots(self):
        return sum(len(g.shots) for g in self.games)

    @property
    def wants(self):
        return sum(1 for g in self.games if g.wants)

    @property
    def top_game(self):
        timed = [g for g in self.games if g.minutes]
        return max(timed, key=lambda g: g.minutes) if timed else None


def _from_entry(game, entry, body):
    """Copy the detail-section fields onto a Game."""
    game.shots = _shots(entry)
    game.description = entry.description
    game.feedback = entry.feedback
    emoji = entry.feedback_emoji
    game.verdict = "" if emoji == md.DEFAULT_FEEDBACK_EMOJI else emoji
    game.steam = entry.store_url
    if not game.tags and not entry.tags.lstrip().startswith(">"):
        game.tags = entry.tags
    if not (entry.description or entry.feedback):
        game.feedback = _notes(body)
        m = re.search(r"https://store\.steampowered\.com/app/\S+", body)
        if m and not game.steam:
            game.steam = m.group(0).rstrip(").,")


def load_event(path):
    name = os.path.basename(path)
    year, month, label = config._parse_month_file(name)
    with open(path, encoding="utf-8") as f:
        content = f.read()

    rows = list(_ROW_RE.finditer(content))
    sections = list(md._split_sections(content))
    # Files with a summary table start with a title block; 2023.md has no
    # table and every '# ' heading is a game.
    if rows:
        sections = sections[1:]
    by_slug = {}
    for title, body, _s, _e in sections:
        by_slug[github_slug(title)] = (md.parse_entry(body, title), body)

    games = []
    if rows:
        for r in rows:
            title = r.group("title").strip()
            if title.lower() == "game title":
                continue
            anchor = r.group("anchor").strip()
            buy = r.group("buy").strip()
            tags = r.group("tags").strip()
            if tags.startswith(">"):          # a stray description in the tags column
                tags = ""
            g = Game(title=title, anchor=anchor, minutes=minutes_from(r.group("time")),
                     time=r.group("time").strip(), buy=buy,
                     wants=buy.lower().startswith(_YES_WORDS), tags=tags)
            # Table titles sometimes differ from the heading ("X Demo" vs
            # "X"); the row's anchor points at the heading, so try it too.
            hit = by_slug.get(github_slug(title)) or by_slug.get(github_slug(anchor))
            if hit:
                _from_entry(g, *hit)
            games.append(g)
    else:
        for title, body, _s, _e in sections:
            clean = re.sub(r"\s*👎\s*", "", title).strip()
            g = Game(title=clean, anchor=github_slug(title),
                     verdict="👎" if "👎" in title else "")
            _from_entry(g, md.parse_entry(body, title), body)
            if "👎" in title:
                g.verdict = "👎"
            games.append(g)

    awards = name[:-3] + "_awards.md"
    if not _exists(awards):
        awards = None
    return Event(name, year, month, label, games, awards)


def load_events():
    events = [load_event(p) for p in config.discover_month_files()]
    events.sort(key=lambda e: (e.year, e.month), reverse=True)
    return events


# --- data.json (for index.html) --------------------------------------------

def render_data(events):
    out = []
    for e in events:
        out.append({
            "id": e.filename[:-3],
            "file": e.filename,
            "label": e.label,
            "short": f"{_SHORT_MONTH[e.month]} {e.year}" if e.month else str(e.year),
            "year": e.year,
            "awards": e.awards,
            "games": [{
                "title": g.title,
                "anchor": g.anchor,
                "minutes": g.minutes,
                "time": g.time,
                "buy": g.buy,
                "wants": g.wants,
                "tags": g.tags,
                "description": g.description,
                "feedback": g.feedback,
                "verdict": g.verdict,
                "steam": g.steam,
                "shots": [list(s) for s in g.shots],
            } for g in e.games],
        })
    return json.dumps({"events": out}, ensure_ascii=False, indent=1) + "\n"


# --- classic.html (card layout) --------------------------------------------

def fmt_hours(minutes):
    if not minutes:
        return "—"
    h = minutes / 60
    return f"{h:.0f}" if h >= 10 else f"{h:.1f}"


def fmt_minutes(minutes):
    if minutes < 60:
        return f"{minutes} min"
    h, m = divmod(minutes, 60)
    return f"{h} hr {m} min" if m else f"{h} hr"


def _view(event, anchor=None):
    href = f"view.html?md={event.filename}"
    return escape(href + (f"#{anchor}" if anchor else ""), quote=True)


def _collage_picks(event, n=5):
    """One screenshot per game, most-played first, then second shots."""
    ordered = sorted(event.games, key=lambda g: -g.minutes)
    picks, depth = [], 0
    while len(picks) < n and depth < 4:
        for g in ordered:
            if len(g.thumbs) > depth:
                picks.append((g, g.thumbs[depth]))
                if len(picks) == n:
                    break
        depth += 1
    return picks


def render_hero(events):
    games = sum(len(e.games) for e in events)
    minutes = sum(e.minutes for e in events)
    shots = sum(e.screenshots for e in events)
    wants = sum(e.wants for e in events)

    # Mosaic: each event's most-played games, shuffled with a fixed seed so
    # the page only changes when the data does.
    pool = [t for e in events for _g, t in _collage_picks(e, 6)]
    random.Random(7).shuffle(pool)
    tiles = "\n".join(
        f'      <img src="{escape(t)}" alt="" loading="lazy">' for t in pool[:32]
    )
    stats = [
        (len(events), "events"),
        (games, "demos played"),
        (fmt_hours(minutes), "hours logged"),
        (shots, "screenshots"),
        (wants, "on the wishlist"),
    ]
    stat_html = "\n".join(
        f'        <div class="stat"><span class="n">{escape(str(v))}</span>'
        f'<span class="l">{escape(l)}</span></div>'
        for v, l in stats
    )
    return f"""  <header class="hero">
    <div class="mosaic" aria-hidden="true">
{tiles}
    </div>
    <div class="hero-inner wrap">
      <p class="kicker">Steam Next Fest</p>
      <h1>Christopher's Demo Journal</h1>
      <p class="lede">Every demo played, every festival since 2023. Play time, screenshots and whether it made the wishlist.</p>
      <div class="stats">
{stat_html}
      </div>
    </div>
  </header>"""


def render_chart(events):
    timed = [e for e in reversed(events) if e.minutes]
    if not timed:
        return ""
    peak = max(e.minutes for e in timed)
    rows = []
    for e in timed:
        pct = max(2, round(100 * e.minutes / peak))
        rows.append(
            f'      <a class="bar-row" href="{_view(e)}">'
            f'<span class="bar-label">{escape(e.label)}</span>'
            f'<span class="bar-track"><span class="bar" style="width:{pct}%"></span></span>'
            f'<span class="bar-value">{fmt_hours(e.minutes)} h · {len(e.games)} demos</span></a>'
        )
    return ("  <section class=\"panel chart\">\n"
            "    <h2>Hours per festival</h2>\n"
            "    <div class=\"bars\">\n" + "\n".join(rows) + "\n    </div>\n  </section>")


def render_event(event):
    picks = _collage_picks(event, 5)
    tiles = "\n".join(
        f'        <a href="{_view(event, g.anchor)}" title="{escape(g.title, quote=True)}">'
        f'<img src="{escape(t)}" alt="{escape(g.title, quote=True)}" loading="lazy"></a>'
        for g, t in picks
    )
    collage_cls = "collage" + (f" n{len(picks)}" if len(picks) < 5 else "")

    chips = [f"{len(event.games)} demos"]
    if event.minutes:
        chips.append(f"{fmt_hours(event.minutes)} hours")
        chips.append(f"~{round(event.minutes / len(event.games))} min avg")
    if event.wants:
        chips.append(f"{event.wants} wishlisted")
    chip_html = "".join(f'<span class="chip">{escape(c)}</span>' for c in chips)

    top = event.top_game
    top_html = ""
    if top:
        top_html = (f'      <p class="top">Most played: <a href="{_view(event, top.anchor)}">'
                    f'{escape(top.title)}</a> <span>{fmt_minutes(top.minutes)}</span></p>\n')

    awards_html = ""
    if event.awards:
        awards_html = (f'<a class="btn ghost" href="view.html?md={escape(event.awards)}">'
                       f'🏆 Awards</a>')

    title = event.label if event.month else f"{event.year} highlights"
    return f"""    <article class="event">
      <div class="{collage_cls}">
{tiles}
      </div>
      <div class="event-body">
      <h3><a href="{_view(event)}">{escape(title)}</a></h3>
      <div class="chips">{chip_html}</div>
{top_html}      <div class="actions"><a class="btn" href="{_view(event)}">Read impressions</a>{awards_html}</div>
      </div>
    </article>"""


def render_classic_html(events):
    body = "\n".join([
        render_hero(events),
        '<main class="wrap">',
        render_chart(events),
        '  <h2 class="section-title">Festivals</h2>',
        '  <div class="events">',
        "\n".join(render_event(e) for e in events),
        "  </div>",
        "</main>",
    ])
    with open(CLASSIC_TEMPLATE, encoding="utf-8") as f:
        template = f.read()
    return template.replace("<!-- CONTENT -->", body)


# --- write -----------------------------------------------------------------

def _write_if_changed(path, text):
    old = None
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            old = f.read()
    if old == text:
        return False
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return True


def reconcile_site():
    """Rewrite site/data.json and classic.html (and ensure .nojekyll) to match
    the month files. Returns True if anything changed."""
    events = load_events()
    changed = False
    if not os.path.exists(NOJEKYLL):
        open(NOJEKYLL, "w").close()
        changed = True
    changed |= _write_if_changed(DATA, render_data(events))
    changed |= _write_if_changed(CLASSIC, render_classic_html(events))
    return changed
