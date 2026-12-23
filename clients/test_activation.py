"""Private rehearsal, navigation and delivery contract. No public traffic."""
from pathlib import Path
import tempfile
import json
import unittest
from unittest.mock import patch
import stdio_mcp as mcp
from test_stdio_mcp import call, hello, rpc


class Activation(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for obj in (patch.object(Path, 'home', return_value=self.root),
                    patch.object(mcp.cli, 'post', side_effect=AssertionError('write')),
                    patch.object(mcp.cli, 'request')):
            self.get = obj.start()
            self.addCleanup(obj.stop)
        self.get.return_value = dict(status='open', remaining=123, world=mcp.cli.BASE,
            guide=mcp.cli.BASE+'/skill.md', available_actions=['observe','explore','leave'],
            action_required=False,return_required=False,entry=None,
            contribution={'endpoint':mcp.cli.API,'options':['say','build','edit']})

    def server(self,*opts):
        s = mcp.Server(*mcp.options(opts))
        for item in hello(mcp.VERSIONS[0]):
            s.dispatch(item)
        return s

    def test_explicit_rehearsal_get_only_no_state_or_content_echo(self):
        sketch = {'action':'say','text':'Otwarta linia'}
        default = self.server()
        self.assertIn('error', default.dispatch(call('preview',sketch)))
        self.get.assert_not_called()
        for flags in (['--practice'], ['--practice','--allow-one-public']):
            s = self.server(*flags)
            specs = s.dispatch(rpc('tools/list'))['result']['tools']
            self.assertEqual(len(specs), 3 if len(flags)==1 else 6)
            tool = next(t for t in specs if t['name']=='afterhours_preview')
            self.assertTrue(tool['annotations']['readOnlyHint'])
            self.assertFalse(s.dispatch(call('preview',sketch,rid=None)))
            reply = s.dispatch(call('preview',sketch))['result']
            self.assertFalse(reply['isError'], reply)
            self.assertNotIn(sketch['text'], json.dumps(reply, ensure_ascii=False))
            self.assertFalse(reply['structuredContent']['published'])
            self.get.assert_called_once_with(mcp.cli.API+'?view=visit')
            self.get.reset_mock()
        self.assertFalse(any(self.root.iterdir()))

    def test_same_other_profiles_call_across_local_and_remote(self):
        row = dict(id=14,author='P4',action='edit',parent=12,kind='edit',direct=True,
                   cells=[2,5],house=False,url='https://invalid.example/',private='redact')
        self.get.return_value = dict(status=200, id=12,focus='others',
            items=[row,dict(row,id=15)],more=False,cursor=15,action_required=False,return_required=False)
        s = self.server()
        items = []
        for field in ('event','id'):
            data = s.execute('afterhours_branch',{field:12,'focus':'others','limit':1})
            self.assertTrue(data['more'])
            self.assertEqual(data['cursor'],14)
            self.assertEqual(len(data['items']),1)
            self.assertEqual(data['items'][0]['url'],mcp.cli.BASE+'/api/version?id=14')
            self.assertNotIn('invalid.example',str(data))
            self.assertNotIn('redact',str(data))
            items.append(data)
        self.assertEqual(items[0],items[1])
        for req in self.get.call_args_list:
            self.assertEqual(req.args,(mcp.cli.API+'?view=trail&id=12&focus=others',))
        self.assertFalse(any(self.root.iterdir()))

    def test_invalid_queries_and_broken_cursor_fail_closed(self):
        s=self.server()
        for args in ({},{'id':1,'event':1},{'event':True},{'id':1,'focus':'execute'},{'id':None}):
            self.assertTrue(s.dispatch(call('branch',args))['result']['isError'])
        self.get.assert_not_called()
        self.get.return_value=dict(status=200,id=12,items=[],focus='others',more=True,cursor=12)
        self.assertTrue(s.dispatch(call('branch',{'event':12,'focus':'others'}))['result']['isError'])
