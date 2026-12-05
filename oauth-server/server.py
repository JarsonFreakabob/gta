"""Temporary, server-side Google Drive authorization/download probe.

Client secret is a separate mode-0600 file. Tokens stay in process memory.
No generic Drive proxy, asset hosting, account listing, or third-party scripts.
"""
import asyncio
import hmac
import html
import secrets
import time
from pathlib import Path
from aiohttp import web
from google_auth_oauthlib.flow import Flow
import connection

ORIGIN = 'https://1660-super-pc.taila0c968.ts.net'
SCOPE = 'https://www.googleapis.com/auth/drive.readonly'
FOLDER = '18Ah_AGn-fdgPIGQYJg0xdVN2Hd_nKJ0B'
ASSET = '14iOPjhZNzk7uvG7rLCV-vWzuS8TRIY9F'
COOKIE = '__Host-gta-oauth-test'
HEADERS = {'Cache-Control':'no-store', 'Referrer-Policy':'strict-origin',
 'X-Content-Type-Options':'nosniff', 'Content-Security-Policy':
 "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://accounts.google.com; base-uri 'none'; frame-ancestors 'none'"}

def page(message='', connected=False):
    return web.Response(text='''<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Google Drive connection test</title>
<style>body{font:18px system-ui;max-width:760px;margin:50px auto;padding:24px;background:#101b16;color:#eef6ee}button{padding:12px;font:inherit}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:#b8ed87}</style>
<h1>Google Drive connection test</h1><p>Hosted on your 1660 multiplayer machine.</p>
<p>This test reads the specified game folder's metadata and up to 1 MiB from one game asset. It does not move or modify files.</p>
<p><strong>Permission:</strong> Google will ask to view and download all Drive files accessible to the selected account. This permission is broader than the game folder. Use an account you are comfortable granting that access to.</p>
<p>Google tokens stay in this server's memory for up to one hour. The client secret stays on the server. Tokens are not sent to GitHub Pages or stored in browser storage.</p>
<pre role="status">'''+html.escape(message)+'''</pre>'''+(
 '<form method="post" action="/oauth/disconnect"><button>Disconnect and revoke test access</button></form>' if connected else
 '<form method="post" action="/oauth/start"><button>Continue with Google and test download</button></form>')+'''
<p><a href="https://jarsonfreakabob.github.io/gta/">Return to game launcher</a></p></html>''',content_type='text/html',headers=HEADERS)

def cleanup(app):
    now=time.monotonic()
    for bucket in ['pending','sessions']:
        for key,value in list(app[bucket].items()):
            if value['expires']<now: del app[bucket][key]

def require_origin(request):
    if request.headers.get('Origin') != ORIGIN: raise web.HTTPForbidden(text='Invalid request origin.',headers=HEADERS)

async def home(request):
    cleanup(request.app)
    session=request.app['sessions'].get(request.cookies.get(COOKIE,''))
    return page(session['result'] if session else '', bool(session))

async def start(request):
    require_origin(request); cleanup(request.app)
    if len(request.app['pending'])+len(request.app['sessions']) >= 100:
        return web.Response(status=429,text='Too many pending sessions. Retry later.',headers=HEADERS)
    flow=Flow.from_client_secrets_file(str(Path(__file__).with_name('client.json')),scopes=[SCOPE],
         redirect_uri=ORIGIN+'/oauth/callback',autogenerate_code_verifier=True)
    url,state=flow.authorization_url(access_type='online',prompt='consent',include_granted_scopes='false')
    binding=secrets.token_urlsafe(32)
    request.app['pending'][state]={'flow':flow,'binding':binding,'expires':time.monotonic()+600}
    response=web.HTTPSeeOther(url,headers=HEADERS)
    response.set_cookie(COOKIE,binding,secure=True,httponly=True,samesite='Lax',max_age=600,path='/')
    return response

def probe(flow,code):
    flow.fetch_token(code=code,timeout=30)
    with flow.authorized_session() as client:
        base='https://www.googleapis.com/drive/v3/files/'
        def metadata(ident):
            with client.get(base+ident,params={'fields':'id,name,size,mimeType','supportsAllDrives':'true'},timeout=20,allow_redirects=False) as response:
                if response.status_code!=200: raise ValueError('Drive metadata returned HTTP '+str(response.status_code))
                return response.json()
        folder=metadata(FOLDER); asset=metadata(ASSET)
        count=min(int(asset['size']),1024*1024)
        if count<=0: raise ValueError('The test asset is empty.')
        started=time.monotonic()
        with client.get(base+ASSET,params={'alt':'media','supportsAllDrives':'true'},headers={'Range':f'bytes=0-{count-1}'},timeout=30,stream=True,allow_redirects=False) as response:
            if response.status_code!=206: raise ValueError('Drive download returned HTTP '+str(response.status_code))
            if response.headers.get('Content-Range')!=f'bytes 0-{count-1}/{asset["size"]}': raise ValueError('Drive returned an unexpected byte range.')
            size=0
            for chunk in response.iter_content(65536):
                size+=len(chunk)
                if size>count: raise ValueError('Drive returned excess bytes.')
            if size!=count: raise ValueError('Drive returned incomplete bytes.')
        duration=time.monotonic()-started
        return f'Authenticated Drive download succeeded.\nFolder: {folder["name"]}\nAsset: {asset["name"]}\nBytes checked: {size:,}\nElapsed: {duration:.2f}s\nThis small test does not establish full-game loading speed.'

async def callback(request):
    cleanup(request.app)
    state=request.query.get('state',''); entry=request.app['pending'].get(state)
    callback_cookie=connection.COOKIE if entry and entry.get('intent')=='connect' else COOKIE
    if not entry or not hmac.compare_digest(entry['binding'],request.cookies.get(callback_cookie,'')):
        return web.Response(status=400,text='Expired or invalid sign-in. Return to the connection test and start again.',headers=HEADERS)
    del request.app['pending'][state]
    if entry.get('intent')=='connect':return await connection.connect_callback(request,entry)
    if request.query.get('error') or not request.query.get('code'): return page('Google authorization was not completed. No download was attempted.')
    flow=entry['flow']
    try: result=await asyncio.to_thread(probe,flow,request.query['code'])
    except Exception as error:
        # Never expose OAuth error bodies, tokens, callback codes or request URLs.
        result=str(error) if type(error) is ValueError and str(error).startswith(('Drive ','The test ')) else 'Authorization or Drive test failed. No token or diagnostic secret has been exposed.'
    token=flow.oauth2session.token.get('access_token')
    if not token:return page(result)
    sid=secrets.token_urlsafe(32)
    request.app['sessions'][sid]={'flow':flow,'result':result,'expires':time.monotonic()+3600}
    response=web.HTTPSeeOther('/',headers=HEADERS)
    response.set_cookie(COOKIE,sid,secure=True,httponly=True,samesite='Lax',max_age=3600,path='/')
    return response

async def disconnect(request):
    require_origin(request);cleanup(request.app)
    sid=request.cookies.get(COOKIE,'');session=request.app['sessions'].get(sid)
    if session:
        import requests
        try:
            response=await asyncio.to_thread(requests.post,'https://oauth2.googleapis.com/revoke',
                  data={'token':session['flow'].credentials.token},timeout=20)
            if response.status_code!=200:return page('Google did not confirm revocation. Retry or remove this app in your Google Account permissions.',True)
        except Exception:return page('Could not reach Google to revoke access. Retry or remove this app in your Google Account permissions.',True)
        del request.app['sessions'][sid]
    result=page('Test access disconnected.');result.del_cookie(COOKIE,path='/');return result

def create_app():
    app=web.Application(client_max_size=16384);app['pending']={};app['sessions']={}
    connection.install(app,lambda *args,**kwargs:Flow.from_client_secrets_file(*args,**kwargs))
    app.router.add_get('/',home);app.router.add_post('/oauth/start',start)
    app.router.add_get('/oauth/callback',callback);app.router.add_post('/oauth/disconnect',disconnect)
    app.router.add_get('/health',lambda r:web.json_response({'ok':True,'mode':'authorization-probe'},headers=HEADERS))
    return app

if __name__=='__main__':web.run_app(create_app(),host='127.0.0.1',port=8014,access_log=None)
