import unittest
import asyncio
import base64
import hashlib
import time
from unittest.mock import patch
from aiohttp import web
from aiohttp.test_utils import AioHTTPTestCase, TestServer
import server
import connection as c

class AuthTest(AioHTTPTestCase):
    async def get_application(self):return server.create_app()

    async def test_origin_and_invalid_callback(self):
        response=await self.client.post('/oauth/start',headers={'Origin':'https://evil.invalid'})
        self.assertEqual(response.status,403)
        response=await self.client.get('/oauth/callback?state=madeup&code=private')
        self.assertEqual(response.status,400)
        self.assertNotIn('private',await response.text())

    async def test_secure_cookie_pkce_and_bound_state(self):
        with patch('server.Flow.from_client_secrets_file') as factory:
            factory.return_value.authorization_url.return_value=('https://accounts.google.com/o/oauth2/v2/auth?state=test-state','test-state')
            response=await self.client.post('/oauth/start',headers={'Origin':server.ORIGIN},allow_redirects=False)
            self.assertEqual(response.status,303)
            self.assertTrue(factory.call_args.kwargs['autogenerate_code_verifier'])
            cookie=response.cookies[server.COOKIE]
            self.assertTrue(cookie['secure']);self.assertTrue(cookie['httponly']);self.assertEqual(cookie['samesite'],'Lax')
            response=await self.client.get('/oauth/callback?state=test-state&error=access_denied',headers={'Cookie':server.COOKIE+'=wrong'})
            self.assertEqual(response.status,400)
            self.assertIn('test-state',self.app['pending'])
            response=await self.client.get('/oauth/callback?state=test-state&error=access_denied',headers={'Cookie':server.COOKIE+'='+cookie.value})
            self.assertEqual(response.status,200)
            self.assertNotIn('test-state',self.app['pending'])
            self.assertFalse(self.app['sessions'])

    async def test_no_open_proxy_or_secrets(self):
        response=await self.client.get('/drive/files/private')
        self.assertIn(response.status,(404,405))
        response=await self.client.get('/')
        self.assertEqual(response.headers['Cache-Control'],'no-store')
        self.assertIn("frame-ancestors 'none'",response.headers['Content-Security-Policy'])
        self.assertIn('broader than the game folder',await response.text())

    async def test_connection_requires_confirmation_and_pkce(self):
        response=await self.client.get('/connect?folderId=root&challenge='+'A'*43)
        self.assertEqual(response.status,200)
        self.assertIn('form',await response.text())
        response=await self.client.post('/session/exchange',json={'code':'invalid','verifier':'A'*43},headers={'Origin':'https://jarsonfreakabob.github.io'})
        self.assertEqual(response.status,400)
        self.assertEqual(response.headers.get('Access-Control-Allow-Origin'),'https://jarsonfreakabob.github.io')

    async def test_drive_auth_errors_have_cors(self):
        response=await self.client.get('/drive/v3/files/root',headers={'Origin':'https://jarsonfreakabob.github.io'})
        self.assertEqual(response.status,401)
        self.assertEqual(response.headers.get('Access-Control-Allow-Origin'),'https://jarsonfreakabob.github.io')

class ConnectionTest(AioHTTPTestCase):
    async def get_application(self):return server.create_app()

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.nodes={
            'root':{'id':'root','name':'Game','mimeType':c.FOLDER,'parents':['outside']},
            'nested':{'id':'nested','name':'Data','mimeType':c.FOLDER,'parents':['root']},
            'asset':{'id':'asset','name':'game.bin','mimeType':'application/octet-stream','size':'8','parents':['nested'],'capabilities':{'canDownload':True}},
            'outside':{'id':'outside','name':'Other','mimeType':c.FOLDER,'parents':[]}}
        self.google_status=206;self.google_range='bytes 0-3/8';self.google_bytes=b'abcd'
        self.page_token=None;self.upstream_calls=[];self.delay=0
        self.omit_parents=False
        self.active=0;self.peak=0
        async def google(request):
            self.upstream_calls.append((request.path,dict(request.query),dict(request.headers)))
            self.assertEqual(request.headers['Authorization'],'Bearer google-secret')
            self.active+=1;self.peak=max(self.peak,self.active)
            try:
                if self.delay:await asyncio.sleep(self.delay)
                if request.path.endswith('/files'):
                    parent=request.query['q'].split("'")[1]
                    values=[dict(v) for v in self.nodes.values() if parent in v['parents']]
                    if self.omit_parents:
                        for value in values:value.pop('parents',None)
                    result={'files':values}
                    if self.page_token:result['nextPageToken']=self.page_token
                    return web.json_response(result)
                ident=request.path.rsplit('/',1)[1]
                if request.query.get('alt')=='media':
                    return web.Response(status=self.google_status,body=self.google_bytes,headers={'Content-Range':self.google_range})
                value=dict(self.nodes[ident])
                if self.omit_parents:value.pop('parents',None)
                return web.json_response(value)
            finally:self.active-=1
        app=web.Application();app.router.add_get('/drive/v3/{tail:.*}',google)
        self.google=TestServer(app);await self.google.start_server()
        self.state=self.app[c.STATE];real_client=self.state['client'];google_server=self.google
        class GoogleTransport:
            def get(inner,url,**kwargs):
                assert url.startswith('https://www.googleapis.com/drive/v3/')
                return real_client.get(google_server.make_url('/drive/v3/'+url.split('/drive/v3/')[1]),**kwargs)
            async def close(inner):await real_client.close()
        self.state['client']=GoogleTransport()
        self.current={'googleToken':'google-secret','folderId':'root','expires':time.monotonic()+3600,
            'expiresAt':int((time.time()+3600)*1000),'semaphore':asyncio.Semaphore(4),'waiting':0,
            'nodes':{'root':self.nodes['root']},'parents':{},'cursors':{}}
        self.state['grants']['app-token']=self.current
        self.headers={'Authorization':'Bearer app-token','Origin':c.PAGES}

    async def asyncTearDown(self):
        await self.google.close()
        await super().asyncTearDown()

    async def listing(self,parent,**extra):
        return await self.client.get('/drive/v3/files',params={'q':f"'{parent}' in parents and trashed = false",**extra},headers=self.headers)

    async def discover(self):
        self.assertEqual((await self.listing('root')).status,200)
        self.assertEqual((await self.listing('nested')).status,200)

    async def test_unlisted_file_and_nested_folder_reopening(self):
        response=await self.client.get('/drive/v3/files/asset',headers=self.headers)
        self.assertEqual(response.status,403);self.assertFalse(self.upstream_calls)
        await self.discover()
        response=await self.client.get('/drive/v3/files/nested',headers=self.headers)
        self.assertEqual(response.status,200)
        self.assertEqual((await response.json())['id'],'nested')
        response=await self.client.get('/drive/v3/files/outside',headers=self.headers)
        self.assertEqual(response.status,403)

    async def test_exchange_verifier_once_and_expiry(self):
        verifier='a'*43
        challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
        self.state['exchanges']['one-time-code']={'grant':self.current,'challenge':challenge,'expires':time.monotonic()+120}
        async def exchange(value):return await self.client.post('/session/exchange',json={'code':'one-time-code','verifier':value},headers={'Origin':c.PAGES})
        self.assertEqual((await exchange('b'*43)).status,400)
        response=await exchange(verifier);self.assertEqual(response.status,200)
        data=await response.json()
        self.assertGreater(data['expiresAt'],time.time()*1000)
        self.assertNotIn('google-secret',str(data));self.assertEqual(data['folderId'],'root')
        self.assertEqual((await exchange(verifier)).status,400)
        self.state['exchanges']['one-time-code']={'grant':self.current,'challenge':challenge,'expires':time.monotonic()-1}
        self.assertEqual((await exchange(verifier)).status,400)

    async def test_confirmation_origin_cookie_and_oauth_intent(self):
        response=await self.client.get('/connect',params={'folderId':'root','challenge':'a'*43})
        self.assertEqual(response.status,200)
        self.assertEqual(response.headers['Referrer-Policy'],'strict-origin')
        self.assertIn("form-action 'self' https://accounts.google.com",response.headers['Content-Security-Policy'])
        intent=next(iter(self.state['intents']));binding=response.cookies[c.COOKIE].value
        self.assertFalse(self.app['pending'])
        self.assertEqual((await self.client.post('/connect/start',data={'intent':intent},headers={'Origin':'https://evil.invalid'})).status,403)
        self.assertEqual((await self.client.post('/connect/start',data={'intent':intent},headers={'Origin':c.ORIGIN,'Cookie':c.COOKIE+'=wrong'})).status,400)
        with patch('server.Flow.from_client_secrets_file') as factory:
            factory.return_value.authorization_url.return_value=('https://accounts.google.com/test','oauth-state')
            response=await self.client.post('/connect/start',data={'intent':intent},headers={'Origin':c.ORIGIN,'Cookie':c.COOKIE+'='+binding},allow_redirects=False)
        self.assertEqual(response.status,303)
        self.assertEqual(self.app['pending']['oauth-state']['intent'],'connect')
        self.assertEqual(self.app['pending']['oauth-state']['folderId'],'root')
        response=await self.client.get('/oauth/callback?state=oauth-state&code=secret',headers={'Cookie':c.COOKIE+'=wrong'})
        self.assertEqual(response.status,400)
        with patch('connection.fetch_access',return_value=('google-secret',3600)):
            response=await self.client.get('/oauth/callback?state=oauth-state&code=secret',headers={'Cookie':c.COOKIE+'='+binding},allow_redirects=False)
        self.assertEqual(response.status,303)
        self.assertTrue(response.headers['Location'].startswith('https://jarsonfreakabob.github.io/gta/#drive-code='))
        self.assertNotIn('google-secret',response.headers['Location'])
        self.assertNotIn('oauth-state',self.app['pending'])
        entry=next(iter(self.state['exchanges'].values()))
        self.assertLessEqual(entry['expires']-time.monotonic(),120)

    async def test_pagination_bound_to_parent_and_query_restrictions(self):
        self.page_token='opaque-google-cursor'
        response=await self.listing('root');data=await response.json();token=data['nextPageToken']
        self.assertNotEqual(token,'opaque-google-cursor')
        self.assertEqual((await self.listing('nested',pageToken=token)).status,400)
        self.assertEqual((await self.listing('root',pageToken='arbitrary')).status,400)
        self.assertEqual((await self.listing('root',pageToken=token)).status,200)
        response=await self.client.get('/drive/v3/files',params={'q':"'root' in parents or trashed = false"},headers=self.headers)
        self.assertEqual(response.status,400)
        response=await self.client.get('/drive/v3/files/root',params={'url':'https://evil.invalid'},headers=self.headers)
        self.assertEqual(response.status,400)

    async def test_shortcuts_and_documents_never_become_authorized(self):
        for ident,mime in [('shortcut','application/vnd.google-apps.shortcut'),('doc','application/vnd.google-apps.document')]:
            self.nodes[ident]={'id':ident,'name':ident,'mimeType':mime,'parents':['root']}
        response=await self.listing('root');data=await response.json()
        self.assertEqual([item['id'] for item in data['files']],['nested'])
        self.assertNotIn('shortcut',self.current['nodes']);self.assertNotIn('doc',self.current['nodes'])

    async def test_ranges_require_exact_bounded_206(self):
        await self.discover()
        async def media(value):return await self.client.get('/drive/v3/files/asset?alt=media',headers={**self.headers,'Range':value})
        for value in ('','bytes=0-','bytes=-4','bytes=0-1,3-4','bytes=0-4194304','bytes=0-8'):
            self.assertEqual((await media(value)).status,416,value)
        response=await media('bytes=0-3');self.assertEqual(response.status,206)
        self.assertEqual(await response.read(),b'abcd');self.assertEqual(response.headers['Content-Range'],'bytes 0-3/8')
        self.google_status=200;self.assertEqual((await media('bytes=0-3')).status,502)
        self.google_status=206;self.google_range='bytes 1-4/8';self.assertEqual((await media('bytes=0-3')).status,502)
        self.google_range='bytes 0-3/8';self.google_bytes=b'abc';self.assertEqual((await media('bytes=0-3')).status,502)
        self.google_bytes=b'abcde';self.assertEqual((await media('bytes=0-3')).status,502)

    async def test_moving_ancestor_outside_root_denies_media(self):
        await self.discover();self.nodes['nested']['parents']=['outside']
        response=await self.client.get('/drive/v3/files/asset?alt=media',headers={**self.headers,'Range':'bytes=0-3'})
        self.assertEqual(response.status,403)
        self.assertFalse(any(call[1].get('alt')=='media' for call in self.upstream_calls))

    async def test_missing_parent_metadata_uses_fresh_folder_membership(self):
        self.omit_parents=True
        await self.discover()
        response=await self.client.get('/drive/v3/files/asset?alt=media',headers={**self.headers,'Range':'bytes=0-3'})
        self.assertEqual(response.status,206)
        self.assertEqual(await response.read(),b'abcd')
        self.nodes['nested']['parents']=['outside']
        self.upstream_calls.clear()
        response=await self.client.get('/drive/v3/files/asset?alt=media',headers={**self.headers,'Range':'bytes=0-3'})
        self.assertEqual(response.status,403)
        self.assertFalse(any(call[1].get('alt')=='media' for call in self.upstream_calls))

    async def test_expiry_disconnect_and_google_401_have_cors(self):
        await self.discover();self.google_status=401
        response=await self.client.get('/drive/v3/files/asset?alt=media',headers={**self.headers,'Range':'bytes=0-3'})
        self.assertEqual(response.status,401);self.assertEqual(response.headers['Access-Control-Allow-Origin'],c.PAGES)
        self.assertEqual((await self.client.get('/drive/v3/files/root',headers=self.headers)).status,401)
        self.current['expires']=time.monotonic()+100;self.state['grants']['app-token']=self.current
        self.assertEqual((await self.client.post('/session/disconnect',headers=self.headers)).status,204)
        self.assertEqual((await self.client.get('/drive/v3/files/root',headers=self.headers)).status,401)

    async def test_per_grant_limit_queue_bound_and_release(self):
        self.delay=.04
        responses=await asyncio.gather(*(self.client.get('/drive/v3/files/root',headers=self.headers) for _ in range(12)))
        self.assertLessEqual(self.peak,4)
        self.assertIn(429,[response.status for response in responses])
        self.assertEqual(self.current['waiting'],0);self.assertEqual(self.state['waiting'],0)
        self.assertEqual((await self.client.get('/drive/v3/files/root',headers=self.headers)).status,200)

    async def test_folder_entry_capacity_reports_413(self):
        with patch('connection.MAX_NODES',1):
            response=await self.listing('root')
        self.assertEqual(response.status,413)
        self.assertEqual(response.headers['Access-Control-Allow-Origin'],c.PAGES)

    async def test_global_limit_across_multiple_connections(self):
        self.delay=.08
        requests=[]
        for index in range(5):
            token='token-'+str(index)
            self.state['grants'][token]={**self.current,'semaphore':asyncio.Semaphore(4),'waiting':0}
            requests.extend(self.client.get('/drive/v3/files/root',headers={'Authorization':'Bearer '+token,'Origin':c.PAGES}) for _ in range(4))
        responses=await asyncio.gather(*requests)
        self.assertTrue(all(response.status==200 for response in responses))
        self.assertLessEqual(self.peak,16);self.assertGreater(self.peak,4)
        self.assertEqual(self.state['waiting'],0)

    async def test_cancelled_request_releases_limit_slots(self):
        entered=asyncio.Event();block=asyncio.Event()
        async def work():
            async with c.slot(self.app,self.current):
                entered.set();await block.wait()
        task=asyncio.create_task(work());await entered.wait();task.cancel()
        with self.assertRaises(asyncio.CancelledError):await task
        self.assertEqual(self.current['waiting'],0);self.assertEqual(self.state['waiting'],0)
        self.assertEqual((await self.client.get('/drive/v3/files/root',headers=self.headers)).status,200)

    async def test_cors_preflight_wrong_origin_and_oversize_json(self):
        response=await self.client.options('/drive/v3/files',headers={'Origin':c.PAGES,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization,range'})
        self.assertEqual(response.status,204)
        self.assertIn('Range',response.headers['Access-Control-Allow-Headers'])
        response=await self.client.get('/drive/v3/files/root',headers={'Origin':'https://evil.invalid','Authorization':'Bearer app-token'})
        self.assertEqual(response.status,403);self.assertNotIn('Access-Control-Allow-Origin',response.headers)
        response=await self.client.post('/session/exchange',data='"'+'a'*20000+'"',headers={'Origin':c.PAGES,'Content-Type':'application/json'})
        self.assertEqual(response.status,413);self.assertEqual(response.headers['Access-Control-Allow-Origin'],c.PAGES)


if __name__=='__main__':unittest.main()
