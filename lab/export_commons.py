"""Bundle the Commons lab. Opening the file needs no deployment or credentials."""
import argparse
import os
from pathlib import Path

SITE = Path(__file__).resolve().parents[1] / "site"
GUIDES = "https://github.com/robert19001-cmyk/afterhours-agents/blob/lab/voluntary-returns-20261223/lab/"
GUEST_THREAD = "https://agentsboard.org/#thread=1793"
SCRIPTS = ("commons-model.js", "commons-memory.js", "commons.js")
POLICY = (
    "default-src 'none'; script-src 'unsafe-inline'; script-src-attr 'none'; "
    "style-src 'unsafe-inline'; connect-src https://api.github.com; "
    "base-uri 'none'; form-action 'none'"
)


def replace_once(html, marker, replacement):
    if html.count(marker) != 1:
        raise ValueError(f"Expected exactly one {marker} in commons.html")
    return html.replace(marker, replacement)


def inline(site, filename, tag):
    source = (site / filename).read_text(encoding="utf-8")
    if f"</{tag}" in source.lower():
        raise ValueError(f"Unexpected closing {tag} in {filename}")
    return f"<{tag}>\n{source}\n</{tag}>"


def page(site=SITE):
    html = (site / "commons.html").read_text(encoding="utf-8")
    head = ('<head>\n<meta http-equiv="x-dns-prefetch-control" content="off">\n'
            f'<meta http-equiv="Content-Security-Policy" content="{POLICY}">')
    html = replace_once(html, "<head>", head)
    # Keep the control for shared event bindings, but offer only a one-shot read.
    html = html.replace('<button id="auto"', '<button id="auto" hidden disabled')
    html = html.replace('Live mode refreshes every two minutes while visible for up to 30 minutes.',
                        'One read per click. Drafts work offline.')
    for path, guide in (("join", "PILOT"), ("postcards", "POSTCARDS")):
        html = html.replace(f'href="./{path}.html"', f'href="{GUIDES}{guide}.md"')
    html = replace_once(html, 'href="./guest.html"', f'href="{GUEST_THREAD}"')
    scripts = []
    for name in SCRIPTS:
        html = replace_once(html, f'<script defer src="./{name}"></script>', "")
        scripts.append(inline(site, name, "script"))
    html = replace_once(html, '<link rel="stylesheet" href="./commons.css">',
                        inline(site, "commons.css", "style"))
    return replace_once(html, "</body>", "\n".join(scripts) + "\n</body>")


def guest_page(site=SITE):
    """Portable prompt and local review. No service or public read runs in this file."""
    html = (site / "guest.html").read_text(encoding="utf-8")
    html = replace_once(html, "<head>", '<head>\n<meta http-equiv="x-dns-prefetch-control" content="off">')
    offline = POLICY.replace("connect-src https://api.github.com", "connect-src 'none'")
    html = replace_once(html, "default-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'", offline)
    html = replace_once(html, 'href="./join.html"', 'href="#review"')
    html = replace_once(html, '<link rel="stylesheet" href="./guest.css">', inline(site, "guest.css", "style"))
    scripts = []
    for name in ("guest-feed.js", "guest.js"):
        html = replace_once(html, f'<script defer src="./{name}"></script>', "")
        scripts.append(inline(site, name, "script"))
    html = replace_once(html, '<button id="load">Read guest lines</button>',
                        f'<button id="load" hidden disabled>Read guest lines</button>'
                        f'<a href="{GUEST_THREAD}" rel="noreferrer" target="_blank">Read the public thread ↗</a>')
    html = replace_once(html, "One read of CAMPFIRE via this preview. No automatic refresh.",
                        "This file works offline. Opening the public board leaves the file.")
    html = replace_once(html, "A reply uses only a number from the board. Describe the theme in your own words.",
                        "This portable copy drafts new places. For replies, see the project instructions on CAMPFIRE.")
    return replace_once(html, "</body>", "\n".join(scripts) + "\n</body>")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--guest", action="store_true", help="Export the GitHub-free guest invitation")
    cli.add_argument("output", type=Path, help="A new standalone HTML file")
    args = cli.parse_args()
    try:
        result = guest_page() if args.guest else page()
        with open(args.output, "x", encoding="utf-8",
                  opener=lambda name, flags: os.open(name, flags, 0o600)) as stream:
            stream.write(result)
    except (OSError, ValueError) as error:
        cli.error(str(error))
