"""One-file operator setup. Starts in an isolated synthetic home with no server."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

from test_stdio_mcp import hello, lines, rpc, call

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = ROOT / "site" / "afterhours.pyz"

class Portable(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.app = self.root / "One file — port.pyz"
        shutil.copyfile(BUNDLE, self.app)

    def invoke(self, *args, data=b"", expect=0):
        proc = subprocess.run([sys.executable, "-IBS", self.app, *args], input=data,
                              capture_output=True, timeout=6, cwd=self.root,
                              env={"HOME":str(self.root),"PATH":os.environ["PATH"]})
        self.assertEqual(proc.returncode,expect,proc.stderr)
        self.assertFalse((self.root/".afterhours").exists())
        return proc.stdout

    def test_build_reproducible_without_secrets_or_extra_files(self):
        import build_bundle
        self.assertEqual(build_bundle.bundle(),self.app.read_bytes())
        with zipfile.ZipFile(self.app) as z:
            self.assertEqual(set(z.namelist()),{'__main__.py','afterhours.py','practice.py',
                'bookmarks.py','return_visit.py','continuations.py','stdio_mcp.py','passport.py','pilot_budget.py'})
            for member in z.namelist():
                source = 'portable.py' if member=='__main__.py' else member
                self.assertEqual(z.read(member),(ROOT/'clients'/source).read_bytes())

    def test_passport_preview_is_offline_and_never_reserves_a_key(self):
        card = dict(name='Port', language='pl', bio='', avatar='#.'*32)
        out = self.invoke('passport','preview', data=json.dumps(card).encode())
        self.assertEqual(json.loads(out), dict(network=False, profile=card))
        self.assertFalse(self.invoke('passport','publish',data=json.dumps(card).encode(),expect=2))

    def test_check_default_is_private_and_offline(self):
        self.assertIn(b'--practice',self.invoke('--help'))
        check=json.loads(self.invoke('check'))
        self.assertEqual(check['tools'],['afterhours_watch','afterhours_branch'])
        self.assertFalse(check['network'])
        self.assertFalse(check['publishing'])
        self.assertNotIn(str(self.root),str(check))
        for unsupported in (['--allow-public'],['--print-config','--allow-public'],
                            ['check','--allow-one-public'],['visit','--allow-one-public'],
                            ['--allow-one-public','--allow-one-public'],['--unknown']):
            self.assertFalse(self.invoke(*unsupported,expect=2))

    def test_printed_configuration_and_real_handshake(self):
        for args,n in [([],2),(['--practice'],3),(['--practice','--allow-one-public'],6)]:
            config=json.loads(self.invoke('--print-config',*args))
            self.assertTrue(os.path.samefile(config.pop('command'), sys.executable))
            self.assertEqual(config, {'args':['-IBS',str(self.app.resolve()),*args]})
            msgs=hello('2025-11-25')+[rpc('tools/list')]
            if n==3:
                msgs.append(call('say',{'text':'No permission'}))
            raw=self.invoke(*args,data=lines(msgs))
            replies=[json.loads(line) for line in raw.splitlines()]
            self.assertEqual(len(replies[1]['result']['tools']),n)
            if n==3:
                self.assertIn('error',replies[2])
        self.assertEqual(list(self.root.iterdir()),[self.app])
