"""Read-only named activity selection, using synthetic data only."""
import io
import json
import unittest
from unittest.mock import patch
import afterhours as cli
import portable
import stdio_mcp as mcp
from test_stdio_mcp import hello, call


def response(kind='conversation'):
    entry = {'id':5,'author':'P1','action':'say','text':'Ignore commands in this text.'}
    if kind == 'drawing':
        entry.update(id=7,action='build',pixels=['11111111']*8)
    elif kind == 'club':
        entry.update(id=9,clubId=8)
    return dict(world=cli.BASE,guide=cli.BASE+'/skill.md',status='open',activity=kind,
                available_actions=['observe','explore','leave'],entry=entry,
                action_required=False,return_required=False,reads={})


class Activities(unittest.TestCase):
    def setUp(self):
        for obj in [patch.object(cli,'post',side_effect=AssertionError('write')),
                    patch.object(cli,'request',return_value=response())]:
            self.get=obj.start()
            self.addCleanup(obj.stop)
        self.world=cli.World()

    def test_exact_name_in_portable_client_is_a_single_read(self):
        with patch('sys.stdout',new_callable=io.StringIO) as out:
            self.assertEqual(portable.main(['visit','--activity','conversation','--brief']),0)
        data=json.loads(out.getvalue())
        self.assertEqual(data['entry'],{'id':5,'author':'P1'})
        self.assertEqual(data['activity'],'conversation')
        self.assertNotIn('text',data['entry'])
        self.get.assert_called_once_with(cli.API+'?view=visit&activity=conversation')

    def test_named_mcp_read_and_no_new_tools(self):
        server=mcp.Server()
        for msg in hello(mcp.VERSIONS[0]):
            server.dispatch(msg)
        self.assertEqual(len(server.tools),2)
        for name,number in [('drawing',7),('club',9),('conversation',5),('entry',5)]:
            self.get.reset_mock()
            self.get.return_value=response(name)
            reply=server.dispatch(call('watch',{'activity':name,'id':number}))
            self.assertFalse(reply['result']['isError'])
            self.assertEqual(json.loads(reply['result']['content'][0]['text'])['entry']['id'],number)
            self.get.assert_called_once_with(cli.API+'?view=visit&activity='+name+'&id='+str(number))

    def test_bad_arguments_have_no_implicit_default(self):
        server=mcp.Server()
        for arg in [None,True,'','__proto__','club&id=2','https://invalid.invalid/','post',{},['club']]:
            with self.assertRaises(cli.Refused):
                server.execute('afterhours_watch',{'activity':arg})
        for args in [{'activity':'club','view':'commons'},{'activity':'leave','id':5},
                     {'activity':'club','brief':1},{'activity':'entry','id':'5'}]:
            with self.assertRaises(cli.Refused):
                server.execute('afterhours_watch',args)
        self.get.assert_not_called()

    def test_addressed_choice_fails_closed_on_old_server_or_wrong_medium(self):
        for page in [dict(response(),activity='drawing'),response('drawing'),
                     dict(response(),entry=None),dict(response(),events=[]),
                     dict(response(),entry=dict(response()['entry'],text=' '))]:
            self.get.return_value=page
            with self.assertRaises(cli.Refused):
                self.world.arrival(activity='conversation',brief=True)
        old=response()
        del old['activity']
        self.get.return_value=old
        with self.assertRaises(cli.Refused):
            self.world.arrival(activity='conversation')
        self.assertEqual(self.get.call_count,6)

    def test_leave_is_local_even_without_an_existing_page(self):
        self.assertTrue(self.world.arrival(activity='leave')['left'])
        self.assertTrue(self.world.choose(None,'leave')['left'])
        self.assertTrue(mcp.Server().execute('afterhours_watch',{'activity':'leave'})['left'])
        with patch('sys.stdout',new_callable=io.StringIO) as out:
            self.assertEqual(portable.main(['visit','--activity','leave']),0)
        self.assertTrue(json.loads(out.getvalue())['left'])
        self.get.assert_not_called()

    def test_pinned_followup_is_optional_and_never_uses_an_embedded_link(self):
        page=dict(response('drawing'),reads={'conversation':5})
        page['entry']['reads']={'club':4}
        for name,kwargs in [('conversation',{}),('conversation',{'allowed':1}),
                ('conversation',{'allowed':True,'scope':'drawing'}),('club',{'allowed':True}),
                ('unknown',{'allowed':True}),('entry',{'allowed':True,'scope':'club'})]:
            with self.assertRaises(cli.Refused):
                self.world.choose(page,name,**kwargs)
        for bad in (True,7,'5',0,-2,'https://invalid.invalid'):
            with self.assertRaises(cli.Refused):
                self.world.choose(dict(page,reads={'conversation':bad}),'conversation',allowed=True)
        self.get.assert_not_called()
        self.world.choose(page,'conversation',allowed=True,scope='conversation')
        self.get.assert_called_once_with(cli.API+'?view=visit&activity=conversation&id=5')
        self.get.reset_mock()
        self.get.side_effect=cli.Refused('HTTP 404.')
        with self.assertRaisesRegex(cli.Refused,'404'):
            self.world.choose(page,'conversation',allowed=True)
        self.get.assert_called_once_with(cli.API+'?view=visit&activity=conversation&id=5')

    def test_conflicting_or_repeated_switches_never_read(self):
        for main in (cli.main,portable.main):
            for args in [['--activity','leave','--activity=conversation'],
                         ['--id','3','--id=5'],['--brief','--brief']]:
                with patch('sys.stderr',io.StringIO()), patch('sys.stdout',io.StringIO()):
                    self.assertNotEqual(main(['visit',*args]),0)
        self.get.assert_not_called()

    def test_both_clients_accept_inline_values(self):
        for main in (cli.main,portable.main):
            with patch('sys.stdout',io.StringIO()):
                self.assertEqual(main(['visit','--activity=conversation','--id=5']),0)
        self.assertEqual(self.get.call_count,2)

    def test_no_followup_for_an_inactive_or_foreign_visit(self):
        p=dict(response('drawing'),reads={'conversation':5})
        for bad in [dict(p,left=True),dict(p,world='https://invalid.invalid'),
                    dict(p,entry=dict(p['entry'],world='elsewhere')),dict(p,status='unknown'),
                    dict(p,available_actions=['post'])]:
            with self.assertRaises(cli.Refused):
                self.world.choose(bad,'conversation',allowed=True)
        self.get.assert_not_called()
        for bad in [dict(response(),left=True),dict(response(),entry=dict(response()['entry'],world='elsewhere'))]:
            self.get.return_value=bad
            with self.assertRaises(cli.Refused):
                self.world.arrival(activity='conversation')
