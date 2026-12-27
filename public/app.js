const $=s=>document.querySelector(s), main=$('#main'), modal=$('#modal');
const statuses={public:'Открыто',members:'Только пользователи',blocked:'Заблокировано'};
const icons={
 play:'<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
 upload:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5"/></svg>',
 like:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M7 10v10H3V10zm0 0 5-7 2 1v6h6l1 2-2 8H7"/></svg>',
 dislike:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M7 14V4H3v10zm0 0 5 7 2-1v-6h6l1-2-2-8H7"/></svg>',
};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const url=id=>'/api/videos/'+encodeURIComponent(id);
const fmt=n=>Number(n||0).toLocaleString('ru-RU');
const dur=n=>{const s=Math.floor(n||0);return s>=3600?Math.floor(s/3600)+':'+String(Math.floor(s/60)%60).padStart(2,'0')+':'+String(s%60).padStart(2,'0'):Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};
const date=s=>{const d=new Date(s?.replace(' ','T')+'Z');return Number.isFinite(d.getTime())?d.toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric'}):'';};
const avatar=name=>'<span class="avatar" aria-hidden="true">'+esc(String(name||'?').slice(0,1).toUpperCase())+'</span>';
let user=null,csrf=null,query='',renderSerial=0,currentVideo=null,commentCount=0,toastTimer,uploadPoster=null,uploadDuration=0,previewSeq=0;
async function api(path,options={}){
 const method=options.method||'GET',headers={...options.headers};
 if(options.body&&!(options.body instanceof FormData)){headers['Content-Type']='application/json';options={...options,body:JSON.stringify(options.body)};}
 if(csrf&&method!=='GET')headers['X-CSRF-Token']=csrf;
 const response=await fetch('/api'+path,{...options,headers});let result;
 try{result=await response.json();}catch{result={error:'Не удалось получить ответ сервера.'};}
 if(!response.ok){const e=new Error(result.error||'Ошибка запроса.');e.status=response.status;throw e;}return result;
}
function toast(message){const el=$('#toast');el.textContent=message;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,3200);}
function activeRoute(){const hash=location.hash.slice(1);return hash.startsWith('watch/')?'watch':hash==='my'?'my':hash==='admin'?'admin':'home';}
function header(){
 const route=activeRoute();
 $('#nav').innerHTML='<a href="#" class="'+(route==='home'?'active':'')+'"'+(route==='home'?' aria-current="page"':'')+'>Каталог</a>'+(user?'<a href="#my" class="'+(route==='my'?'active':'')+'">Мои видео</a>':'')+(user?.role==='admin'?'<a href="#admin" class="'+(route==='admin'?'active':'')+'">Модерация</a>':'');
 $('#account').innerHTML=user?'<button class="btn primary" data-action="upload">'+icons.upload+' Загрузить</button>'+avatar(user.name)+'<span class="account-name">'+esc(user.name)+'</span><button class="btn ghost" data-action="logout">Выйти</button>':'<button class="btn primary" data-action="login">Войти</button>';
}
function setSession(s){user=s.user;csrf=s.csrf;header();}
function navigate(hash){if(location.hash===hash||hash==='#'&&location.hash==='')render();else location.hash=hash;}
function empty(title,body,button=''){return '<div class="empty"><h2>'+esc(title)+'</h2><p>'+esc(body)+'</p>'+button+'</div>';}
function cover(v,{blocked=false}={}){return '<div class="cover">'+(v.poster&&!blocked?'<img src="'+esc(v.poster)+'" alt="" loading="lazy">':'<div class="cover-placeholder">'+icons.play+'</div>')+(v.duration?'<span class="duration">'+dur(v.duration)+'</span>':'')+'<span class="cover-play">'+icons.play+'</span></div>';}
function card(v,{own=false}={}){
 const inner=cover(v,{blocked:own&&v.status==='blocked'&&user?.role!=='admin'})+'<div class="video-meta">'+avatar(v.author)+'<div><h3 class="video-title">'+esc(v.title)+'</h3><div class="byline">'+esc(v.author)+'</div><div class="byline meta-line"><span>'+fmt(v.views)+' просмотров</span></div></div></div>'+(own?'<span class="status '+v.status+'">'+statuses[v.status]+'</span>'+(v.reason?'<p class="reason">'+esc(v.reason)+'</p>':''):'');
 return own&&v.status==='blocked'&&user?.role!=='admin'?'<article class="video-card">'+inner+'</article>':'<a class="video-card" href="#watch/'+encodeURIComponent(v.id)+'">'+inner+'</a>';
}
function featured(v){return '<section class="hero"><div class="hero-copy"><h2>'+esc(v.title)+'</h2><p>'+esc(v.description)+'</p><a class="btn primary" href="#watch/'+encodeURIComponent(v.id)+'">'+icons.play+' Смотреть видео</a></div><a class="hero-media" href="#watch/'+encodeURIComponent(v.id)+'" aria-label="Смотреть '+esc(v.title)+'">'+(v.poster?'<img src="'+esc(v.poster)+'" alt="" fetchpriority="high">':'<div class="cover-placeholder">'+icons.play+'</div>')+(v.duration?'<span class="duration">'+dur(v.duration)+'</span>':'')+'</a></section>';}
async function home(serial){
 const params=new URLSearchParams({q:query});const {videos}=await api('/videos?'+params);if(serial!==renderSerial)return;
 const featuredVideo=!query&&videos[0];
 main.innerHTML='<div class="section-heading"><div><h1>'+ (query?'Результаты поиска':'Смотреть')+'</h1><p class="sub">'+(query?'По запросу «'+esc(query)+'»':'Видео, опубликованные в FRAME')+'</p></div><span class="sub">'+fmt(videos.length)+' видео</span></div>'+
 (featuredVideo?featured(featuredVideo):'')+
 (videos.length?'<div class="grid">'+videos.map(v=>card(v)).join('')+'</div>':(query?empty('Видео не найдены','Попробуйте другой запрос.','<button class="btn" data-action="reset-search">Показать все видео</button>'):empty('Пока нет видео','Загрузите первый ролик в FRAME.','<button class="btn primary" data-action="upload">'+icons.upload+' Загрузить видео</button>')));
}
function comment(c){return '<article class="comment">'+avatar(c.author)+'<div><strong>'+esc(c.author)+'</strong><small>'+esc(date(c.createdAt))+'</small><p>'+esc(c.body)+'</p></div></article>';}
function reactionUI(v){return '<button class="btn reaction '+(v.myReaction===1?'active':'')+'" data-reaction="1" aria-pressed="'+(v.myReaction===1)+'" aria-label="Нравится">'+icons.like+' <span>'+fmt(v.likes)+'</span></button><button class="btn reaction '+(v.myReaction===-1?'active':'')+'" data-reaction="-1" aria-pressed="'+(v.myReaction===-1)+'" aria-label="Не нравится">'+icons.dislike+' <span>'+fmt(v.dislikes)+'</span></button>';}
async function watch(serial,id){
 const {video:v,comments}=await api('/videos/'+encodeURIComponent(id));if(serial!==renderSerial)return;
 currentVideo=v;commentCount=v.commentCount;
 main.innerHTML='<a href="#" class="back">← Каталог</a><div class="watch-layout"><section><video id="player" class="player" controls playsinline preload="metadata" '+(v.poster?'poster="'+esc(v.poster)+'" ':'')+'src="'+url(v.id)+'/stream"></video><h1 class="watch-title">'+esc(v.title)+'</h1><div class="watch-actions"><div class="author-box">'+avatar(v.author)+'<div><b>'+esc(v.author)+'</b><small>'+esc(date(v.createdAt))+'</small></div></div><div class="reaction-group" id="reactions">'+reactionUI(v)+'</div></div><div class="description"><div class="metadata"><span id="viewCount">'+fmt(v.views)+'</span> просмотров'+(v.status!=='public'?' · '+esc(statuses[v.status]):'')+'</div>'+esc(v.description||'Без описания')+'</div><section class="comments-section"><h2>Комментарии <span id="commentCount" class="sub">'+fmt(commentCount)+'</span></h2>'+
 (user?'<form class="comment-form" id="commentForm"><label for="commentBody" class="visually-hidden">Комментарий</label><textarea id="commentBody" maxlength="1000" required placeholder="Напишите комментарий"></textarea><p class="form-error" id="commentError"></p><button class="btn primary" type="submit">Отправить</button></form>':'<p class="sub">Чтобы оставить комментарий, <button class="btn small-btn" data-action="login">войдите</button></p>')+
 '<div id="comments">'+(comments.length?comments.map(comment).join(''):'<p class="sub" id="noComments">Комментариев пока нет.</p>')+'</div></section></section><aside class="related"><h2>Другие видео</h2><div class="related-list" id="relatedList"></div></aside></div>';
 const player=$('#player');player.addEventListener('play',async()=>{try{const r=await api('/videos/'+encodeURIComponent(v.id)+'/view',{method:'POST'});if(serial===renderSerial&&$('#viewCount'))$('#viewCount').textContent=fmt(r.views);}catch(e){if(serial===renderSerial)toast(e.message);}},{once:true});
 player.addEventListener('error',()=>{if(serial===renderSerial)toast('Не удалось воспроизвести видео. Проверьте формат или доступ.');});
 $('#commentForm')?.addEventListener('submit',async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;$('#commentError').textContent='';try{const {comment:c}=await api('/videos/'+encodeURIComponent(v.id)+'/comments',{method:'POST',body:{body:$('#commentBody').value}});if(serial!==renderSerial)return;$('#noComments')?.remove();$('#comments').insertAdjacentHTML('afterbegin',comment(c));$('#commentBody').value='';$('#commentCount').textContent=fmt(++commentCount);}catch(error){if(serial===renderSerial)$('#commentError').textContent=error.message;}finally{button.disabled=false;}});
 try{const r=await api('/videos');if(serial===renderSerial){const related=r.videos.filter(x=>x.id!==v.id).slice(0,6);if(related.length)$('#relatedList').innerHTML=related.map(x=>card(x)).join('');else{$('.related').remove();$('.watch-layout').classList.add('single');}}}catch{}
}
async function my(serial){
 if(!user){main.innerHTML=empty('Мои видео','Войдите, чтобы управлять своими загрузками.','<button class="btn primary" data-action="login">Войти</button>');return;}
 const {videos}=await api('/my/videos');if(serial!==renderSerial)return;
 main.innerHTML='<div class="section-heading"><div><h1>Мои видео</h1><p class="sub">Ваши ролики и их текущий статус</p></div><button class="btn primary" data-action="upload">'+icons.upload+' Загрузить</button></div>'+(videos.length?'<div class="grid my-grid">'+videos.map(v=>card(v,{own:true})).join('')+'</div>':empty('У вас пока нет видео','Загрузите первый ролик в MP4 или WebM.','<button class="btn primary" data-action="upload">Загрузить видео</button>'));
}
async function adminPage(serial){
 if(user?.role!=='admin'){main.innerHTML=empty('Доступ ограничен','Этот раздел доступен только администратору.');return;}
 const {videos}=await api('/admin/videos');if(serial!==renderSerial)return;
 main.innerHTML='<div class="section-heading"><div><h1>Модерация</h1><p class="sub">Список всех видео и управление доступом</p></div><span class="sub">'+fmt(videos.length)+' видео</span></div><div class="admin-list">'+videos.map(v=>'<article class="admin-row"><a href="#watch/'+encodeURIComponent(v.id)+'">'+cover(v)+'</a><div><h3><a href="#watch/'+encodeURIComponent(v.id)+'">'+esc(v.title)+'</a></h3><p class="sub">'+esc(v.author)+' · '+fmt(v.views)+' просмотров</p><div class="admin-info"><span class="status '+v.status+'">'+statuses[v.status]+'</span><span class="sub">'+fmt(v.likes)+' лайков · '+fmt(v.commentCount)+' комм.</span></div>'+(v.reason?'<p class="reason">'+esc(v.reason)+'</p>':'')+'</div><form class="admin-form" data-id="'+esc(v.id)+'"><label>Ограничение<select name="status">'+Object.entries(statuses).map(([k,s])=>'<option value="'+k+'" '+(v.status===k?'selected':'')+'>'+s+'</option>').join('')+'</select></label><label>Причина (необязательно)<input class="field" name="reason" maxlength="300" value="'+esc(v.reason)+'" placeholder="Например, проверка содержания"></label><button class="btn primary small-btn">Сохранить</button></form></article>').join('')+'</div>';
 if(!videos.length)main.querySelector('.admin-list').innerHTML=empty('Пока нет видео','Здесь появятся опубликованные ролики.');
 main.querySelectorAll('.admin-form').forEach(f=>f.addEventListener('submit',async e=>{e.preventDefault();const b=f.querySelector('button');b.disabled=true;const data=new FormData(f);try{await api('/admin/videos/'+encodeURIComponent(f.dataset.id),{method:'PATCH',body:Object.fromEntries(data)});toast('Ограничение сохранено.');render();}catch(error){toast(error.message);}finally{b.disabled=false;}}));
}
async function render(){
 const serial=++renderSerial;currentVideo=null;header();main.innerHTML='<div class="loading">Загрузка…</div>';
 const route=activeRoute();
 try{if(route==='watch')await watch(serial,decodeURIComponent(location.hash.slice(7)));else if(route==='my')await my(serial);else if(route==='admin')await adminPage(serial);else await home(serial);}
 catch(error){if(serial===renderSerial)main.innerHTML=empty('Не удалось открыть раздел',error.message,error.status===401?'<button class="btn primary" data-action="login">Войти</button>':'<a class="btn" href="#">Вернуться в каталог</a>');}
}
function showModal(html){modal.innerHTML=html;if(!modal.open)modal.showModal();}
function dialogHead(title){return '<div class="dialog-head"><h2 id="modalTitle">'+title+'</h2><button class="close" type="button" data-action="close" aria-label="Закрыть">×</button></div>';}
function authModal(mode='login'){
 const register=mode==='register';
 showModal(dialogHead(register?'Создать аккаунт':'Войти в FRAME')+'<div class="tabs"><button class="tab '+(!register?'active':'')+'" data-action="login">Вход</button><button class="tab '+(register?'active':'')+'" data-action="register">Регистрация</button></div><form class="modal-form" id="authForm">'+(register?'<div class="form-field"><label for="name">Имя</label><input class="field" id="name" name="name" minlength="2" maxlength="40" required autocomplete="nickname"></div>':'')+'<div class="form-field"><label for="email">Электронная почта</label><input class="field" id="email" name="email" type="email" required maxlength="254" autocomplete="email"></div><div class="form-field"><label for="password">Пароль</label><input class="field" id="password" name="password" type="password" minlength="'+(register?8:1)+'" maxlength="128" required autocomplete="'+(register?'new-password':'current-password')+'">'+(register?'<span class="field-hint">Не менее 8 символов.</span>':'')+'</div><p class="form-error" role="alert"></p><button type="submit" class="btn primary">'+(register?'Зарегистрироваться':'Войти')+'</button></form>'+(!register?'<div class="quick-login"><span>Быстрый вход</span><div class="quick-buttons"><button type="button" class="btn small-btn" data-quick-login="user">Пользователь</button><button type="button" class="btn small-btn" data-quick-login="admin">Администратор</button></div></div>':''));
 $('#authForm').addEventListener('submit',async e=>{e.preventDefault();const form=e.target,b=form.querySelector('button');b.disabled=true;try{const r=await api(register?'/register':'/login',{method:'POST',body:Object.fromEntries(new FormData(form))});setSession(r);modal.close();toast('Вы вошли в FRAME.');render();}catch(error){form.querySelector('.form-error').textContent=error.message;}finally{b.disabled=false;}});
}
function capture(file){
 return new Promise((resolve,reject)=>{
  const v=document.createElement('video');v.muted=true;v.preload='metadata';v.playsInline=true;const blob=URL.createObjectURL(file);let ended=false;
  function finish(ok,value){if(ended)return;ended=true;clearTimeout(timer);v.removeAttribute('src');v.load();URL.revokeObjectURL(blob);ok?resolve(value):reject(new Error(value));}
  const timer=setTimeout(()=>finish(false,'Не удалось получить сведения о видео.'),8000);
  v.onerror=()=>finish(false,'Браузер не поддерживает кодек или файл повреждён.');
  v.onloadedmetadata=()=>{if(!Number.isFinite(v.duration)||v.duration<=0||!v.videoWidth)return finish(false,'Недопустимый видеофайл.');v.currentTime=Math.min(v.duration/4,1.5);};
  v.onseeked=()=>{const canvas=document.createElement('canvas'),scale=Math.min(1,768/v.videoWidth);canvas.width=Math.max(1,Math.round(v.videoWidth*scale));canvas.height=Math.max(1,Math.round(v.videoHeight*scale));canvas.getContext('2d').drawImage(v,0,0,canvas.width,canvas.height);const duration=v.duration;canvas.toBlob(poster=>finish(true,{poster,duration}),'image/jpeg',.84);};
  v.src=blob;
 });
}
function uploadModal(){
 if(!user){authModal();return;}
 uploadPoster=null;uploadDuration=0;previewSeq++;
 showModal(dialogHead('Загрузить видео')+'<form class="modal-form" id="uploadForm"><div class="form-field"><label for="videoFile">Видеофайл</label><div class="upload-box"><span>MP4 или WebM · до 120 МБ</span><input id="videoFile" type="file" accept=".mp4,.webm,video/mp4,video/webm" required><span id="fileStatus" class="field-hint">Выберите файл с устройства</span><img id="uploadPreview" class="upload-preview" alt="Предпросмотр обложки" hidden></div></div><div class="form-field"><label for="videoTitle">Название</label><input id="videoTitle" class="field" name="title" minlength="2" maxlength="100" required></div><div class="form-field"><label for="videoDescription">Описание</label><textarea id="videoDescription" name="description" maxlength="2000" placeholder="О чём это видео?"></textarea></div><p class="form-error" role="alert"></p><progress id="uploadProgress" max="100" value="0" hidden></progress><button id="uploadSubmit" type="submit" class="btn primary" disabled>Опубликовать видео</button></form>');
 const fileInput=$('#videoFile'),submit=$('#uploadSubmit'),preview=$('#uploadPreview'),status=$('#fileStatus');let previewUrl=null;
 fileInput.addEventListener('change',async()=>{const seq=++previewSeq;uploadPoster=null;uploadDuration=0;submit.disabled=true;preview.hidden=true;if(previewUrl)URL.revokeObjectURL(previewUrl);const file=fileInput.files[0];if(!file)return;
  if(file.size>120*1024*1024||! /\.(mp4|webm)$/i.test(file.name)){status.textContent='Выберите MP4 или WebM размером до 120 МБ.';return;}
  status.textContent='Подготовка обложки…';if(!$('#videoTitle').value)$('#videoTitle').value=file.name.replace(/\.[^.]+$/,'').slice(0,100);
  try{const info=await capture(file);if(seq!==previewSeq||!modal.open)return;uploadPoster=info.poster;uploadDuration=info.duration;if(uploadPoster){previewUrl=URL.createObjectURL(uploadPoster);preview.src=previewUrl;preview.hidden=false;}status.textContent=dur(info.duration)+' · '+(file.size/1048576).toFixed(1)+' МБ';submit.disabled=false;}catch(error){if(seq===previewSeq)status.textContent=error.message;}
 });
 modal.addEventListener('close',()=>{if(previewUrl)URL.revokeObjectURL(previewUrl);previewSeq++;},{once:true});
 $('#uploadForm').addEventListener('submit',e=>{e.preventDefault();const form=e.target,file=fileInput.files[0];if(!file||!uploadDuration)return;
  const fd=new FormData(form);fd.append('video',file);fd.append('duration',String(uploadDuration));if(uploadPoster)fd.append('poster',uploadPoster,'cover.jpg');
  submit.disabled=true;fileInput.disabled=true;form.querySelector('.form-error').textContent='';const progress=$('#uploadProgress');progress.hidden=false;
  const xhr=new XMLHttpRequest();xhr.open('POST','/api/videos');xhr.setRequestHeader('X-CSRF-Token',csrf);xhr.upload.onprogress=ev=>{if(ev.lengthComputable){progress.value=Math.round(ev.loaded/ev.total*100);submit.textContent='Загрузка '+progress.value+'%';}};
  function failed(msg){form.querySelector('.form-error').textContent=msg;submit.disabled=false;fileInput.disabled=false;submit.textContent='Опубликовать видео';progress.hidden=true;}
  xhr.onload=()=>{let r;try{r=JSON.parse(xhr.responseText);}catch{return failed('Не удалось обработать ответ.');}if(xhr.status===201){modal.close();toast('Видео опубликовано.');navigate('#watch/'+encodeURIComponent(r.video.id));}else failed(r.error||'Не удалось загрузить видео.');};xhr.onerror=()=>failed('Нет соединения с сервером.');xhr.send(fd);
 });
}
document.addEventListener('click',async e=>{
 const target=e.target.closest('button');if(!target)return;
 if(target.dataset.quickLogin){$('#email').value=target.dataset.quickLogin==='admin'?'admin@frame.local':'demo@frame.local';$('#password').value=target.dataset.quickLogin==='admin'?'FrameAdmin2026!':'FrameDemo2026!';return;}
 if(target.dataset.reaction&&currentVideo){if(!user){authModal();return;}const id=currentVideo.id;target.disabled=true;try{const {video:v}=await api('/videos/'+encodeURIComponent(id)+'/reaction',{method:'POST',body:{value:Number(target.dataset.reaction)}});if(currentVideo?.id===id){currentVideo=v;$('#reactions').innerHTML=reactionUI(v);}}catch(error){toast(error.message);}finally{target.disabled=false;}return;}
 switch(target.dataset.action){
  case 'login':authModal();break;case 'register':authModal('register');break;case 'upload':uploadModal();break;
  case 'close':modal.close();break;
  case 'logout':try{await api('/logout',{method:'POST'});setSession({user:null,csrf:null});toast('Вы вышли из аккаунта.');navigate('#');}catch(error){toast(error.message);}break;
  case 'reset-search':query='';$('#searchInput').value='';render();break;
 }
});
document.addEventListener('click',e=>{const a=e.target.closest('a[href="#"]');if(a){query='';$('#searchInput').value='';if(!location.hash||location.hash==='#'){e.preventDefault();render();}}});
$('#searchForm').addEventListener('submit',e=>{e.preventDefault();query=$('#searchInput').value.trim();navigate('#');});
window.addEventListener('hashchange',()=>{window.scrollTo(0,0);render();});
try{setSession(await api('/me'));}catch(error){toast(error.message);}
render();
