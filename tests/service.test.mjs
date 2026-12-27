import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
const root=dirname(dirname(fileURLToPath(import.meta.url)));

test('FRAME: полный цикл клиента, загрузки и модерации',async t=>{
 const data=mkdtempSync(join(tmpdir(),'frame-test-'));
 const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
 const base='http://127.0.0.1:'+port;let proc;
 async function boot(){
  proc=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:String(port),FRAME_DATA_DIR:data,HOST:'127.0.0.1',FRAME_SECURE_COOKIE:'0',FRAME_ADMIN_PASSWORD:'FrameAdmin2026!'},stdio:['ignore','pipe','pipe']});
  let log='';proc.stderr.on('data',d=>log+=d);
  for(let i=0;i<100;i++){try{const r=await fetch(base+'/api/me');if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,60));}
  throw new Error('Server failed: '+log);
 }
 async function shutdown(){if(proc&&!proc.killed){proc.kill();await new Promise(r=>proc.once('exit',r));}}
 const client=()=>({cookie:'',csrf:''});
 const guest=client(),user=client(),admin=client();
 async function request(c,path,{method='GET',body,headers={}}={}){
  if(c.cookie)headers.Cookie=c.cookie;
  if(c.csrf)headers['X-CSRF-Token']=c.csrf;
  if(body&&!(body instanceof FormData)){headers['Content-Type']='application/json';body=JSON.stringify(body);}
  const res=await fetch(base+path,{method,headers,body});
  const cookie=res.headers.get('set-cookie');if(cookie)c.cookie=cookie.split(';')[0];
  const type=res.headers.get('content-type')||'';const value=type.includes('application/json')?await res.json():Buffer.from(await res.arrayBuffer());
  if(value?.csrf)c.csrf=value.csrf;
  return {status:res.status,value,headers:res.headers};
 }
 const req=(c,path,method='GET',body)=>request(c,path,{method,body});
 let videoId;
 const media=join(data,'clip.mp4'),poster=join(data,'cover.jpg');
 execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=blue:s=320x180:r=15','-t','2','-c:v','libx264','-pix_fmt','yuv420p',media]);
 execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',media,'-frames:v','1',poster]);
 try{
  await boot();
  await t.test('Guest: catalog, search, watch, range, authorization checks',async()=>{
   let r=await req(guest,'/api/videos');assert.equal(r.status,200);assert.equal(r.value.videos.length,0);assert.deepEqual(Object.keys(r.value),['videos']);
   assert.equal((await req(guest,'/api/videos/afterhours')).status,404);
   assert.equal((await req(guest,'/api/admin/videos')).status,401);
   assert.equal((await req(guest,'/api/videos/afterhours/reaction','POST',{value:1})).status,401);
   assert.equal((await req(guest,'/api/videos/afterhours/comments','POST',{body:'guest'})).status,401);
   assert.equal((await req(guest,'/api/videos','POST',new FormData())).status,401);
  });
  await t.test('Registration, duplicate, session, invalid and valid login',async()=>{
   const r=await req(user,'/api/register','POST',{name:'Пользователь',email:'student@example.test',password:'TestPassword123',role:'admin'});
   assert.equal(r.status,201);assert.equal(r.value.user.role,'user');assert.equal((await req(user,'/api/me')).value.user.role,'user');
   assert.equal((await req(guest,'/api/register','POST',{name:'Test',email:'student@example.test',password:'TestPassword123'})).status,409);
   assert.equal((await req(guest,'/api/login','POST',{email:'student@example.test',password:'wrong'})).status,401);
   assert.equal((await req(user,'/api/logout','POST')).status,200);assert.equal((await req(user,'/api/me')).value.user,null);
   assert.equal((await req(user,'/api/login','POST',{email:'student@example.test',password:'TestPassword123'})).status,200);
   assert.equal((await req(user,'/api/admin/videos')).status,403);
   assert.equal((await req(user,'/api/admin/videos/afterhours','PATCH',{status:'blocked'})).status,403);
   const other={cookie:user.cookie,csrf:''};assert.equal((await req(other,'/api/videos/afterhours/reaction','POST',{value:1})).status,403);
  });
  await t.test('Video upload, stored file, metadata, access and bad format rejection',async()=>{
   const f=new FormData();f.append('title','Северный горизонт');f.append('description','Материал для проверки.');f.append('duration','2');f.append('video',new Blob([readFileSync(media)],{type:'video/mp4'}),'clip.mp4');f.append('poster',new Blob([readFileSync(poster)],{type:'image/jpeg'}),'cover.jpg');
   let r=await req(user,'/api/videos','POST',f);assert.equal(r.status,201);videoId=r.value.video.id;assert.equal(r.value.video.status,'public');
   r=await req(user,'/api/my/videos');assert.equal(r.value.videos[0].id,videoId);
   assert.equal((await req(guest,'/api/videos/'+videoId+'/stream')).status,200);
   r=await request(guest,'/api/videos/'+videoId+'/stream',{headers:{Range:'bytes=0-63'}});assert.equal(r.status,206);assert.equal(r.value.length,64);
   assert.equal((await req(guest,'/api/videos/'+videoId+'/poster')).status,200);
   r=await req(guest,'/api/videos?q='+encodeURIComponent('СЕВЕРНЫЙ'));assert.equal(r.value.videos[0].id,videoId);
   assert.equal('category' in r.value.videos[0],false);
   const bad=new FormData();bad.append('title','Ошибка');bad.append('video',new Blob(['<html>not a video</html>']),'bad.mp4');
   assert.equal((await req(user,'/api/videos','POST',bad)).status,400);
  });
  await t.test('Likes, dislikes, toggle, comments and view counter',async()=>{
   const p='/api/videos/'+videoId;
   let r=await req(user,p+'/reaction','POST',{value:1});assert.equal(r.value.video.likes,1);assert.equal(r.value.video.myReaction,1);
   r=await req(user,p+'/reaction','POST',{value:-1});assert.equal(r.value.video.likes,0);assert.equal(r.value.video.dislikes,1);
   r=await req(user,p+'/reaction','POST',{value:-1});assert.equal(r.value.video.dislikes,0);assert.equal(r.value.video.myReaction,0);
   assert.equal((await req(user,p+'/reaction','POST',{value:3})).status,400);
   r=await req(user,p+'/comments','POST',{body:'<script>test</script>'});assert.equal(r.status,201);assert.equal(r.value.comment.body,'<script>test</script>');
   assert.equal((await req(user,p+'/comments','POST',{body:' '})).status,400);
   r=await req(guest,p);assert.equal(r.value.comments.length,1);assert.equal(r.value.video.commentCount,1);
   assert.equal((await req(guest,p+'/view','POST')).value.views,1);
  });
  await t.test('Admin list and server-enforced restrictions on catalog, watch, streams and reactions',async()=>{
   let r=await req(admin,'/api/login','POST',{email:'admin@frame.local',password:'FrameAdmin2026!'});assert.equal(r.value.user.role,'admin');
   r=await req(admin,'/api/admin/videos');assert.ok(r.value.videos.some(v=>v.id===videoId));
   const p='/api/videos/'+videoId,ap='/api/admin/videos/'+videoId;
   assert.equal((await req(admin,ap,'PATCH',{status:'invalid'})).status,400);
   assert.equal((await req(admin,ap,'PATCH',{status:'members',reason:'Требуется вход'})).status,200);
   assert.equal((await req(guest,p)).status,401);assert.equal((await req(guest,p+'/stream')).status,401);assert.equal((await req(guest,p+'/poster')).status,401);assert.equal((await req(user,p)).status,200);
   assert.ok(!(await req(guest,'/api/videos')).value.videos.some(v=>v.id===videoId));
   assert.ok((await req(user,'/api/videos')).value.videos.some(v=>v.id===videoId));
   assert.equal((await req(admin,ap,'PATCH',{status:'blocked',reason:'Проверка'})).status,200);
   assert.equal((await req(user,p)).status,403);assert.equal((await req(user,p+'/stream')).status,403);assert.equal((await req(user,p+'/poster')).status,403);
   assert.equal((await req(user,p+'/comments','POST',{body:'test'})).status,403);assert.equal((await req(user,p+'/reaction','POST',{value:1})).status,403);
   assert.ok(!(await req(user,'/api/videos')).value.videos.some(v=>v.id===videoId));
   assert.equal((await req(admin,p+'/stream')).status,200);
   assert.equal((await req(user,'/api/my/videos')).value.videos[0].reason,'Проверка');
   assert.equal((await req(admin,ap,'PATCH',{status:'public'})).status,200);assert.equal((await req(guest,p)).status,200);
  });
  await t.test('Restart preserves uploads, comments and sessions',async()=>{
   await shutdown();await boot();
   assert.equal((await req(user,'/api/me')).value.user.role,'user');
   assert.equal((await req(guest,'/api/videos/'+videoId)).value.comments.length,1);
   assert.equal((await req(guest,'/api/videos/'+videoId+'/stream')).status,200);
  });
 }finally{await shutdown();rmSync(data,{recursive:true,force:true});}
});
