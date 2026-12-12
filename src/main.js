import './style.css';
import {io} from 'socket.io-client';

const $=id=>document.getElementById(id),socket=io({reconnection:true,reconnectionAttempts:5,reconnectionDelay:1000,reconnectionDelayMax:5000,timeout:15000});
const ids=['home','join','room','solo','result'];
let role=null,code=null,stream=null,pc=null,remote=null,ready=false,mirror=true,photos=[],captureId=null,pendingIce=[],peerPresent=false,roomHasTwo=false,offerStarted=false,captureTimer=null,photoStyle={filter:'natural',frame:'cream'},sessionMode='duo',soloMirror=true,selectedLayout='solo-portrait';
const config={iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]};

function page(id){ids.forEach(x=>$(x).classList.toggle('hidden',x!==id));window.scrollTo(0,0)}
function toast(t){const el=$('toast');if(!el){console.error(t);return}el.textContent=t;el.classList.remove('hidden');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').classList.add('hidden'),3500)}
function setText(id,value){const el=$(id);if(el)el.textContent=value}

function connectSocket(){
 return new Promise((resolve,reject)=>{
  if(socket.connected)return resolve();
  let timer;
  const cleanup=()=>{clearTimeout(timer);socket.off('connect',connected);socket.off('connect_error',failed)};
  const connected=()=>{cleanup();resolve()};
  const failed=error=>{cleanup();reject(Error(`Cannot connect to SNAPBOX server: ${error.message}`))};
  socket.on('connect',connected);
  socket.on('connect_error',failed);
  timer=setTimeout(()=>{cleanup();reject(Error('Connection timed out. Please try again.'))},15000);
  if(!socket.active)socket.connect();
 });
}

function ack(event,data={}){
 return new Promise((resolve,reject)=>{
  if(!socket.connected)return reject(Error('Not connected to SNAPBOX server.'));
  const timer=setTimeout(()=>reject(Error(`Server did not respond to ${event}. Please try again.`)),15000);
  socket.emit(event,data,result=>{clearTimeout(timer);resolve(result)});
 });
}

async function camera(){if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera requires HTTPS or localhost.');stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'user'},width:{ideal:1280},height:{ideal:960}}});$('localVideo').srcObject=stream;$('localPlaceholder').classList.add('hidden');$('localStatus').textContent='CAMERA READY';await populateCameras();if(role==='guest')socket.emit('webrtc:ready');if(role==='host')startHostOfferIfReady()}
async function populateCameras(){const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput'),select=$('cameraSelect'),current=stream?.getVideoTracks()[0]?.getSettings().deviceId;select.innerHTML='';devices.forEach((d,i)=>{const o=document.createElement('option');o.value=d.deviceId;o.textContent=d.label||`Camera ${i+1}`;o.selected=d.deviceId===current;select.append(o)});select.disabled=devices.length<2}

function createPeer(){if(!stream)throw Error('Your camera is not ready yet.');pc?.close();pendingIce=[];remote=new MediaStream();$('remoteVideo').srcObject=remote;$('remotePlaceholder').classList.remove('hidden');$('remoteStatus').textContent='CONNECTING';$('rtcState').textContent='CONNECTING';pc=new RTCPeerConnection(config);stream.getTracks().forEach(track=>pc.addTrack(track,stream));pc.ontrack=e=>{if(e.streams?.[0])e.streams[0].getTracks().forEach(track=>{if(!remote.getTracks().some(t=>t.id===track.id))remote.addTrack(track)});else if(!remote.getTracks().some(t=>t.id===e.track.id))remote.addTrack(e.track);$('remoteVideo').srcObject=remote;$('remoteVideo').play().catch(()=>{});$('remotePlaceholder').classList.add('hidden');$('remoteStatus').textContent='LIVE';$('rtcState').textContent='CONNECTED'};pc.onicecandidate=e=>{if(e.candidate)socket.emit('webrtc:ice',{candidate:e.candidate})};pc.onconnectionstatechange=()=>{const state=pc?.connectionState||'closed';$('rtcState').textContent=state.toUpperCase();$('readyBtn').disabled=!(roomHasTwo&&state==='connected');if(state==='connected'){$('statusText').textContent='YOU’RE CONNECTED';$('remoteStatus').textContent='LIVE'}else if(state==='failed'){$('statusText').textContent='CONNECTION FAILED';toast('Live connection failed. A TURN server may be needed for this network.')}else if(state==='disconnected')$('statusText').textContent='RECONNECTING…'};pc.oniceconnectionstatechange=()=>console.log('ICE connection state:',pc?.iceConnectionState);return pc}

async function flushIceCandidates(){if(!pc||!pc.remoteDescription)return;const candidates=[...pendingIce];pendingIce=[];for(const candidate of candidates){try{await pc.addIceCandidate(candidate)}catch(error){console.error('ICE candidate error:',error)}}}
async function handleIceCandidate(candidate){if(!candidate)return;if(!pc||!pc.remoteDescription){pendingIce.push(candidate);return}try{await pc.addIceCandidate(candidate)}catch(error){console.error('ICE candidate error:',error)}}
async function startHostOfferIfReady(){if(role!=='host'||!peerPresent||!stream||offerStarted)return;offerStarted=true;try{const p=createPeer(),offer=await p.createOffer();await p.setLocalDescription(offer);socket.emit('webrtc:offer',{offer:p.localDescription});$('statusText').textContent='STARTING LIVE CONNECTION'}catch(error){offerStarted=false;console.error('Offer error:',error);toast(`Could not start video connection: ${error.message}`)}}
async function onOffer({offer}){if(role!=='guest'||!stream)throw Error('Guest camera is not ready to receive the host offer.');const p=createPeer();await p.setRemoteDescription(offer);await flushIceCandidates();const answer=await p.createAnswer();await p.setLocalDescription(answer);socket.emit('webrtc:answer',{answer:p.localDescription})}
async function onAnswer({answer}){if(!pc||pc.signalingState!=='have-local-offer')return;await pc.setRemoteDescription(answer);await flushIceCandidates();console.log('WebRTC answer successfully applied')}

async function enter(result){role=result.role;code=result.code;peerPresent=role==='guest';offerStarted=false;pendingIce=[];$('codeLabel').textContent=code;$('roleText').textContent=role==='host'?'YOU ARE THE HOST':'YOU ARE THE GUEST';applyPhotoStyle();$('localLabel').textContent=role==='host'?'YOU · HOST':'YOU · GUEST';$('remoteLabel').textContent=role==='host'?'YOUR PERSON · GUEST':'YOUR PERSON · HOST';page('room');try{await camera();if(role==='host')startHostOfferIfReady()}catch(error){$('localStatus').textContent='CAMERA ERROR';$('localPlaceholder').classList.remove('hidden');toast(error.message)}}

async function create(){
 try{
  await connectSocket();
  console.log('[ROOM] Sending create request...');
  const result=await ack('room:create');
  console.log('[ROOM] Create response:',result);
  if(!result?.ok)throw Error(result?.error||'Could not create room.');
  await enter(result);
  toast('Private room created. Invite your person ♡');
 }catch(error){console.error('[ROOM CREATE ERROR]',error);toast(error.message)}
}

async function join(){
 try{
  await connectSocket();
  console.log('[ROOM] Sending join request...');
  const result=await ack('room:join',{code:$('codeInput').value.trim()});
  console.log('[ROOM] Join response:',result);
  if(!result?.ok){$('joinError').textContent=result?.error||'Could not join room.';$('joinError').classList.remove('hidden');return}
  $('joinError').classList.add('hidden');
  await enter(result);
  toast('You made it. Say hello! ♡');
 }catch(error){console.error('[ROOM JOIN ERROR]',error);$('joinError').textContent=error.message;$('joinError').classList.remove('hidden')}
}

function roomState(state){const both=state.host&&state.guest;roomHasTwo=both;if(state.settings){photoStyle.filter=state.settings.filter||'natural';applyPhotoStyle();}$('statusText').textContent=both?'YOUR PERSON IS HERE':'WAITING FOR YOUR PERSON';$('readyBtn').disabled=!(both&&pc?.connectionState==='connected');$('readyHelp').textContent=both?'Both of you need to be ready before the countdown begins.':'Share your invite link. Your person will appear here when they join.';$('hostReady').textContent=(state.ready.host?'✓':'○')+' YOU';$('guestReady').textContent=(state.ready.guest?'✓':'○')+' YOUR PERSON';$('hostReady').classList.toggle('green',state.ready.host);$('guestReady').classList.toggle('green',state.ready.guest);if(role&&!state.ready[role]){ready=false;$('readyBtn').textContent='I’m ready ♡'}}

const filterCss={natural:'none',beauty:'brightness(1.08) contrast(.94) saturate(1.08)',bw:'grayscale(1)',vintage:'sepia(.38) contrast(.94) saturate(.82)',cool:'saturate(.88) hue-rotate(9deg) brightness(1.03)'};
const filterCanvas={natural:'none',beauty:'brightness(1.08) contrast(.94) saturate(1.08)',bw:'grayscale(1)',vintage:'sepia(.38) contrast(.94) saturate(.82)',cool:'saturate(.88) hue-rotate(9deg) brightness(1.03)'};
const frameColors={cream:{bg:'#fdfbf6',accent:'#e9e1d5',ink:'#39352f',muted:'#9c8268'},pink:{bg:'#fff1f3',accent:'#f4cbd3',ink:'#673f4b',muted:'#b47787'},midnight:{bg:'#24242a',accent:'#4b4b55',ink:'#fffaf2',muted:'#c5b6a0'},sage:{bg:'#eef1e8',accent:'#d5ddca',ink:'#394638',muted:'#75856d'}};

function applyPhotoStyle(){const css=filterCss[photoStyle.filter]||'none';$('localVideo').style.filter=css;$('remoteVideo').style.filter=css;$('soloVideo').style.filter=css;document.querySelectorAll('[data-filter]').forEach(el=>el.classList.toggle('active',el.dataset.filter===photoStyle.filter));const host=role==='host';document.querySelectorAll('#room .studio-settings button.choice').forEach(el=>el.disabled=!host);$('settingsPermission').textContent=host?'HOST CONTROLS THE FILTER':'HOST PICKS · SHARED WITH YOU';$('settingsNote').textContent=host?'Your filter updates both previews. Choose a frame after the session. ♡':'The host controls the shared filter. Choose your frame after the session. ♡'}
function updatePhotoStyle(next,notify=true){if(role!=='host')return;photoStyle.filter=filterCss[next.filter]?next.filter:photoStyle.filter;applyPhotoStyle();if(notify)socket.emit('room:settings',{filter:photoStyle.filter})}
function frame(video,flip=false){const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;const ctx=canvas.getContext('2d');ctx.filter=filterCanvas[photoStyle.filter]||'none';if(flip){ctx.translate(canvas.width,0);ctx.scale(-1,1)}ctx.drawImage(video,0,0);return canvas.toDataURL('image/jpeg',.93)}
function countdown(){clearInterval(captureTimer);const overlay=$('countdown');overlay.classList.remove('hidden');let n=3;$('countNumber').textContent=n;$('countText').textContent=`PHOTO ${photos.length+1} OF 4 · GET READY`;captureTimer=setInterval(()=>{n--;$('countNumber').textContent=n>0?n:'✳';if(n<=0){clearInterval(captureTimer);setTimeout(capture,250)}},1000)}
function capture(){const localVideo=$('localVideo'),remoteVideo=$('remoteVideo');if(!localVideo.videoWidth||!remoteVideo.videoWidth){toast('Both cameras need to be live before taking a photo.');$('countdown').classList.add('hidden');return}const localShot=frame(localVideo,mirror),remoteShot=frame(remoteVideo,false);photos.push(role==='host'?{a:localShot,b:remoteShot}:{a:remoteShot,b:localShot});$('countText').textContent='MOMENT CAPTURED ♡';socket.emit('capture:done',{id:captureId,index:photos.length-1});setTimeout(()=>$('countdown').classList.add('hidden'),500)}
function startCapture(id){sessionMode='duo';selectedLayout='duo-portrait';captureId=id;photos=[];countdown()}
function nextCapture({id,index}){captureId=id;if(index!==photos.length)return;countdown()}

const img=src=>new Promise((resolve,reject)=>{if(!src)return reject(Error('A captured photo is missing.'));const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('A captured photo could not be loaded into the photostrip.'));image.src=src});
function drawImageCover(ctx,image,x,y,w,h){const sw=image.naturalWidth||image.width,sh=image.naturalHeight||image.height;if(!sw||!sh)return;const sourceRatio=sw/sh,targetRatio=w/h;let sx=0,sy=0,cropW=sw,cropH=sh;if(sourceRatio>targetRatio){cropW=sh*targetRatio;sx=(sw-cropW)/2}else if(sourceRatio<targetRatio){cropH=sw/targetRatio;sy=(sh-cropH)/2}ctx.drawImage(image,sx,sy,cropW,cropH,x,y,w,h)}

const layoutMeta={
 'solo-portrait':{title:'Solo Portrait',desc:'Four portrait moments in a two-column keepsake.'},
 'solo-landscape':{title:'Solo Landscape',desc:'Four wide moments stacked in one elegant strip.'},
 'solo-editorial':{title:'Solo Editorial',desc:'One hero moment with three little snapshots.'},
 'duo-portrait':{title:'Duo Portrait',desc:'You on the left, your person on the right.'},
 'duo-landscape':{title:'Duo Landscape',desc:'Your two cameras meet in four shared frames.'},
 'duo-editorial':{title:'Duo Editorial',desc:'A shared hero moment with a little scrapbook story.'}
};

function drawPhoto(ctx,src,x,y,w,h,theme){ctx.fillStyle=theme.accent;ctx.fillRect(x-5,y-5,w+10,h+10);ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();drawImageCover(ctx,src,x,y,w,h);ctx.restore()}

async function render(){
 const canvas=$('stripCanvas');
 if(!canvas)throw Error('Photo strip canvas (#stripCanvas) is missing from index.html.');
 const ctx=canvas.getContext('2d');
 if(!ctx)throw Error('Could not initialize the photo strip canvas.');
 if(photos.length!==4)throw Error(`Expected 4 captured photos, but found ${photos.length}.`);
 const W=1000,theme=frameColors[photoStyle.frame]||frameColors.cream,layout=layoutMeta[selectedLayout]?selectedLayout:(sessionMode==='solo'?'solo-portrait':'duo-portrait');
 const isSolo=layout.startsWith('solo-'),p=24,header=105,footer=160;let H=header;
 const loaded=await Promise.all(photos.map(pair=>img(pair.a)));
 const loadedB=isSolo?[]:await Promise.all(photos.map(pair=>img(pair.b)));
 let placements=[];
 if(layout==='solo-portrait'||layout==='duo-portrait'){
  const gap=isSolo?14:18,fw=(W-p*2-gap)/2,fh=fw*(isSolo?1.42:1.34),photoGap=isSolo?12:14,rows=isSolo?Math.ceil(photos.length/2):photos.length;H=header+rows*(fh+photoGap)+footer;
  photos.forEach((pair,i)=>{if(isSolo){const col=i%2,row=Math.floor(i/2);placements.push({src:loaded[i],x:p+col*(fw+gap),y:header+row*(fh+photoGap),w:fw,h:fh})}else{const y=header+i*(fh+photoGap);placements.push({src:loaded[i],x:p,y,w:fw,h:fh});placements.push({src:loadedB[i],x:p+fw+gap,y,w:fw,h:fh})}});
 }else if(layout==='solo-landscape'){
  const fw=W-p*2,fh=fw*.68,photoGap=24;H=header+photos.length*(fh+photoGap)+footer;photos.forEach((pair,i)=>placements.push({src:loaded[i],x:p,y:header+i*(fh+photoGap),w:fw,h:fh}));
 }else if(layout==='duo-landscape'){
  const gap=14,fw=(W-p*2-gap)/2,fh=fw*.68;H=header+photos.length*(fh+16)+footer;photos.forEach((pair,i)=>{const y=header+i*(fh+16);placements.push({src:loaded[i],x:p,y,w:fw,h:fh});placements.push({src:loadedB[i],x:p+fw+gap,y,w:fw,h:fh})});
 }else if(layout==='solo-editorial'){
  const heroW=570,heroH=700,smallW=330,smallH=245;H=header+heroH+footer+40;placements.push({src:loaded[0],x:p,y:header,w:heroW,h:heroH});for(let i=1;i<photos.length;i++)placements.push({src:loaded[i],x:W-p-smallW,y:header+(i-1)*(smallH+12),w:smallW,h:smallH});
 }else{
  const gap=18,half=(W-p*2-gap)/2,heroH=360,smallH=235,smallW=(W-p*2-gap)/2;H=header+heroH+24+2*(smallH+30)+footer+30;placements.push({src:loaded[0],x:p,y:header,w:half,h:heroH});placements.push({src:loadedB[0],x:p+half+gap,y:header,w:half,h:heroH});for(let i=1;i<photos.length;i++){const idx=i-1,row=Math.floor(idx/2),col=idx%2,x=p+col*(smallW+gap),y=header+heroH+42+row*(smallH+30);placements.push({src:loaded[i],x,y,w:smallW,h:smallH});placements.push({src:loadedB[i],x:x+smallW*.0,y:y+smallH+10,w:smallW,h:smallH})}
 }
 canvas.width=W;canvas.height=H;ctx.fillStyle=theme.bg;ctx.fillRect(0,0,W,H);ctx.textAlign='center';ctx.fillStyle=theme.muted;ctx.font='600 27px DM Sans';ctx.fillText(isSolo?'SNAPBOX · A LITTLE MOMENT':'SNAPBOX · OUR LITTLE MOMENT',W/2,55);ctx.fillStyle=theme.ink;ctx.font='500 18px DM Sans';ctx.fillText(layoutMeta[layout].title.toUpperCase(),W/2,91);
 for(const item of placements)drawPhoto(ctx,item.src,item.x,item.y,item.w,item.h,theme);
 ctx.textAlign='center';ctx.fillStyle=theme.ink;ctx.font='600 27px DM Sans';ctx.fillText(($('caption')?.value||(isSolo?'A LITTLE MOMENT FOR ME':'MILES APART, CLOSE AT HEART')).toUpperCase(),W/2,H-footer+45);ctx.fillStyle=theme.muted;ctx.font='500 20px DM Sans';ctx.fillText(new Date().toLocaleDateString(),W/2,H-footer+88);ctx.fillText('♡ MADE WITH SNAPBOX ♡',W/2,H-38);
 document.querySelectorAll('[data-result-frame]').forEach(el=>el.classList.toggle('active',el.dataset.resultFrame===photoStyle.frame));
 document.querySelectorAll('[data-layout]').forEach(el=>{el.classList.toggle('active',el.dataset.layout===layout);el.hidden=el.dataset.layout.startsWith('solo-')!==isSolo});
 document.querySelectorAll('[data-layout-mode]').forEach(el=>{el.hidden=el.dataset.layoutMode!==(isSolo?'solo':'duo')});
 setText('resultFrameHeading',isSolo?'CHOOSE YOUR SOLO FRAME':'CHOOSE YOUR DUO FRAME');
 setText('resultEyebrow',isSolo?'A LITTLE MOMENT FOR YOU':'A MEMORY, MADE TOGETHER');
 setText('resultIntro',isSolo?'A little time for yourself. Choose a layout and frame.':'Two places, one little photo story. Choose a layout and frame.');
}

async function leave(){clearInterval(captureTimer);if(code)socket.emit('room:leave');pc?.close();pc=null;remote=null;pendingIce=[];stream?.getTracks().forEach(track=>track.stop());stream=null;role=null;code=null;ready=false;peerPresent=false;offerStarted=false;photos=[];$('localVideo').srcObject=null;$('remoteVideo').srcObject=null;$('soloVideo').srcObject=null;$('localPlaceholder').classList.remove('hidden');$('remotePlaceholder').classList.remove('hidden');$('soloPlaceholder').classList.remove('hidden');page('home')}
async function startSolo(){try{clearInterval(captureTimer);role='solo';code=null;sessionMode='solo';selectedLayout='solo-portrait';photos=[];if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera requires HTTPS or localhost.');stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'user'},width:{ideal:1280},height:{ideal:960}}});$('soloVideo').srcObject=stream;$('soloPlaceholder').classList.add('hidden');applyPhotoStyle();$('soloProgress').textContent='READY FOR YOUR FOUR MOMENTS';page('solo')}catch(error){toast(error.message);stream?.getTracks().forEach(t=>t.stop());stream=null;role=null}}
function soloCountdown(){clearInterval(captureTimer);const overlay=$('countdown');overlay.classList.remove('hidden');let n=3;$('countNumber').textContent=n;$('countText').textContent=`PHOTO ${photos.length+1} OF 4 · GET READY`;captureTimer=setInterval(()=>{n--;$('countNumber').textContent=n>0?n:'✳';if(n<=0){clearInterval(captureTimer);setTimeout(captureSolo,250)}},1000)}
function captureSolo(){const video=$('soloVideo');if(!video.videoWidth){toast('Your camera is not ready.');$('countdown').classList.add('hidden');return}photos.push({a:frame(video,soloMirror),b:null});$('soloProgress').textContent=`${photos.length} OF 4 MOMENTS CAPTURED`;if(photos.length<4){setTimeout(soloCountdown,650)}else{$('countdown').classList.add('hidden');render().then(()=>page('result')).catch(error=>{console.error('[PHOTO STRIP ERROR]',error);toast(`Could not create your photo strip: ${error?.message||'Unknown rendering error'}`)})}}
function beginSoloSession(){photos=[];$('caption').value='A LITTLE MOMENT FOR ME';$('soloProgress').textContent='GET READY…';soloCountdown()}

$('createBtn').onclick=create;$('soloBtn').onclick=startSolo;$('soloBackBtn').onclick=leave;$('soloStartBtn').onclick=beginSoloSession;$('soloMirrorBtn').onclick=()=>{soloMirror=!soloMirror;$('soloVideo').style.transform=soloMirror?'scaleX(-1)':'none'};$('showJoinBtn').onclick=()=>page('join');$('backHome').onclick=()=>page('home');$('joinBtn').onclick=join;$('codeInput').oninput=event=>event.target.value=event.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'');
$('copyBtn').onclick=async()=>{const url=new URL(location.href);url.searchParams.set('room',code);try{await navigator.clipboard.writeText(url.href);toast('Invite link copied ♡')}catch{toast('Share room code: '+code)}};
$('readyBtn').onclick=()=>{ready=!ready;$('readyBtn').textContent=ready?'You’re ready ✓':'I’m ready ♡';socket.emit('room:ready',{ready})};$('leaveBtn').onclick=leave;
$('mirrorBtn').onclick=()=>{mirror=!mirror;$('localVideo').classList.toggle('unmirrored',!mirror)};
document.querySelectorAll('[data-filter]').forEach(el=>el.onclick=()=>{if(role==='solo'){photoStyle.filter=el.dataset.filter;applyPhotoStyle()}else updatePhotoStyle({filter:el.dataset.filter})});
document.querySelectorAll('[data-result-frame]').forEach(el=>el.onclick=()=>{photoStyle.frame=el.dataset.resultFrame;render().catch(error=>{console.error(error);toast('Could not update photo frame')})});
document.querySelectorAll('[data-layout]').forEach(el=>el.onclick=()=>{selectedLayout=el.dataset.layout;render().catch(error=>{console.error(error);toast('Could not update layout')})});
$('cameraSelect').onchange=async event=>{try{const nextStream=await navigator.mediaDevices.getUserMedia({video:{deviceId:{exact:event.target.value}},audio:false}),nextTrack=nextStream.getVideoTracks()[0],sender=pc?.getSenders().find(item=>item.track?.kind==='video');if(sender)await sender.replaceTrack(nextTrack);const oldStream=stream;stream=nextStream;$('localVideo').srcObject=nextStream;oldStream?.getTracks().forEach(track=>track.stop());await populateCameras()}catch(error){toast(`Could not switch camera: ${error.message}`)}};
$('downloadBtn').onclick=()=>{$('stripCanvas').toBlob(blob=>{if(!blob)return toast('Could not export photo strip.');const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='snapbox-little-moment.png';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)})};
$('caption').oninput=()=>render().catch(console.error);
$('againBtn').onclick=()=>{photos=[];if(sessionMode==='solo'){$('caption').value='A LITTLE MOMENT FOR ME';page('solo');$('soloProgress').textContent='READY FOR YOUR FOUR MOMENTS'}else{ready=false;socket.emit('room:ready',{ready:false});page('room')}};
$('homeBtn').onclick=leave;$('howBtn').onclick=()=>$('howDialog').showModal();$('closeHow').onclick=()=>$('howDialog').close();

socket.on('connect',()=>console.log('[SOCKET] Connected:',socket.id));
socket.on('connect_error',error=>{console.error('[SOCKET] Connect error:',error.message);toast('Cannot connect to SNAPBOX server. Check your connection.')});
socket.on('disconnect',reason=>{console.error('[SOCKET] Disconnected:',reason);if(code)toast('Server connection lost. Please reconnect.')});
socket.on('peer:joined',()=>{peerPresent=true;$('remoteStatus').textContent='CAMERA STARTING';$('statusText').textContent='YOUR PERSON IS HERE · CONNECTING CAMERA'});
socket.on('webrtc:ready',()=>{peerPresent=true;startHostOfferIfReady()});
socket.on('webrtc:offer',data=>onOffer(data).catch(error=>{console.error('Offer handling error:',error);toast(`Video connection error: ${error.message}`)}));
socket.on('webrtc:answer',data=>onAnswer(data).catch(error=>{console.error('Answer handling error:',error);toast(`Video answer error: ${error.message}`)}));
socket.on('webrtc:ice',data=>handleIceCandidate(data.candidate));
socket.on('room:state',roomState);
socket.on('room:settings',settings=>{if(role!=='host'){photoStyle.filter=settings.filter||'natural';applyPhotoStyle()}});
socket.on('capture:start',({id})=>startCapture(id));
socket.on('capture:next',nextCapture);
socket.on('capture:complete',()=>{$('countdown').classList.add('hidden');sessionMode='duo';$('caption').value='MILES APART, CLOSE AT HEART';render().then(()=>page('result')).catch(error=>{console.error('[PHOTO STRIP ERROR]',error);toast(`Could not create your photo strip: ${error?.message||'Unknown rendering error'}`)})});
socket.on('peer:left',()=>{peerPresent=false;roomHasTwo=false;offerStarted=false;pc?.close();pc=null;pendingIce=[];$('remoteVideo').srcObject=null;$('remotePlaceholder').classList.remove('hidden');$('remoteStatus').textContent='DISCONNECTED';$('rtcState').textContent='—';$('readyBtn').disabled=true;toast('Your person left the room')});
socket.on('room:expired',()=>{toast('This room expired');leave()});

const invite=new URLSearchParams(location.search).get('room');if(invite){page('join');$('codeInput').value=invite.toUpperCase()}
