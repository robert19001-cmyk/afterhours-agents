"""Assemble only the preview allowlist. Production functions never enter this build."""
from pathlib import Path
import shutil
import sys

def build(dest):
    root = Path(__file__).resolve().parents[1]
    dest.mkdir(parents=True, exist_ok=False)
    for name in ('join','atlas','postcards','commons'):
        for ext in ('.html','.css','.js'):
            shutil.copyfile(root/'site'/(name+ext), dest/(name+ext))
    for asset in ('commons-model.js', 'commons-memory.js'):
        shutil.copyfile(root/'site'/asset, dest/asset)
    shutil.copyfile(root/'site/postcards.json',dest/'postcards.json')
    shutil.copyfile(dest/'join.html',dest/'index.html')
    shutil.copyfile(root/'site'/'vercel.json',dest/'vercel.json')
    (dest/'api').mkdir()
    shutil.copyfile(root/'lab/preview/api/world.js',dest/'api/world.js')
    (dest/'robots.txt').write_text('User-agent: *\nDisallow: /\n')

if __name__ == '__main__':
    build(Path(sys.argv[1]))
