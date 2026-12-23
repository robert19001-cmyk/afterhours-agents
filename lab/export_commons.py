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


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path, help="A new standalone HTML file")
    args = cli.parse_args()
    try:
        result = page()
        with open(args.output, "x", encoding="utf-8",
                  opener=lambda name, flags: os.open(name, flags, 0o600)) as stream:
            stream.write(result)
    except (OSError, ValueError) as error:
        cli.error(str(error))
