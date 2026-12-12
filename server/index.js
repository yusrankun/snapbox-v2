import express from 'express';
import {createServer} from 'node:http';
import {Server} from 'socket.io';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const app=express(),http=createServer(app),rooms=new Map();
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../dist');
const port=process.env.PORT||3000;
const ROOM_TTL=30*60*1000;

const io=new Server(http,{
 pingInterval:25000,
 pingTimeout:60000,
 connectTimeout:20000
});

function state(r){return {code:r.code,host:!!r.host,guest:!!r.guest,ready:r.ready,settings:r.settings};}
function publish(r){io.to(r.code).emit('room:state',state(r));}
function getRoom(s){const r=rooms.get(s.data.room);return r&&r[s.data.role]===s.id?r:null;}

function scheduleExpiry(r){
 clearTimeout(r.expiry);
 r.expiry=setTimeout(()=>{
  if(rooms.get(r.code)!==r)return;
  io.to(r.code).emit('room:expired');
  rooms.delete(r.code);
  console.log(`[ROOM] Expired: ${r.code}`);
 },ROOM_TTL);
 r.expiry.unref?.();
}

function leave(s){
 const code=s.data.room,role=s.data.role;
 if(!code||!role)return;
 const r=rooms.get(code);
 s.leave(code);
 s.data.room=null;
 s.data.role=null;
 if(!r)return;
 if(role==='host'&&r.host===s.id){
  clearTimeout(r.expiry);
  if(r.guest)io.to(r.guest).emit('room:closed');
  rooms.delete(code);
  console.log(`[ROOM] Host left: ${code}`);
  return;
 }
 if(role==='guest'&&r.guest===s.id){
  r.guest=null;
  r.ready={host:false,guest:false};
  r.capture=null;
  if(r.host)io.to(r.host).emit('peer:left');
  publish(r);
  scheduleExpiry(r);
  console.log(`[ROOM] Guest left: ${code}`);
 }
}

app.get('/health',(_,res)=>res.json({ok:true,rooms:rooms.size,uptime:Math.floor(process.uptime())}));

io.on('connection',s=>{
 console.log(`[SOCKET] Connected: ${s.id}`);

 s.on('room:create',(_,ack=()=>{})=>{
  console.log(`[ROOM] Create request from: ${s.id}`);
  try{
   if(s.data.room)leave(s);
   let code;
   do{code=randomBytes(4).toString('hex').slice(0,6).toUpperCase()}while(rooms.has(code));
   const r={code,host:s.id,guest:null,ready:{host:false,guest:false},settings:{filter:'natural',frame:'cream'},capture:null,expiry:null};
   rooms.set(code,r);
   s.data.room=code;
   s.data.role='host';
   s.join(code);
   ack({ok:true,code,role:'host'});
   publish(r);
   console.log(`[ROOM] Created: ${code}`);
  }catch(error){
   console.error('[ROOM CREATE ERROR]',error);
   ack({ok:false,error:'Could not create room.'});
  }
 });

 s.on('room:join',({code}={},ack=()=>{})=>{
  console.log(`[ROOM] Join request from: ${s.id}`);
  try{
   code=String(code||'').trim().toUpperCase();
   if(!/^[A-F0-9]{6}$/.test(code))return ack({ok:false,error:'Invalid room code.'});
   const r=rooms.get(code);
   if(!r)return ack({ok:false,error:'Room not found. Check the code.'});
   if(!r.host)return ack({ok:false,error:'This room is no longer available.'});
   if(r.guest)return ack({ok:false,error:'This room already has two people.'});
   if(s.data.room)leave(s);
   clearTimeout(r.expiry);
   r.expiry=null;
   r.guest=s.id;
   s.data.room=code;
   s.data.role='guest';
   s.join(code);
   ack({ok:true,code,role:'guest'});
   io.to(r.host).emit('peer:joined');
   publish(r);
   console.log(`[ROOM] Guest joined: ${code}`);
  }catch(error){
   console.error('[ROOM JOIN ERROR]',error);
   ack({ok:false,error:'Could not join room.'});
  }
 });

 s.on('room:settings',({filter,frame}={})=>{
  const r=getRoom(s);
  if(!r||s.data.role!=='host')return;
  const filters=['natural','beauty','bw','vintage','cool'];
  const frames=['cream','pink','midnight','sage'];
  if(filters.includes(filter))r.settings.filter=filter;
  if(frames.includes(frame))r.settings.frame=frame;
  io.to(r.code).emit('room:settings',r.settings);
  publish(r);
 });

 s.on('room:ready',({ready}={})=>{
  const r=getRoom(s);
  if(!r||!r.guest||!['host','guest'].includes(s.data.role))return;
  r.ready[s.data.role]=!!ready;
  publish(r);
  if(r.ready.host&&r.ready.guest&&!r.capture){
   r.capture={id:randomBytes(8).toString('hex'),done:new Set(),expectedIndex:0};
   io.to(r.code).emit('capture:start',{id:r.capture.id});
   console.log(`[CAPTURE] Started: ${r.code}`);
  }
 });

 s.on('capture:done',({id,index}={})=>{
  const r=getRoom(s);
  if(!r||!r.capture||id!==r.capture.id||!Number.isInteger(index)||index!==r.capture.expectedIndex||index<0||index>3)return;
  r.capture.done.add(`${s.data.role}:${index}`);
  const done=r.capture.done;
  if(!done.has(`host:${index}`)||!done.has(`guest:${index}`))return;
  if(index===3){
   r.capture=null;
   r.ready={host:false,guest:false};
   publish(r);
   io.to(r.code).emit('capture:complete');
   console.log(`[CAPTURE] Completed: ${r.code}`);
  }else{
   r.capture.expectedIndex=index+1;
   io.to(r.code).emit('capture:next',{id,index:index+1});
  }
 });

 s.on('webrtc:ready',()=>{
  const r=getRoom(s);
  if(r?.host&&r?.guest&&s.data.role==='guest')io.to(r.host).emit('webrtc:ready');
 });

 s.on('webrtc:offer',({offer}={})=>{
  const r=getRoom(s);
  if(r?.guest&&s.data.role==='host'&&offer)io.to(r.guest).emit('webrtc:offer',{offer});
 });

 s.on('webrtc:answer',({answer}={})=>{
  const r=getRoom(s);
  if(r?.host&&r?.guest&&s.data.role==='guest'&&answer)io.to(r.host).emit('webrtc:answer',{answer});
 });

 s.on('webrtc:ice',({candidate}={})=>{
  const r=getRoom(s);
  if(!r||!candidate)return;
  const target=s.data.role==='host'?r.guest:r.host;
  if(target)io.to(target).emit('webrtc:ice',{candidate});
 });

 s.on('room:leave',()=>leave(s));

 s.on('disconnect',reason=>{
  console.log(`[SOCKET] Disconnected: ${s.id} (${reason})`);
  leave(s);
 });
});

if(process.env.NODE_ENV==='production'){
 app.use(express.static(root));
 app.get('*',(_,res)=>res.sendFile(path.join(root,'index.html')));
}

http.on('error',error=>console.error('[HTTP SERVER]',error));
http.listen(port,'0.0.0.0',()=>console.log(`SNAPBOX server running on port ${port}`));
