import express from 'express';
import {createServer} from 'node:http';
import {Server} from 'socket.io';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const app=express(),http=createServer(app),io=new Server(http),rooms=new Map();
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../dist');
app.get('/health',(_,res)=>res.json({ok:true,rooms:rooms.size}));
function state(r){return {code:r.code,host:!!r.host,guest:!!r.guest,ready:r.ready,settings:r.settings};}
function publish(r){io.to(r.code).emit('room:state',state(r));}
io.on('connection',s=>{
 s.on('room:create',(_,ack=()=>{})=>{let code;do{code=randomBytes(4).toString('hex').slice(0,6).toUpperCase()}while(rooms.has(code));const r={code,host:s.id,guest:null,ready:{host:false,guest:false},settings:{filter:'natural',frame:'cream'},capture:null,expiry:null};rooms.set(code,r);s.data.room=code;s.data.role='host';s.join(code);ack({ok:true,code,role:'host'});publish(r);});
 s.on('room:join',({code}={},ack=()=>{})=>{code=String(code||'').toUpperCase();const r=rooms.get(code);if(!r)return ack({ok:false,error:'Room not found. Check the code.'});if(r.guest)return ack({ok:false,error:'This room already has two people.'});clearTimeout(r.expiry);r.guest=s.id;s.data.room=code;s.data.role='guest';s.join(code);ack({ok:true,code,role:'guest'});io.to(r.host).emit('peer:joined');publish(r);});
 s.on('room:settings',({filter,frame}={})=>{const r=rooms.get(s.data.room);if(!r||s.data.role!=='host')return;const filters=['natural','beauty','bw','vintage','cool'],frames=['cream','pink','midnight','sage'];if(filters.includes(filter))r.settings.filter=filter;if(frames.includes(frame))r.settings.frame=frame;io.to(r.code).emit('room:settings',r.settings);publish(r);});
 s.on('room:ready',({ready}={})=>{const r=rooms.get(s.data.room);if(!r)return;r.ready[s.data.role]=!!ready;publish(r);if(r.host&&r.guest&&r.ready.host&&r.ready.guest){r.capture={id:randomBytes(8).toString('hex'),done:new Set()};io.to(r.code).emit('capture:start',{id:r.capture.id});}});
 s.on('capture:done',({id,index}={})=>{const r=rooms.get(s.data.room);if(!r||!r.capture||id!==r.capture.id||index<0||index>3)return;r.capture.done.add(`${s.data.role}:${index}`);if(r.capture.done.has(`host:${index}`)&&r.capture.done.has(`guest:${index}`)){if(index===3){r.ready={host:false,guest:false};publish(r);io.to(r.code).emit('capture:complete');}else io.to(r.code).emit('capture:next',{id,index:index+1});}});
 s.on('webrtc:ready',()=>{const r=rooms.get(s.data.room);if(r?.host&&r?.guest&&s.data.role==='guest')io.to(r.host).emit('webrtc:ready');});
 s.on('webrtc:offer',({offer}={})=>{const r=rooms.get(s.data.room);if(r?.guest&&s.data.role==='host')io.to(r.guest).emit('webrtc:offer',{offer});});
 s.on('webrtc:answer',({answer}={})=>{const r=rooms.get(s.data.room);if(r?.host&&s.data.role==='guest')io.to(r.host).emit('webrtc:answer',{answer});});
 s.on('webrtc:ice',({candidate}={})=>{const r=rooms.get(s.data.room);if(!r)return;const target=s.data.role==='host'?r.guest:r.host;if(target)io.to(target).emit('webrtc:ice',{candidate});});
 s.on('room:leave',()=>leave(s));s.on('disconnect',()=>leave(s));
});
function leave(s){const code=s.data.room,role=s.data.role;if(!code||!role)return;const r=rooms.get(code);s.leave(code);s.data.room=null;s.data.role=null;if(!r)return;r[role]=null;r.ready[role]=false;r.capture=null;const other=role==='host'?r.guest:r.host;if(other)io.to(other).emit('peer:left');publish(r);if(!r.host&&!r.guest){clearTimeout(r.expiry);rooms.delete(code);}else{r.expiry=setTimeout(()=>{io.to(code).emit('room:expired');rooms.delete(code)},30*60*1000);}}
if(process.env.NODE_ENV==='production'){app.use(express.static(root));app.get('*',(_,res)=>res.sendFile(path.join(root,'index.html')));}
const port=process.env.PORT||3001;http.listen(port,()=>console.log(`SNAPBOX server: http://localhost:${port}`));