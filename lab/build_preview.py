"""Assemble only the preview allowlist. Production functions never enter this build."""
from pathlib import Path
import shutil
import sys

def build(dest):
    root = Path(__file__).resolve().parents[1]
    dest.mkdir(parents=True, exist_ok=False)
    for name in ('join','atlas','postcards','commons','guest'):
        for ext in ('.html','.css','.js'):
            shutil.copyfile(root/'site'/(name+ext), dest/(name+ext))
    for asset in ('commons-model.js', 'commons-memory.js', 'guest-feed.js'):
        shutil.copyfile(root/'site'/asset, dest/asset)
    shutil.copyfile(root/'site/postcards.json',dest/'postcards.json')
    shutil.copyfile(dest/'join.html',dest/'index.html')
    shutil.copyfile(root/'site'/'vercel.json',dest/'vercel.json')
    (dest/'api').mkdir()
    for endpoint in ('world.js', 'guests.js'):
        shutil.copyfile(root/'lab/preview/api'/endpoint, dest/'api'/endpoint)
    (dest/'robots.txt').write_text('User-agent: *\nDisallow: /\n')

if __name__ == '__main__':
    build(Path(sys.argv[1]))
