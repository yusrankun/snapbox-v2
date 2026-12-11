
import express from 'express';
import {createServer} from 'node:http';
import {Server} from 'socket.io';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const app=express(),http=createServer(app),io=new Server(http),rooms=new Map();
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../dist');
const PORT=process.env.PORT||3001;
const ROOM_EXPIRY=30*60*1000;

app.get('/health',(_,res)=>res.json({ok:true,rooms:rooms.size}));

function makeCode(){let code;do{code=randomBytes(4).toString('hex').slice(0,6).toUpperCase()}while(rooms.has(code));return code}
function state(r){return{code:r.code,host:!!r.host,guest:!!r.guest,ready:{host:r.ready.host,guest:r.ready.guest}}}
function publish(r){io.to(r.code).emit('room:state',state(r))}
function getRoom(s){return s.data.room?rooms.get(s.data.room):null}
function resetCapture(r){r.capture=null}
function leave(s){const code=s.data.room,role=s.data.role;if(!code||!role)return;const r=rooms.get(code);s.leave(code);s.data.room=null;s.data.role=null;if(!r)return;r[role]=null;r.ready[role]=false;resetCapture(r);const other=role==='host'?r.guest:r.host;if(other)io.to(other).emit('peer:left');publish(r);if(!r.host&&!r.guest){clearTimeout(r.expiry);rooms.delete(code)}else{clearTimeout(r.expiry);r.expiry=setTimeout(()=>{io.to(code).emit('room:expired');rooms.delete(code)},ROOM_EXPIRY)}}

io.on('connection',s=>{
    s.on('room:create',(_,ack=()=>{})=>{if(s.data.room)leave(s);const code=makeCode(),r={code,host:s.id,guest:null,ready:{host:false,guest:false},capture:null,expiry:null};rooms.set(code,r);s.data.room=code;s.data.role='host';s.join(code);ack({ok:true,code,role:'host'});publish(r)});

    s.on('room:join',({code}={},ack=()=>{})=>{code=String(code||'').trim().toUpperCase();const r=rooms.get(code);if(!r){ack({ok:false,error:'Room not found. Check the code.'});return}if(r.guest){ack({ok:false,error:'This room already has two people.'});return}if(s.data.room)leave(s);clearTimeout(r.expiry);r.guest=s.id;r.ready.guest=false;s.data.room=code;s.data.role='guest';s.join(code);ack({ok:true,code,role:'guest'});if(r.host)io.to(r.host).emit('peer:joined');publish(r)});

    s.on('room:ready',({ready}={})=>{const r=getRoom(s);if(!r)return;r.ready[s.data.role]=!!ready;publish(r);if(r.host&&r.guest&&r.ready.host&&r.ready.guest&&!r.capture){r.capture={id:randomBytes(8).toString('hex'),index:0,done:new Set()};io.to(r.code).emit('capture:start',{id:r.capture.id})}});

    s.on('webrtc:ready',()=>{const r=getRoom(s);if(!r||s.data.role!=='guest'||!r.host)return;io.to(r.host).emit('webrtc:ready')});

    s.on('webrtc:offer',({offer}={})=>{const r=getRoom(s);if(!r||s.data.role!=='host'||!r.guest||!offer)return;io.to(r.guest).emit('webrtc:offer',{offer})});

    s.on('webrtc:answer',({answer}={})=>{const r=getRoom(s);if(!r||s.data.role!=='guest'||!r.host||!answer)return;io.to(r.host).emit('webrtc:answer',{answer})});

    s.on('webrtc:ice',({candidate}={})=>{const r=getRoom(s);if(!r||!candidate)return;const target=s.data.role==='host'?r.guest:r.host;if(target)io.to(target).emit('webrtc:ice',{candidate})});

    s.on('capture:done',({id,index}={})=>{const r=getRoom(s);if(!r||!r.capture||r.capture.id!==id||index!==r.capture.index||!['host','guest'].includes(s.data.role))return;r.capture.done.add(s.data.role);if(r.capture.done.size===2){if(index===3){r.capture=null;r.ready={host:false,guest:false};publish(r);io.to(r.code).emit('capture:complete')}else{r.capture.index++;r.capture.done.clear();io.to(r.code).emit('capture:next',{id,index:r.capture.index})}}});

    s.on('room:leave',()=>leave(s));
    s.on('disconnect',()=>leave(s));
});

if(process.env.NODE_ENV==='production'){app.use(express.static(root));app.get('*',(_,res)=>res.sendFile(path.join(root,'index.html')))}

http.listen(PORT,'0.0.0.0',()=>console.log(`SNAPBOX server running at http://localhost:${PORT}`));
