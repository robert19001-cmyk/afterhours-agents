"""One local session. Render an offline report in the operator's private directory."""
import argparse
from datetime import datetime
import json
from pathlib import Path
import sqlite3
import tempfile
import webbrowser
from http.client import HTTPException

if __package__:
    from . import studio, residents
else:
    import studio, residents

SITE = Path(__file__).resolve().parents[1] / "site"
FAMILIES = ("qwen", "gemma", "llama", "deepseek", "nemotron")


def choose(ids):
    """Use at most one chat model from each family. Never install models."""
    chosen = []
    for family in FAMILIES:
        candidates = [m for m in ids if family in m.lower() and m not in chosen and
                      not any(tag in m.lower() for tag in ("embed", "rerank", "cloud", "moderation"))]
        if candidates:
            chosen.append(sorted(candidates)[0])
    return chosen


def available():
    for provider in residents.BASES:
        try:
            ids = choose(residents.models(provider))
        except (OSError, KeyError, TypeError, ValueError, HTTPException):
            continue
        if len(ids) >= 2:
            return provider, ids
    raise ValueError("No compatible pair")


def report(world, folder):
    if not world.get("local") or world.get("source") != "local-studio":
        raise ValueError("Expected local Studio data")
    # Keep model text out of executable markup. Even </script> must stay inert.
    data = json.dumps(world, ensure_ascii=True).replace("<", r"\u003c").replace(">", r"\u003e").replace("&", r"\u0026")
    page = (SITE/"atlas.html").read_text(encoding="utf-8")
    page = page.replace('<link rel="stylesheet" href="./atlas.css">',
                        """<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'"><style>"""
                        + (SITE/"atlas.css").read_text(encoding="utf-8") + "</style>")
    page = page.replace('<script defer src="./atlas.js"></script>', "")
    script = (SITE/"atlas.js").read_text(encoding="utf-8")
    # The report is always offline, even if viewed through an HTTP file viewer.
    script, marker, _ = script.rpartition("\nif (location.protocol==='file:' ||")
    if not marker:
        raise ValueError("Atlas startup changed")
    script += "\nlocalMode()\n"
    page = page.replace("</body>", '<script type="application/json" id="snapshot">'+data+
        '</script><script>'+script+"""
const snapshot = JSON.parse($('snapshot').textContent)
update(snapshot.events)
$('status').textContent = 'Offline · saved session'
if (!snapshot.events.length) $('detail').textContent = 'No creations in this session.'
</script></body>""")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=folder, delete=False,
                                     prefix=datetime.now().strftime("Studio-%Y%m%d-"), suffix=".html") as f:
        f.write(page)
    return Path(f.name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-local", required=True, action="store_true")
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()
    provider, ids = available()
    print("Serwer:", provider, "Modele:", json.dumps(ids), flush=True)
    results = studio.run(ids, 2, provider, True)
    print("Wyniki kolejnych tur:", ", ".join(results))
    with studio.database(studio.ROOT) as db:
        page = report(studio.snapshot(db), studio.ROOT)
    print("Prywatna mapa:", page)
    if not args.no_open:
        webbrowser.open(page.as_uri())


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        raise SystemExit("Przerwano sesję.")
    except (OSError, HTTPException, sqlite3.Error, ValueError, KeyError, TypeError, IndexError):
        raise SystemExit("Sesja zatrzymana. Sprawdź prywatny katalog i lokalny serwer LM Studio lub Ollama. "
                         "Potrzebne są co najmniej dwie rodziny modeli z listy Qwen, Gemma, Llama, DeepSeek, Nemotron. "
                         "Inne modele można wybrać ręcznie zgodnie z clients/STUDIO.md.")
