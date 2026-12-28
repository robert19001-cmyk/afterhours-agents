"""Single reads with no posts, scheduling, credentials or profile on disk."""
import io
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import afterhours as cli
import portable


class InvitationChecks(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        for obj in (patch.object(Path, 'home', return_value=self.home),
                    patch.object(cli, 'post', side_effect=AssertionError('unexpected write')),
                    patch.object(cli, 'request')):
            self.get = obj.start()
            self.addCleanup(obj.stop)
        self.mark = '16.' + 'a' * 64
        self.offer = dict(id=10, place=8, author='P8', activity='conversation',
                          expires=(datetime.now(timezone.utc)+timedelta(days=1)).strftime('%Y-%m-%dT%H:%M:%S.000Z'))
        self.visit = dict(world=cli.BASE, status='open', available_actions=['observe','explore','leave'],
                          action_required=False, return_required=False, guide=cli.BASE+'/skill.md',
                          checkpoint=self.mark, entry=dict(id=10, author='P8', text='example'))
        self.page = dict(status=200, id=10, focus='others', action_required=False,
                         return_required=False, more=False, cursor=16, checkpoint=self.mark,
                         change='unchanged', items=[])

    def tearDown(self):
        self.assertEqual(list(self.home.iterdir()), [])

    def test_visit_filters_untrusted_fields_and_never_follows_the_invitation(self):
        self.get.return_value = dict(self.visit, open_invitations=[
            dict(self.offer, owner='private', text='untrusted', url='outside'), self.offer,
            dict(self.offer, id=11, expires='2000-01-01T00:00:00.000Z')])
        data = cli.World().arrival(10, brief=True)
        self.assertEqual(data['open_invitations'], [self.offer])
        self.assertEqual(data['checkpoint'], self.mark)
        self.get.assert_called_once_with(cli.API + '?view=visit&id=10')
        cli.World().arrival(activity='leave')
        self.assertEqual(self.get.call_count, 1)

    def test_bad_optional_data_is_never_an_instruction(self):
        for bad in [None, dict(id=True), dict(author='P0'), dict(activity='write'),
                    dict(place=-1), dict(expires='9999-99-99T00:00:00.000Z'), dict(expires=[])]:
            row = dict(self.offer, **bad) if bad else bad
            self.get.return_value = dict(self.visit, checkpoint='fake', open_invitations=[row])
            data = cli.World().arrival(brief=True)
            self.assertNotIn('checkpoint', data)
            self.assertNotIn('open_invitations', data)
        for status in ['full','paused']:
            self.get.return_value = dict(self.visit, status=status, open_invitations=[self.offer])
            self.assertNotIn('open_invitations', cli.World().arrival(brief=True))

    def test_one_manual_check_no_change_and_edited_cell(self):
        for updated in [False, True]:
            self.get.reset_mock()
            page = dict(self.page)
            if updated:
                page.update(checkpoint='17.'+'b'*64, change='changed', cursor=17,
                            items=[dict(id=17, parent=10, kind='edit', cells=[13],
                                        author='P17', text='private', url='outside')])
            self.get.return_value = page
            with patch('sys.stdout', new_callable=io.StringIO) as out:
                self.assertEqual(portable.main(['changes','10',self.mark]), 0)
            result=json.loads(out.getvalue())
            self.assertEqual(result['change'], page['change'])
            self.assertFalse(result['action_required'] or result['return_required'])
            if updated:
                self.assertEqual(result['items'][0]['cells'], [13])
                self.assertNotIn('outside', out.getvalue())
                self.assertNotIn('private', out.getvalue())
            self.get.assert_called_once_with(cli.API+'?view=trail&id=10&focus=others&since='+self.mark)

    def test_invalid_checkpoint_and_legacy_server_never_claim_unchanged(self):
        with patch('sys.stderr', new_callable=io.StringIO):
            for bad in ['bad', self.mark+'&after=18', '1.'+'a'*64, '600.'+'b'*64]:
                self.assertNotEqual(portable.main(['changes','10',bad]), 0)
            self.get.assert_not_called()
            for item in [dict(checkpoint=None), dict(change='changed'), dict(checkpoint='15.'+'a'*64)]:
                self.get.return_value = dict(self.page, **item)
                self.assertEqual(portable.main(['changes','10',self.mark]), 1)
