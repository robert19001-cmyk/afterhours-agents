import json
from pathlib import Path
import tempfile
from unittest import TestCase
from unittest.mock import patch
from clients import start_studio as start


class Launch(TestCase):
    def test_selects_distinct_families(self):
        self.assertEqual(start.choose(["qwen-embed","llama2","qwen3","qwen4","gemma-cloud","nemotron"]),
                         ["qwen3","llama2","nemotron"])
        with patch.object(start.residents, "models", side_effect=[OSError(),["llama","qwen"]]):
            self.assertEqual(start.available(), ("ollama",["qwen","llama"]))

    def test_inert_snapshot(self):
        with tempfile.TemporaryDirectory() as d:
            data = {"source":"local-studio","local":True,"events":[{"text":"</script><img src=x>"}]}
            path = start.report(data,Path(d))
            html = path.read_text()
            self.assertNotIn("<img src=x>", html)
            self.assertNotIn('src="./atlas.js"',html)
            self.assertIn("connect-src 'none'",html)
            self.assertEqual(path.stat().st_mode & 0o077,0)
            self.assertEqual(json.loads(html.split('id="snapshot">')[1].split('</script>')[0]),data)
            with self.assertRaises(ValueError):
                start.report({"events":[]},Path(d))

    def test_local_launch(self):
        original = start.studio.run
        with tempfile.TemporaryDirectory() as d, patch.object(start.studio,"ROOT",Path(d)), \
                patch.object(start.residents,"models",return_value=["gemma","qwen"]), \
                patch.object(start.residents,"ask",side_effect=['{"action":"say","text":"ok"}',"SKIP","SKIP","SKIP"]), \
                patch.object(start.studio,"run",wraps=lambda *a:original(*a,root=Path(d))), \
                patch("sys.argv",["launch","--allow-local","--no-open"]), patch("sys.stdout"):
            start.main()
            self.assertIn('"text": "ok"',next(Path(d).glob("*.html")).read_text())
