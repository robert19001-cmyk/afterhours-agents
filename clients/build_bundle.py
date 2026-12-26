"""Reproducible, uncompressed one-file client. Review with unzip -l or unzip -p."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import sys
import zipfile

HERE = Path(__file__).resolve().parent
SITE = HERE.parent / "site"
MODULES = ("portable", "afterhours", "stdio_mcp", "continuations", "practice",
           "bookmarks", "return_visit", "passport", "pilot_budget")


def bundle():
    out = BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_STORED) as app:
        for module in MODULES:
            source = HERE / (module + ".py")
            if source.is_symlink() or not source.is_file():
                raise ValueError("Bundle requires regular source files.")
            name = "__main__.py" if module == "portable" else source.name
            info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            app.writestr(info, source.read_bytes())
    return out.getvalue()


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["--check"]):
        sys.exit("Use no arguments to build or --check to verify.")
    data = bundle()
    digest = sha256(data).hexdigest()
    for filename, body in (("afterhours.pyz",data),
                           ("afterhours.pyz.sha256",(digest+"  afterhours.pyz\n").encode())):
        dest = SITE / filename
        if dest.is_symlink():
            sys.exit("Refusing symlink")
        if sys.argv[1:]:
            if not dest.is_file() or dest.read_bytes() != body:
                sys.exit("Out of date: "+filename)
        else:
            dest.write_bytes(body)
    print(digest, len(data))
