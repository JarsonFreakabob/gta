"""Folder-scoped, memory-only Drive connections for the fixed Pages client."""
import asyncio
import base64
import hashlib
import hmac
import html
import json
import logging
import re
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path

import aiohttp
from aiohttp import web

PAGES = 'https://jarsonfreakabob.github.io'
RETURN = PAGES + '/gta/'
ORIGIN = 'https://1660-super-pc.taila0c968.ts.net'
COOKIE = '__Host-gta-connect'
ID = re.compile(r'[A-Za-z0-9_-]{1,200}\Z')
CHALLENGE = re.compile(r'[A-Za-z0-9_-]{43}\Z')
VERIFIER = re.compile(r'[A-Za-z0-9._~-]{43,128}\Z')
QUERY = re.compile(r"'([A-Za-z0-9_-]{1,200})' in parents and trashed = false\Z")
RANGE = re.compile(r'bytes=(\d{1,16})-(\d{1,16})\Z')
FOLDER = 'application/vnd.google-apps.folder'
FIELDS = 'id,name,mimeType,size,resourceKey,capabilities(canDownload),parents,trashed'
MAX_RANGE = 4 * 1024 * 1024
MAX_NODES = 20000
HEADERS = {'Cache-Control':'no-store','Referrer-Policy':'strict-origin',
           'X-Content-Type-Options':'nosniff',
           'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://accounts.google.com; base-uri 'none'; frame-ancestors 'none'"}
STATE = web.AppKey('connections', dict)


def fail(status, message):
    # Only fixed application messages; never log request URLs, tokens or Google bodies.
    logging.getLogger('gta.drive').warning('Drive request rejected: status=%s reason=%s',status,message)
    if status==413:
        raise web.HTTPRequestEntityTooLarge(max_size=MAX_NODES,actual_size=MAX_NODES+1,text=message)
    raise {
        400:web.HTTPBadRequest,401:web.HTTPUnauthorized,403:web.HTTPForbidden,
        404:web.HTTPNotFound,416:web.HTTPRequestRangeNotSatisfiable,
        429:web.HTTPTooManyRequests,502:web.HTTPBadGateway,503:web.HTTPServiceUnavailable,
    }[status](text=message)


def prune(app):
    state=app[STATE]; now=time.monotonic()
    for name in ('intents','exchanges','grants'):
        for key, value in list(state[name].items()):
            if value['expires'] <= now:
                del state[name][key]


@web.middleware
async def boundary(request, handler):
    api=request.path.startswith(('/session/','/drive/'))
    try:
        if len(request.headers)>64 or sum(len(k)+len(v) for k,v in request.headers.items())>16384:
            fail(400,'Request headers too large.')
        if len(request.query_string)>8192:
            fail(400,'Request URL too large.')
        prune(request.app)
        if api and request.headers.get('Origin') not in (None,PAGES):
            fail(403,'Invalid request origin.')
        response=await handler(request)
    except web.HTTPException as error:
        response=error
    except (asyncio.TimeoutError,aiohttp.ClientError):
        response=web.Response(status=502,text='Drive request failed. Please retry.')
    except Exception:
        # Never log exception bodies: OAuth libraries may embed secrets and URLs.
        response=web.Response(status=502,text='Connection request failed. Please reconnect.')
    response.headers.update(HEADERS)
    if api and request.headers.get('Origin') == PAGES:
        response.headers.update({'Access-Control-Allow-Origin':PAGES,
            'Vary':'Origin','Access-Control-Expose-Headers':'Content-Range, Content-Length',
            'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers':'Authorization, Range, Content-Type, X-Goog-Drive-Resource-Keys'})
    if isinstance(response,web.HTTPException):raise response
    return response


async def preflight(request):
    if request.headers.get('Origin') != PAGES: fail(403,'Invalid request origin.')
    return web.Response(status=204)


def grant(request):
    value=request.headers.get('Authorization','')
    if not value.startswith('Bearer ') or len(value)>256: fail(401,'Connect Google Drive again.')
    current=request.app[STATE]['grants'].get(value[7:])
    if not current or current['expires']<=time.monotonic(): fail(401,'Connect Google Drive again.')
    return current


@asynccontextmanager
async def slot(app, current):
    state=app[STATE]
    if state['waiting']>=64 or current['waiting']>=8: fail(429,'Too many Drive requests.')
    state['waiting']+=1;current['waiting']+=1
    try:
        async with asyncio.timeout(45):
            async with current['semaphore']:
                async with state['semaphore']:
                    if current['expires']<=time.monotonic(): fail(401,'Connect Google Drive again.')
                    yield
    finally:
        state['waiting']-=1;current['waiting']-=1


async def upstream(app, current, path, params, headers=None, byte_count=None):
    """Only caller-built paths/queries reach the fixed Google origin."""
    out={'Authorization':'Bearer '+current['googleToken'],'Accept-Encoding':'identity'}
    if headers:out.update(headers)
    async with app[STATE]['client'].get('https://www.googleapis.com/drive/v3/'+path,
            params=params,headers=out,allow_redirects=False) as response:
        if response.status==401:
            current['expires']=0
            fail(401,'Google authorization expired. Connect again.')
        if response.status in (403,404): fail(response.status,'Drive access is unavailable.')
        expected=206 if byte_count is not None else 200
        if response.status!=expected: fail(502,'Drive returned an unexpected response.')
        if response.headers.get('Content-Encoding','identity')!='identity': fail(502,'Unexpected content encoding.')
        limit=byte_count if byte_count is not None else 2*1024*1024
        body=bytearray()
        async for chunk in response.content.iter_chunked(65536):
            if len(body)+len(chunk)>limit: fail(502,'Drive response exceeded its bound.')
            body.extend(chunk)
        if byte_count is not None:
            if len(body)!=byte_count:fail(502,'Drive returned an incomplete byte range.')
            return bytes(body),response.headers
        try:return json.loads(body)
        except (ValueError,UnicodeError):fail(502,'Drive returned invalid metadata.')


def resource_headers(current, ident):
    key=current['nodes'].get(ident,{}).get('resourceKey')
    return {'X-Goog-Drive-Resource-Keys':ident+'/'+key} if key else {}


def checked_node(value, expected=None):
    if not isinstance(value,dict) or not ID.fullmatch(str(value.get('id',''))) or (expected and value['id']!=expected):
        fail(502,'Drive returned invalid metadata.')
    if not isinstance(value.get('name'),str) or not isinstance(value.get('mimeType'),str):fail(502,'Drive returned invalid metadata.')
    if value.get('trashed'):fail(403,'The selected item is trashed.')
    mime=value['mimeType']
    if mime.startswith('application/vnd.google-apps.') and mime!=FOLDER:fail(403,'Drive shortcuts and Google documents are unsupported.')
    key=value.get('resourceKey')
    if key is not None and (not isinstance(key,str) or not ID.fullmatch(key)):fail(502,'Drive returned invalid metadata.')
    if mime!=FOLDER:
        if not re.fullmatch(r'\d{1,16}',str(value.get('size',''))):fail(403,'The selected item has no downloadable bytes.')
        if value.get('capabilities',{}).get('canDownload') is False:fail(403,'Drive download is not permitted.')
    return value


def public_node(node):
    return {k:v for k,v in node.items() if k in ('id','name','mimeType','size','resourceKey','capabilities')}


async def metadata(app,current,ident):
    if ident not in current['nodes']:fail(403,'Item is outside the connected folder.')
    node=checked_node(await upstream(app,current,'files/'+ident,
        {'fields':FIELDS,'supportsAllDrives':'true'},resource_headers(current,ident)),ident)
    # A discovered object cannot be used after it moves out of its authorized parent.
    parent=current['parents'].get(ident)
    if parent:
        if 'parents' in node:
            if parent not in node['parents']:fail(403,'Item moved outside its authorized parent.')
        else:
            # Drive can omit parents even for accessible shared items. Prove current
            # membership using a parent-scoped search; cached discovery alone is insufficient.
            await verify_membership(app,current,parent,node)
    if not node.get('resourceKey') and current['nodes'][ident].get('resourceKey'):
        node['resourceKey']=current['nodes'][ident]['resourceKey']
    current['nodes'][ident]=node
    return node


async def verify_membership(app,current,parent,node):
    name=node['name'].replace('\\','\\\\').replace("'","\\'")
    params={'q':f"'{parent}' in parents and trashed = false and name = '{name}'",
        'fields':'nextPageToken,incompleteSearch,files(id)','pageSize':'1000',
        'supportsAllDrives':'true','includeItemsFromAllDrives':'true'}
    seen=set()
    for _ in range(20):
        data=await upstream(app,current,'files',params,resource_headers(current,parent))
        if not isinstance(data,dict) or not isinstance(data.get('files'),list) or len(data['files'])>1000 or data.get('incompleteSearch'):
            fail(502,'Drive returned an incomplete membership check.')
        if any(isinstance(item,dict) and item.get('id')==node['id'] for item in data['files']):return
        token=data.get('nextPageToken')
        if not token:fail(403,'Item moved outside its authorized parent.')
        if not isinstance(token,str) or len(token)>4096 or token in seen:fail(502,'Invalid Drive membership page token.')
        seen.add(token);params['pageToken']=token
    fail(502,'Drive membership check exceeded its page limit.')


async def validate_path(app,current,ident):
    chain=[];seen=set();cursor=ident
    while cursor!=current['folderId']:
        if cursor in seen or len(chain)>=128:fail(403,'Folder path is too deep.')
        seen.add(cursor);chain.append(cursor);cursor=current['parents'].get(cursor)
        if not cursor:fail(403,'Item is outside the connected folder.')
    root=await metadata(app,current,cursor)
    if root['mimeType']!=FOLDER:fail(403,'The connected folder is unavailable.')
    node=root
    for item in reversed(chain):node=await metadata(app,current,item)
    return node


async def connect(request):
    query=request.query
    if any(len(query.getall(k))!=1 for k in query) or set(query)-{'folderId','resourceKey','challenge'}:fail(400,'Invalid connection request.')
    folder=query.get('folderId','');challenge=query.get('challenge','');key=query.get('resourceKey')
    if not ID.fullmatch(folder) or not CHALLENGE.fullmatch(challenge) or (key is not None and not ID.fullmatch(key)):fail(400,'Invalid connection request.')
    state=request.app[STATE]
    if len(state['intents'])+len(state['grants'])+len(request.app['pending'])>=100:fail(429,'Too many connections. Retry later.')
    intent=secrets.token_urlsafe(32);binding=secrets.token_urlsafe(32)
    state['intents'][intent]={'folderId':folder,'resourceKey':key,'challenge':challenge,
        'binding':binding,'expires':time.monotonic()+600}
    response=web.Response(content_type='text/html',text='''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Connect Google Drive</title><style>body{font:18px system-ui;max-width:700px;margin:50px auto;padding:24px}button{font:inherit;padding:12px}code{overflow-wrap:anywhere}</style><h1>Connect your game folder</h1><p>Selected folder: <code>'''+html.escape(folder)+'''</code></p><p>Google asks to view and download all Drive files accessible to your account. This permission is broader than the selected folder. The launcher connection permits only this folder and its discovered descendants.</p><p>Google tokens stay in this server's memory for at most one hour. The launcher receives a temporary folder connection token. Reconnect when it expires.</p><form method="post" action="/connect/start"><input type="hidden" name="intent" value="'''+intent+'''"><button>Continue with Google</button></form></html>''')
    response.set_cookie(COOKIE,binding,secure=True,httponly=True,samesite='Lax',max_age=600,path='/')
    return response


async def connect_start(request):
    if request.headers.get('Origin')!=ORIGIN:fail(403,'Invalid request origin.')
    if request.content_type!='application/x-www-form-urlencoded':fail(400,'Invalid confirmation form.')
    form=await request.post()
    if set(form)!={'intent'} or len(form.getall('intent'))!=1:fail(400,'Invalid confirmation form.')
    state=request.app[STATE];entry=state['intents'].get(form['intent'])
    if not entry or not hmac.compare_digest(entry['binding'],request.cookies.get(COOKIE,'')):fail(400,'Connection confirmation expired. Start again.')
    if len(request.app['pending'])>=100:fail(429,'Too many pending connections.')
    del state['intents'][form['intent']]
    # Import the server module's factory so the existing deployment and test hook stay compatible.
    factory=state['flow_factory']
    flow=factory(str(Path(__file__).with_name('client.json')),scopes=['https://www.googleapis.com/auth/drive.readonly'],redirect_uri=ORIGIN+'/oauth/callback',autogenerate_code_verifier=True)
    url,oauth_state=flow.authorization_url(access_type='online',prompt='consent',include_granted_scopes='false')
    request.app['pending'][oauth_state]={**entry,'flow':flow,'intent':'connect','expires':time.monotonic()+600}
    return web.HTTPSeeOther(url)


def fetch_access(flow,code):
    flow.fetch_token(code=code,timeout=30)
    token=flow.oauth2session.token
    access=token.get('access_token');expires=float(token.get('expires_at',0))
    # The returned flow is discarded, including any unexpected refresh token.
    if not isinstance(access,str) or not access or expires<=time.time():raise ValueError('Invalid token')
    return access,min(3600,max(0,expires-time.time()))


async def connect_callback(request,entry):
    if request.query.get('error') or not request.query.get('code'):
        return web.HTTPSeeOther(RETURN+'#drive-error=authorization_cancelled')
    state=request.app[STATE]
    if len(state['grants'])+len(state['exchanges'])>=100:fail(429,'Too many active connections.')
    if len(state['oauth_tasks'])>=16:fail(429,'Too many sign-in requests. Start again shortly.')
    async def complete():
        # Keep this semaphore held until the noncancellable token exchange thread ends.
        async with state['oauth_semaphore']:
            return await asyncio.to_thread(fetch_access,entry['flow'],request.query['code'])
    task=asyncio.create_task(complete());state['oauth_tasks'].add(task)
    task.add_done_callback(state['oauth_tasks'].discard)
    try:
        access,lifetime=await asyncio.shield(task)
        now=time.monotonic()
        current={'googleToken':access,'folderId':entry['folderId'],'expires':now+lifetime,
            'expiresAt':int((time.time()+lifetime)*1000),'semaphore':asyncio.Semaphore(4),'waiting':0,
            'nodes':{entry['folderId']:{'resourceKey':entry['resourceKey']}},'parents':{},'cursors':{}}
        async with slot(request.app,current):
            folder=await metadata(request.app,current,entry['folderId'])
        if folder['mimeType']!=FOLDER:fail(400,'Select a Google Drive folder.')
        if len(state['grants'])+len(state['exchanges'])>=100:fail(429,'Too many active connections.')
        if entry.get('resourceKey'):current['resourceKey']=entry['resourceKey']
        code=secrets.token_urlsafe(32)
        state['exchanges'][code]={'grant':current,'challenge':entry['challenge'],
            'expires':min(current['expires'],time.monotonic()+120)}
        response=web.HTTPSeeOther(RETURN+'#drive-code='+code)
    except asyncio.CancelledError:
        # Retrieve late failures without logging sensitive exception strings.
        task.add_done_callback(lambda done: done.exception() if not done.cancelled() else None)
        raise
    except Exception:
        response=web.HTTPSeeOther(RETURN+'#drive-error=authorization_failed')
    response.del_cookie(COOKIE,path='/')
    return response


async def exchange(request):
    if request.headers.get('Origin')!=PAGES:fail(403,'Invalid request origin.')
    if request.content_type!='application/json':fail(400,'Expected JSON.')
    try:body=await request.json()
    except (ValueError,UnicodeError):fail(400,'Invalid exchange request.')
    if not isinstance(body,dict) or set(body)!={'code','verifier'}:fail(400,'Invalid exchange request.')
    code=body['code'];verifier=body['verifier']
    if not isinstance(code,str) or not ID.fullmatch(code) or not isinstance(verifier,str) or not VERIFIER.fullmatch(verifier):fail(400,'Invalid exchange request.')
    state=request.app[STATE];entry=state['exchanges'].get(code)
    challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode('ascii')).digest()).rstrip(b'=').decode('ascii')
    if not entry or not hmac.compare_digest(entry['challenge'],challenge):fail(400,'Connection code expired or invalid.')
    del state['exchanges'][code]
    current=entry['grant'];token=secrets.token_urlsafe(32);state['grants'][token]=current
    result={'sessionToken':token,'expiresAt':current['expiresAt'],'folderId':current['folderId']}
    if current.get('resourceKey'):result['resourceKey']=current['resourceKey']
    return web.json_response(result)


async def disconnect(request):
    current=grant(request);current['expires']=0;current['googleToken']=''
    request.app[STATE]['grants'].pop(request.headers['Authorization'][7:],None)
    return web.Response(status=204)


def parameters(request, allowed):
    if set(request.query)-allowed or any(len(request.query.getall(k))!=1 for k in request.query):fail(400,'Unsupported Drive query.')


async def list_files(request):
    current=grant(request)
    parameters(request,{'q','fields','pageSize','supportsAllDrives','includeItemsFromAllDrives','pageToken'})
    match=QUERY.fullmatch(request.query.get('q',''))
    if not match:fail(400,'Only direct folder listings are supported.')
    parent=match[1]
    if parent not in current['nodes']:fail(403,'Folder is outside the connection.')
    params={'q':match[0],'fields':'nextPageToken,incompleteSearch,files('+FIELDS+')',
        'pageSize':'1000','supportsAllDrives':'true','includeItemsFromAllDrives':'true'}
    if 'pageToken' in request.query:
        cursor=current['cursors'].get(request.query['pageToken'])
        if not cursor or cursor[0]!=parent:fail(400,'Invalid folder page token.')
        params['pageToken']=cursor[1]
    async with slot(request.app,current):
        node=await validate_path(request.app,current,parent)
        if node['mimeType']!=FOLDER:fail(400,'Select a folder.')
        data=await upstream(request.app,current,'files',params,resource_headers(current,parent))
        if not isinstance(data,dict) or not isinstance(data.get('files'),list) or len(data['files'])>1000:fail(502,'Drive returned invalid listing.')
        if data.get('incompleteSearch'):fail(502,'Drive search was incomplete.')
        result=[]
        for value in data['files']:
            # Unsupported entries are omitted, never authorized as descendants.
            if isinstance(value,dict) and str(value.get('mimeType','')).startswith('application/vnd.google-apps.') and value.get('mimeType')!=FOLDER:continue
            child=checked_node(value)
            # The fixed parent query proves membership when Drive omits this field.
            if 'parents' in child and parent not in child['parents']:fail(502,'Drive returned an unrelated item.')
            if child['id']==current['folderId']:fail(502,'Drive returned a cyclic folder.')
            if len(current['nodes'])>=MAX_NODES and child['id'] not in current['nodes']:fail(413,'Connected folder contains too many entries.')
            current['nodes'][child['id']]=child;current['parents'][child['id']]=parent
            result.append(public_node(child))
        output={'files':result}
        next_token=data.get('nextPageToken')
        if next_token:
            if not isinstance(next_token,str) or len(next_token)>4096:fail(502,'Invalid Drive page token.')
            existing=next((k for k,v in current['cursors'].items() if v==(parent,next_token)),None)
            if not existing:
                if len(current['cursors'])>=512:fail(429,'Too many folder listing pages.')
                existing=secrets.token_urlsafe(24);current['cursors'][existing]=(parent,next_token)
            output['nextPageToken']=existing
        return web.json_response(output)


async def file(request):
    current=grant(request);ident=request.match_info['ident']
    if not ID.fullmatch(ident):fail(400,'Invalid file ID.')
    parameters(request,{'fields','supportsAllDrives','alt'})
    media=request.query.get('alt')=='media'
    if 'alt' in request.query and not media:fail(400,'Unsupported Drive representation.')
    if ident not in current['nodes']:fail(403,'Item is outside the connected folder.')
    requested=RANGE.fullmatch(request.headers.get('Range','')) if media else None
    if media and (not requested or int(requested[2])<int(requested[1]) or int(requested[2])-int(requested[1])+1>MAX_RANGE):fail(416,'Supply one explicit byte range of at most 4 MiB.')
    async with slot(request.app,current):
        node=await validate_path(request.app,current,ident)
        if not media:return web.json_response(public_node(node))
        if node['mimeType']==FOLDER:fail(403,'Folders cannot be downloaded as bytes.')
        start,end=map(int,requested.groups());size=int(node['size'])
        if end>=size:fail(416,'Byte range exceeds file size.')
        headers=resource_headers(current,ident);headers['Range']=f'bytes={start}-{end}'
        body,up_headers=await upstream(request.app,current,'files/'+ident,{'alt':'media','supportsAllDrives':'true'},headers,end-start+1)
        expected=f'bytes {start}-{end}/{size}'
        if up_headers.get('Content-Range')!=expected:fail(502,'Drive returned an unexpected byte range.')
        if up_headers.get('Content-Length') not in (None,str(end-start+1)):fail(502,'Drive returned an invalid byte count.')
        if current['expires']<=time.monotonic():fail(401,'Connect Google Drive again.')
        return web.Response(status=206,body=body,headers={'Content-Range':expected,'Accept-Ranges':'bytes'},content_type='application/octet-stream')


async def lifecycle(app):
    state=app[STATE]
    state['client']=aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=30),auto_decompress=False,
        connector=aiohttp.TCPConnector(limit=16),max_line_size=8190,max_field_size=8190)
    async def reap():
        while True:
            await asyncio.sleep(30);prune(app)
            for key,entry in list(app['pending'].items()):
                if entry['expires']<=time.monotonic():del app['pending'][key]
            for key,entry in list(app['sessions'].items()):
                if entry['expires']<=time.monotonic():del app['sessions'][key]
    maintenance=asyncio.create_task(reap())
    yield
    maintenance.cancel()
    await asyncio.gather(maintenance,return_exceptions=True)
    if state['oauth_tasks']:await asyncio.gather(*state['oauth_tasks'],return_exceptions=True)
    await state['client'].close()


def install(app, flow_factory):
    app[STATE]={'intents':{},'exchanges':{},'grants':{},'semaphore':asyncio.Semaphore(16),
        'oauth_semaphore':asyncio.Semaphore(4),'oauth_tasks':set(),'waiting':0,'flow_factory':flow_factory}
    app.middlewares.append(boundary);app.cleanup_ctx.append(lifecycle)
    app.router.add_get('/connect',connect)
    app.router.add_post('/connect/start',connect_start)
    app.router.add_post('/session/exchange',exchange)
    app.router.add_post('/session/disconnect',disconnect)
    app.router.add_get('/drive/v3/files',list_files,allow_head=False)
    app.router.add_get('/drive/v3/files/{ident}',file,allow_head=False)
    app.router.add_options('/session/{tail:.*}',preflight)
    app.router.add_options('/drive/{tail:.*}',preflight)
