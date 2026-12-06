"""Private 20-player GrandV pose relay. Compatible with the bundled relay protocol 1."""
import asyncio, hmac, json, math, re, secrets, time
from pathlib import Path
from aiohttp import WSMsgType, web

PAGE='''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>GTA multiplayer</title><style>body{background:#101b16;color:#e9f5ed;font:18px system-ui;max-width:600px;margin:8vh auto;padding:24px}label{display:block;margin-top:16px}input,button{font:inherit;padding:12px;box-sizing:border-box;width:100%;margin-top:6px}button{background:#b8ed87;border:0;cursor:pointer}code{overflow-wrap:anywhere}#result{white-space:pre-wrap}</style><h1>GTA multiplayer</h1><p>Public password-protected 20-player relay. All players need the same GrandV build and map.</p><form id="join"><label>Room<input id="room" value="gta" readonly pattern="[A-Za-z0-9_-]{1,32}" required></label><label>Build<input id="build" value="8b0b5899ed" required></label><label>Join password<input id="password" type="password" autocomplete="current-password" required></label><button>Check room</button></form><p id="result" role="status"></p><p>This page checks access to the relay; it does not run or download the game.</p><script>
const relay=(location.protocol==='https:'?'wss://':'ws://')+location.host+'/relay';
document.getElementById('join').onsubmit=e=>{e.preventDefault();const out=document.getElementById('result');out.textContent='Checking room...';const ws=new WebSocket(relay);let checked=false;const timer=setTimeout(()=>{out.textContent='Connection timed out.';ws.close()},8000);ws.onopen=()=>ws.send(JSON.stringify({type:'check',protocol:1,key:document.getElementById('password').value,room:document.getElementById('room').value,build:document.getElementById('build').value,map:'gta5'}));ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==='checked'){checked=true;clearTimeout(timer);out.textContent='Password accepted. Players: '+m.players+'/20.\\nIn the GrandV multiplayer menu, use:\\nRelay: '+relay+'\\nRoom: '+document.getElementById('room').value+'\\nEnter the same join password. Players connect directly over secure WebSockets; Tailscale is not required.'}};ws.onclose=e=>{clearTimeout(timer);if(!checked)out.textContent='Cannot join: '+(e.reason||'connection closed')};ws.onerror=()=>{out.textContent='Could not reach the relay.'}};
</script></html>'''

def identifier(value,maximum,dots=False):
 return isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9_.-]+' if dots else r'[A-Za-z0-9_-]+',value) and len(value)<=maximum

def pose(value):
 if not isinstance(value,dict) or value.get('type')!='pose':raise ValueError('Unsupported message')
 for key,maximum in [('seq',2147483647),('model',4294967295)]:
  if type(value.get(key)) is not int or not 0<=value[key]<=maximum:raise ValueError('Invalid '+key)
 for key,limit in [('position',20000),('rotation',360)]:
  v=value.get(key)
  if not isinstance(v,list) or len(v)!=3 or not all(type(x) in (int,float) and math.isfinite(x) and abs(x)<=limit for x in v):raise ValueError('Invalid '+key)
 return {k:value[k] for k in ('type','seq','model','position','rotation')}

async def page(request):
 return web.Response(text=PAGE,content_type='text/html',headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"})

async def relay(request):
 state=request.app['state']
 if state['active']>=64:return web.Response(status=503,text='Server full')
 ws=web.WebSocketResponse(max_msg_size=16384,heartbeat=20,receive_timeout=60)
 state['active']+=1;member=None;writer=None
 async def close(reason,code=1008):await ws.close(code=code,message=reason.encode()[:120])
 async def send_loop(queue):
  while True:await asyncio.wait_for(ws.send_json(await queue.get()),2)
 def enqueue(peer,message):
  try:peer['queue'].put_nowait(message)
  except asyncio.QueueFull:peer['writer'].cancel()
 try:
  await ws.prepare(request)
  try:
   first=await asyncio.wait_for(ws.receive(),5)
   hello=json.loads(first.data) if first.type==WSMsgType.TEXT else None
  except (ValueError,TypeError,asyncio.TimeoutError):hello=None
  if not isinstance(hello,dict):await close('Invalid or incomplete request');return ws
  if hello.get('type') not in ('join','check') or type(hello.get('protocol')) is not int or hello['protocol']!=1:await close('Protocol mismatch');return ws
  key=hello.get('key')
  if not isinstance(key,str) or not hmac.compare_digest(key.strip().encode(),state['password'].encode()):await close('Join key rejected');return ws
  roomname=hello.get('room');build=hello.get('build');mapname=hello.get('map')
  if not identifier(roomname,32):await close('Invalid room');return ws
  if not identifier(build,96,True) or mapname not in ('gta5','env_test'):await close('Invalid build/map');return ws
  roomname='gta'  # One public room, regardless of the client's saved room name.
  room=state['rooms'].get(roomname)
  if room and (room['build']!=build or room['map']!=mapname):await close('Room build/map mismatch');return ws
  if room and len(room['peers'])>=20:await close('Room full');return ws
  if hello['type']=='check':
   await ws.send_json({'type':'checked','players':len(room['peers']) if room else 0,'capacity':20});await close('Check complete',1000);return ws
  if room is None:room=state['rooms'][roomname]={'build':build,'map':mapname,'peers':{}}
  ident=secrets.token_hex(8);queue=asyncio.Queue(32)
  writer=asyncio.create_task(send_loop(queue));writer.add_done_callback(lambda task:asyncio.create_task(ws.close()))
  peer={'queue':queue,'writer':writer};member=(roomname,ident)
  enqueue(peer,{'type':'welcome','protocol':1,'id':ident,'peers':list(room['peers']),'hz':20})
  for other in room['peers'].values():enqueue(other,{'type':'joined','id':ident})
  room['peers'][ident]=peer;tokens=30.;last=time.monotonic();last_seq=-1
  async for message in ws:
   if message.type!=WSMsgType.TEXT:
    if message.type in (WSMsgType.ERROR,WSMsgType.CLOSE,WSMsgType.CLOSED):break
    await close('Unsupported message');break
   now=time.monotonic();tokens=min(30.,tokens+(now-last)*25.);last=now
   if tokens<1:await close('Message rate exceeded');break
   tokens-=1
   try:update=pose(json.loads(message.data))
   except (ValueError,TypeError):await close('Invalid pose');break
   if update['seq']<=last_seq:continue
   last_seq=update['seq'];update['id']=ident
   for other_id,other in room['peers'].items():
    if other_id!=ident:enqueue(other,update)
 except (ConnectionError,asyncio.TimeoutError):pass
 finally:
  if member:
   roomname,ident=member;room=state['rooms'].get(roomname)
   if room:
    room['peers'].pop(ident,None)
    for other in room['peers'].values():enqueue(other,{'type':'left','id':ident})
    if not room['peers']:state['rooms'].pop(roomname,None)
  if writer:
   writer.cancel();await asyncio.gather(writer,return_exceptions=True)
  state['active']-=1
 return ws

def create_app(password):
 app=web.Application(client_max_size=16384);app['state']={'password':password,'active':0,'rooms':{}};app.router.add_get('/',page);app.router.add_get('/relay',relay);return app

if __name__=='__main__':
 config=json.loads(Path(__file__).with_name('private-config.json').read_text(encoding='utf-8-sig'))
 password=config['join_password']
 if not isinstance(password,str) or len(password)<8:raise SystemExit('Join password must have at least 8 characters')
 web.run_app(create_app(password),host='127.0.0.1',port=8012,access_log=None)
