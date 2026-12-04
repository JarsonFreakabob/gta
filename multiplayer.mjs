import {loadRelay} from './relay-config.mjs?v=17';
let RELAY='';
const panel=document.createElement('details');
panel.innerHTML=`<summary>Public multiplayer (20-player relay)</summary><p>One shared server; a join password is required. Choose Sandbox in the game launcher.</p><label><input id="relay-enabled" type="checkbox"> Enable multiplayer</label><label>Room <input id="relay-room" value="gta" readonly maxlength="32"></label><label>Join password <input id="relay-password" type="password" autocomplete="current-password"></label><p>Relay: <code id="relay-address">Waiting for server address</code></p>`;
document.getElementById('status').before(panel);
loadRelay().then(url=>{RELAY=url;document.getElementById('relay-address').textContent=url}).catch(error=>{document.getElementById('relay-address').textContent=error.message});
export async function prepareMultiplayer(build){
 const status=document.getElementById('status');
 if(!document.getElementById('relay-enabled').checked){localStorage.setItem('gta5.multiplayer.server.v1',JSON.stringify({sameHost:false,url:RELAY,room:'gta',enabled:false}));sessionStorage.removeItem('gta5.multiplayer.pending.v1');return true;}
 const room=document.getElementById('relay-room').value.trim(),key=document.getElementById('relay-password').value;
 if(!/^[A-Za-z0-9_-]{1,32}$/.test(room)||!key){status.textContent='Enter a room name and join password.';return false;}
 status.textContent='Checking multiplayer access...';
 try{
  RELAY=await loadRelay();document.getElementById('relay-address').textContent=RELAY;
  await new Promise((resolve,reject)=>{
   const ws=new WebSocket(RELAY);let settled=false;
   const finish=error=>{if(settled)return;settled=true;clearTimeout(timer);ws.close();error?reject(error):resolve();};
   const timer=setTimeout(()=>finish(new Error('Relay timed out. Check your connection and the host PC.')),8000);
   ws.onopen=()=>ws.send(JSON.stringify({type:'check',protocol:1,room,key,build,map:'gta5'}));
   ws.onmessage=e=>{try{if(JSON.parse(e.data).type==='checked')finish()}catch{finish(new Error('Invalid relay reply'))}};
   ws.onerror=()=>finish(new Error('Cannot connect to relay. Check your connection and the host PC.'));
   ws.onclose=e=>finish(new Error(e.reason||'Relay rejected the connection.'));
  });
  localStorage.setItem('gta5.multiplayer.server.v1',JSON.stringify({sameHost:false,url:RELAY,room,enabled:true}));
  sessionStorage.setItem('gta5.multiplayer.pending.v1',JSON.stringify({url:RELAY,room,key}));
  return true;
 }catch(error){status.textContent=error.message;return false;}
}
