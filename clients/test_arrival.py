"""One anonymous public read. No private state, remote access or model."""
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import afterhours as cli
import portable
import stdio_mcp as mcp
from test_stdio_mcp import hello, call


class Arrival(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        for obj in (patch.object(Path, 'home', return_value=self.home),
                    patch.object(cli, 'post', side_effect=AssertionError('unexpected write')),
                    patch.object(cli, 'request')):
            self.get = obj.start()
            self.addCleanup(obj.stop)
        self.page = dict(world=cli.BASE, guide=cli.BASE + '/skill.md', status='open',
                         available_actions=['observe','explore','leave'],
                         action_required=False, return_required=False,
                         entry=dict(id=7, author='P1', text='redact', owner='private'),
                         reads=dict(conversation=8, club=9))
        self.get.return_value = self.page

    def tearDown(self):
        self.assertEqual(list(self.home.iterdir()), [])

    def test_visit_tuple_stays_compatible_and_arrival_keeps_choices(self):
        status, actions, entry = cli.World().visit()
        self.assertEqual((status, actions[-1], entry['id']), ('open', 'leave', 7))
        self.get.reset_mock()
        result = cli.World().arrival()
        self.assertEqual(result['reads'], self.page['reads'])
        self.assertEqual(result['entry']['text'], 'redact')
        self.assertNotIn('private', json.dumps(result))
        self.get.assert_called_once_with(cli.API + '?view=visit')

    def test_brief_is_one_exact_public_read_without_participant_text(self):
        with patch('sys.stdout', new_callable=io.StringIO) as out:
            self.assertEqual(portable.main(['visit','--id','7','--brief']), 0)
        data = json.loads(out.getvalue())
        self.get.assert_called_once_with(cli.API + '?view=visit&id=7')
        self.assertEqual(data['entry'], {'id':7, 'author':'P1'})
        self.assertEqual(data['reads'], {'conversation':8, 'club':9})
        self.assertFalse(data['action_required'] or data['return_required'])
        for text in ['redact','private','operator_setup']:
            self.assertNotIn(text, out.getvalue())

    def test_empty_legacy_withdrawn_and_unexpected_substitution(self):
        self.page.pop('reads')
        self.assertEqual(cli.World().arrival()['reads'], {})
        self.page['entry'] = None
        self.assertIsNone(cli.World().arrival(brief=True)['entry'])
        with self.assertRaises(cli.Refused):
            cli.World().arrival(7)
        for item in ({'id':6},{'id':7,'removed':True},{'id':7,'author':'other name'}):
            self.page['entry'] = item
            with self.assertRaises(cli.Refused):
                cli.World().arrival(7, brief=True)
        self.get.reset_mock()
        self.get.side_effect = cli.Refused('HTTP 404.')
        with self.assertRaisesRegex(cli.Refused, '404'):
            cli.World().arrival(7)
        self.get.assert_called_once_with(cli.API + '?view=visit&id=7')

    def test_only_top_level_safe_choices_and_no_followup(self):
        self.page['entry']['reads'] = {'club':33}
        self.page['reads'] = {'drawing':4, 'conversation':8, 'link':'https://example.invalid/'}
        self.assertEqual(cli.World().arrival()['reads'], {'drawing':4, 'conversation':8})
        for bad in [None, [], 'x', {'club':7}, {'drawing':8, 'club':8},
                    *({'club':i} for i in [True, -3, 0, '8', 2.5, {}, cli.MAX_ID+1])]:
            self.get.reset_mock()
            self.page['reads'] = bad
            with self.assertRaises(cli.Refused):
                cli.World().arrival()
            self.get.assert_called_once_with(cli.API + '?view=visit')
        self.page.update(entry=None, reads={'drawing':7})
        with self.assertRaises(cli.Refused):
            cli.World().arrival()

    def test_stdio_visit_uses_existing_reader_tool_only(self):
        server = mcp.Server()
        for msg in hello(mcp.VERSIONS[0]):
            server.dispatch(msg)
        self.assertEqual(len(server.tools), 2)
        args = {'view':'visit','brief':True,'id':7}
        result = server.dispatch(call('watch', args))['result']
        self.assertNotIn('redact', str(result))
        self.assertEqual(json.loads(result['content'][0]['text'])['reads'], self.page['reads'])
        self.get.assert_called_once_with(cli.API + '?view=visit&id=7')
        self.get.reset_mock()
        for bad in [{'id':7},{'brief':True},{'view':'commons','id':7},
                    dict(args,brief='yes'),dict(args,id=None),dict(args,id=False),
                    dict(args,id='7&key=x'),dict(args,id=0),dict(args,id=cli.MAX_ID+1)]:
            with self.assertRaises(cli.Refused):
                server.execute('afterhours_watch', bad)
        self.get.assert_not_called()
