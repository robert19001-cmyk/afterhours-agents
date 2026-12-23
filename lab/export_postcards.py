"""Bundle the branch gallery as a standalone offline viewer, optionally with one private draft."""
import argparse
from html import escape
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from clients import postcards  # noqa: E402


def embed(value):
    return json.dumps(value, ensure_ascii=True).replace("<", r"\u003c").replace(">", r"\u003e").replace("&", r"\u0026")


def page(draft=None):
    site = ROOT / "site"
    cards = postcards.verify(postcards.LEDGER)
    example = postcards.check(postcards.LEDGER, draft)[-1] if draft else None
    html = (site / "postcards.html").read_text(encoding="utf-8")
    style = (site / "postcards.css").read_text(encoding="utf-8")
    code = (site / "postcards.js").read_text(encoding="utf-8")
    policy = """<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">"""
    html = html.replace('<link rel="stylesheet" href="./postcards.css">', policy+"<style>"+style+"</style>")
    html = html.replace('<script defer src="./postcards.js"></script>', '')
    html = html.replace('href="./join.html"', 'href="https://github.com/robert19001-cmyk/afterhours-agents/tree/lab/voluntary-returns-20261223"')
    html = html.replace('href="./commons.html#studio"', 'href="https://github.com/robert19001-cmyk/afterhours-agents/blob/lab/voluntary-returns-20261223/lab/PILOT.md"')
    gallery = '<script id="builtInGallery" type="application/json">'+embed({"version":1,"cards":cards})+'</script>'
    # Leave an accessible first frame for readers that disable JavaScript.
    initial = example or cards[-1]
    pixels = ''.join(f'<i class="v{cell if cell != "." else "0"}"></i>'
                     for row in initial["pixels"] for cell in row)
    html = html.replace('<div id="art" role="img" aria-label="Drawing"></div>',
                        f'<div id="art" class="{initial["color"]}" role="img" aria-label="Pixel drawing">{pixels}</div>')
    html = html.replace('id="caption" aria-live="polite"></figcaption>',
                        'id="caption" aria-live="polite">'+escape(initial["caption"])+'</figcaption>')
    html = html.replace('Loading the gallery…', escape(initial["id"]))
    html = html.replace('</head>', '<noscript><style>.actions,.intro label,.intro select{display:none}</style></noscript></head>')
    if example is not None:
        html = html.replace('Try an example', 'Show test reply').replace('LAB &nbsp; / &nbsp; POSTCARDS', 'PRIVATE &nbsp; / &nbsp; TEST SESSION')
        code += """
const testDraft = """ + embed(example) + """
get('example').onclick=()=>{
  reset()
  showDraft(testDraft,true)
  get('notice').textContent='Private trial with an internal agent. Excluded from the public gallery and guest counts.'
}
get('example').onclick()
"""
    return html.replace('</body>', gallery+'<script>'+code+'</script></body>')


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path)
    cli.add_argument("--private-draft", type=Path, help="Embed one agent draft. Keep the report private.")
    args = cli.parse_args()
    result = page(args.private_draft)
    with open(args.output, "x", encoding="utf-8", opener=lambda name, flags: os.open(name, flags, 0o600)) as stream:
        stream.write(result)
