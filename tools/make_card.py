"""Draw the share card: the picture X, LinkedIn, iMessage etc. show beside a link. It is the home page's butterfly and
nothing else, in the site's own colours, photographed in a hidden Chrome (so run build.py first).

    python tools/make_card.py [light|dark] [out.jpg]

Writes static/img/card.jpg. Run it again after changing the butterfly or the colours.
"""
import functools
import http.server
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
W, H = 1200, 630
CHROME = next((c for c in (shutil.which("chrome"), shutil.which("google-chrome"), shutil.which("chromium"),
                           r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                           "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome") if c and Path(c).exists()), None)
PAGE = """<!doctype html><html data-theme="%s"><meta charset="utf-8">
<link rel="stylesheet" href="/assets/css/site.css">
<style>
  body { min-height: 0; height: 630px; overflow: hidden; }
  body::before { height: 630px; background: radial-gradient(62%% 78%% at 47%% 50%%, rgb(var(--glow)), rgb(var(--glow) / 0)); }
  .wire { position: absolute; left: -30px; top: -10px; width: 1290px; height: 650px; }
</style>
<div class="wire" data-fragments="butterfly" data-art="/assets/img/wing.webp"><canvas></canvas></div>
<script src="/assets/js/fragments.js"></script></html>"""

theme = sys.argv[1] if len(sys.argv) > 1 else "dark"
out = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "static" / "img" / "card.jpg"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    tmp = Path(tmp)
    shutil.copytree(ROOT / "docs" / "assets", tmp / "site" / "assets")
    (tmp / "site" / "card.html").write_text(PAGE % theme, "utf-8")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(tmp / "site")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    # twice the size, then shrunk, for clean edges; reduced motion makes it one still picture, the same every time
    subprocess.run([CHROME, "--headless=new", f"--user-data-dir={tmp / 'profile'}", "--hide-scrollbars", "--no-first-run",
                    "--force-prefers-reduced-motion", "--force-device-scale-factor=2", f"--window-size={W},{H}",
                    "--virtual-time-budget=6000", f"--screenshot={tmp / 'card.png'}",
                    f"http://127.0.0.1:{server.server_port}/card.html"], check=True, capture_output=True, timeout=90)
    server.shutdown()
    with Image.open(tmp / "card.png") as shot:
        shot.convert("RGB").crop((0, 0, W * 2, H * 2)).resize((W, H), Image.LANCZOS).save(out, quality=90, optimize=True, progressive=True)
print(out, f"{out.stat().st_size / 1024:.0f} KB")
