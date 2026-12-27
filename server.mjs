import express from 'express';
import multer from 'multer';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync, existsSync, renameSync, unlinkSync, openSync, readSync, closeSync } from 'node:fs';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=dirname(fileURLToPath(import.meta.url));
const data=resolve(process.env.FRAME_DATA_DIR || join(root,'data'));
const uploads=join(data,'uploads'), temp=join(data,'tmp');
for(const dir of [data,uploads,temp]) mkdirSync(dir,{recursive:true});
const db=new DatabaseSync(join(data,'frame.sqlite'));
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('user','admin')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS videos(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL, description TEXT NOT NULL, filename TEXT NOT NULL, poster TEXT, mime TEXT NOT NULL, duration REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'public' CHECK(status IN('public','members','blocked')), reason TEXT NOT NULL DEFAULT '', views INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS reactions(video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, value INTEGER NOT NULL CHECK(value IN(-1,1)), PRIMARY KEY(video_id,user_id));
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY, video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
`);
db.function('fold',{deterministic:true},value=>String(value??'').toLocaleLowerCase('ru-RU'));
const get=(sql,...args)=>db.prepare(sql).get(...args);
const all=(sql,...args)=>db.prepare(sql).all(...args);
const run=(sql,...args)=>db.prepare(sql).run(...args);
const hash=(text)=>createHash('sha256').update(text).digest('hex');
function passwordHash(p){const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(p,salt,64).toString('hex');}
function verifyPassword(p,stored){try{const [salt,digest]=stored.split(':');return timingSafeEqual(Buffer.from(digest,'hex'),scryptSync(p,salt,64));}catch{return false;}}
function seedUser(name,email,pwd,role){if(!get('SELECT id FROM users WHERE email=?',email))run('INSERT INTO users(name,email,password,role) VALUES(?,?,?,?)',name,email,passwordHash(pwd),role);return get('SELECT id FROM users WHERE email=?',email).id;}
seedUser('Администратор','admin@frame.local',process.env.FRAME_ADMIN_PASSWORD||'FrameAdmin2026!','admin');
seedUser('Frame Studio','demo@frame.local','FrameDemo2026!','user');
// Upgrade existing storage while keeping user uploads and related records.
db.exec("BEGIN; DELETE FROM videos WHERE filename LIKE 'demo/%';");
try {
 if(all('PRAGMA table_info(videos)').some(c=>c.name==='category'))db.exec('ALTER TABLE videos DROP COLUMN category');
 db.exec('COMMIT');
} catch(error){db.exec('ROLLBACK');throw error;}
run('DELETE FROM sessions WHERE expires<?',Date.now());

const app=express();app.disable('x-powered-by');
const cookie='frame_session', lifetime=7*24*60*60*1000;
const cookieOpts={httpOnly:true,sameSite:'lax',secure:process.env.FRAME_SECURE_COOKIE==='1',path:'/'};
app.use((req,res,next)=>{
 res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});
 if(req.path.startsWith('/api/'))res.set('Cache-Control','no-store');
 if(!['GET','HEAD','OPTIONS'].includes(req.method)){
  const origin=req.get('origin');
  if(req.get('sec-fetch-site')==='cross-site'||(origin&&origin!==req.protocol+'://'+req.get('host')))return res.status(403).json({error:'Запрос с другого сайта запрещён.'});
 }
 next();
});
app.use(express.json({limit:'32kb'}));
app.use((req,res,next)=>{
 const value=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
 if(value&&/^[a-f0-9]{64}$/.test(value)){
  const token=hash(value);
  const ses=get('SELECT s.token,s.csrf,u.id,u.name,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?',token,Date.now());
  if(ses){req.session=ses;req.user={id:ses.id,name:ses.name,email:ses.email,role:ses.role};}
 }
 next();
});
const fail=(res,status,error)=>res.status(status).json({error});
const auth=(req,res,next)=>req.user?next():fail(res,401,'Войдите в аккаунт.');
const admin=(req,res,next)=>req.user?.role==='admin'?next():fail(res,req.user?403:401,'Доступ только администратору.');
const csrf=(req,res,next)=>req.session&&req.get('x-csrf-token')===req.session.csrf?next():fail(res,403,'Сессия устарела. Обновите страницу.');
function signIn(req,res,u){
 if(req.session)run('DELETE FROM sessions WHERE token=?',req.session.token);
 const token=randomBytes(32).toString('hex'), key=randomBytes(24).toString('hex');
 run('INSERT INTO sessions VALUES(?,?,?,?)',hash(token),u.id,key,Date.now()+lifetime);
 res.cookie(cookie,token,{...cookieOpts,maxAge:lifetime});
 return {user:{id:u.id,name:u.name,email:u.email,role:u.role},csrf:key};
}
function str(x,max){return typeof x==='string'?x.trim().slice(0,max+1):'';}
function email(x){return str(x,254).toLowerCase();}
const attempts=new Map();
function limit(req,res,next){
 const k=req.ip, now=Date.now(); let a=attempts.get(k);
 if(!a||a.until<now){a={until:now+60000,count:0};attempts.set(k,a);}
 if(++a.count>30)return fail(res,429,'Слишком много попыток. Подождите минуту.');
 if(attempts.size>5000)for(const [ip,v] of attempts)if(v.until<now)attempts.delete(ip);
 next();
}
app.get('/api/me',(req,res)=>res.json({user:req.user||null,csrf:req.session?.csrf||null}));
app.post('/api/register',limit,(req,res)=>{
 const name=str(req.body?.name,40), mail=email(req.body?.email), pass=req.body?.password;
 if(name.length<2||name.length>40||mail.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)||typeof pass!=='string'||pass.length<8||pass.length>128)return fail(res,400,'Имя: 2–40 символов; корректная почта; пароль: 8–128 символов.');
 if(get('SELECT id FROM users WHERE email=?',mail))return fail(res,409,'Эта почта уже зарегистрирована.');
 const id=run("INSERT INTO users(name,email,password,role) VALUES(?,?,?,'user')",name,mail,passwordHash(pass)).lastInsertRowid;
 res.status(201).json(signIn(req,res,get('SELECT * FROM users WHERE id=?',Number(id))));
});
app.post('/api/login',limit,(req,res)=>{
 const mail=email(req.body?.email), pass=req.body?.password;
 const u=get('SELECT * FROM users WHERE email=?',mail);
 if(!u||typeof pass!=='string'||pass.length>128||!verifyPassword(pass,u.password))return fail(res,401,'Неверная почта или пароль.');
 res.json(signIn(req,res,u));
});
app.post('/api/logout',auth,csrf,(req,res)=>{run('DELETE FROM sessions WHERE token=?',req.session.token);res.clearCookie(cookie,cookieOpts);res.json({ok:true});});

const videoSQL=`SELECT v.*,u.name AS author,
 (SELECT count(*) FROM reactions r WHERE r.video_id=v.id AND r.value=1) AS likes,
 (SELECT count(*) FROM reactions r WHERE r.video_id=v.id AND r.value=-1) AS dislikes,
 (SELECT count(*) FROM comments c WHERE c.video_id=v.id) AS comment_count,
 COALESCE((SELECT value FROM reactions r WHERE r.video_id=v.id AND r.user_id=?),0) AS my_reaction
 FROM videos v JOIN users u ON u.id=v.user_id`;
function video(id,user){return get(videoSQL+' WHERE v.id=?',user?.id||0,id);}
function allowed(v,u){return !!v&&(v.status==='public'||v.status==='members'&&!!u||u?.role==='admin');}
function dto(v,{privateInfo=false}={}){
 return {id:v.id,title:v.title,description:v.description,author:v.author,userId:v.user_id,duration:v.duration,status:v.status,views:v.views,likes:v.likes,dislikes:v.dislikes,commentCount:v.comment_count,myReaction:v.my_reaction,createdAt:v.created_at,poster:v.poster?'/api/videos/'+v.id+'/poster':null,...(privateInfo?{reason:v.reason}:{})};
}
function accessible(req,res,next){const v=video(req.params.id,req.user);if(!v)return fail(res,404,'Видео не найдено.');if(!allowed(v,req.user))return fail(res,v.status==='members'?401:403,v.status==='members'?'Это видео доступно только после входа.':'Видео ограничено администратором.');req.video=v;next();}
app.get('/api/videos',(req,res)=>{
 const q=str(req.query.q,100);
 const where=["(v.status='public' OR (v.status='members' AND ?=1))"],args=[req.user?1:0];
 if(q){where.push('(instr(fold(v.title),fold(?))>0 OR instr(fold(v.description),fold(?))>0 OR instr(fold(u.name),fold(?))>0)');args.push(q,q,q);}
 res.json({videos:all(videoSQL+' WHERE '+where.join(' AND ')+' ORDER BY v.created_at DESC,v.rowid DESC LIMIT 200',req.user?.id||0,...args).map(v=>dto(v))});
});
app.get('/api/my/videos',auth,(req,res)=>res.json({videos:all(videoSQL+' WHERE v.user_id=? ORDER BY v.rowid DESC',req.user.id,req.user.id).map(v=>dto(v,{privateInfo:true}))}));
app.get('/api/admin/videos',admin,(req,res)=>res.json({videos:all(videoSQL+' ORDER BY v.rowid DESC',req.user.id).map(v=>dto(v,{privateInfo:true}))}));
app.get('/api/videos/:id',accessible,(req,res)=>res.json({video:dto(req.video),comments:all('SELECT c.id,c.body,c.created_at AS createdAt,u.name AS author FROM comments c JOIN users u ON u.id=c.user_id WHERE c.video_id=? ORDER BY c.id DESC LIMIT 200',req.video.id)}));
function filePath(name){return join(uploads,name);}
function sendMedia(req,res,poster=false){
 const name=poster?req.video.poster:req.video.filename;if(!name)return fail(res,404,'Обложка не найдена.');
 const file=filePath(name);if(!existsSync(file))return fail(res,404,'Файл не найден.');
 res.set({'Cache-Control':'private, no-store','Content-Type':poster?'image/jpeg':req.video.mime});
 res.sendFile(file,{acceptRanges:true,cacheControl:false,lastModified:false});
}
app.get('/api/videos/:id/stream',accessible,(req,res)=>sendMedia(req,res));
app.get('/api/videos/:id/poster',accessible,(req,res)=>sendMedia(req,res,true));
app.post('/api/videos/:id/view',accessible,(req,res)=>{run('UPDATE videos SET views=views+1 WHERE id=?',req.video.id);res.json({views:req.video.views+1});});
app.post('/api/videos/:id/reaction',auth,csrf,accessible,(req,res)=>{
 const value=req.body?.value;if(![-1,0,1].includes(value))return fail(res,400,'Недопустимая реакция.');
 if(value===0||req.video.my_reaction===value)run('DELETE FROM reactions WHERE video_id=? AND user_id=?',req.video.id,req.user.id);
 else run('INSERT INTO reactions VALUES(?,?,?) ON CONFLICT(video_id,user_id) DO UPDATE SET value=excluded.value',req.video.id,req.user.id,value);
 res.json({video:dto(video(req.video.id,req.user))});
});
app.post('/api/videos/:id/comments',auth,csrf,accessible,(req,res)=>{
 const body=str(req.body?.body,1000);if(!body||body.length>1000)return fail(res,400,'Комментарий должен содержать от 1 до 1000 символов.');
 const id=run('INSERT INTO comments(video_id,user_id,body) VALUES(?,?,?)',req.video.id,req.user.id,body).lastInsertRowid;
 res.status(201).json({comment:get('SELECT c.id,c.body,c.created_at AS createdAt,u.name AS author FROM comments c JOIN users u ON u.id=c.user_id WHERE c.id=?',Number(id))});
});
app.patch('/api/admin/videos/:id',admin,csrf,(req,res)=>{
 const v=video(req.params.id,req.user),status=req.body?.status,reason=str(req.body?.reason,300);
 if(!v)return fail(res,404,'Видео не найдено.');
 if(!['public','members','blocked'].includes(status)||reason.length>300)return fail(res,400,'Недопустимое ограничение или слишком длинная причина.');
 run('UPDATE videos SET status=?,reason=? WHERE id=?',status,status==='public'?'':reason,v.id);
 res.json({video:dto(video(v.id,req.user),{privateInfo:true})});
});

const uploader=multer({dest:temp,limits:{fileSize:120*1024*1024,files:2,fields:5,fieldSize:11000,parts:8}}).fields([{name:'video',maxCount:1},{name:'poster',maxCount:1}]);
function clean(files){for(const f of Object.values(files||{}).flat())try{unlinkSync(f.path);}catch{}}
function bytes(file){const fd=openSync(file,'r'),buf=Buffer.alloc(64);try{const n=readSync(fd,buf,0,buf.length,0);return buf.subarray(0,n);}finally{closeSync(fd);}}
app.post('/api/videos',auth,csrf,(req,res,next)=>uploader(req,res,err=>{if(err){clean(req.files);return fail(res,400,err.code==='LIMIT_FILE_SIZE'?'Файл больше 120 МБ.':'Ошибка загрузки: проверьте файлы и размер.');}next();}),(req,res)=>{
 const f=req.files?.video?.[0],p=req.files?.poster?.[0],title=str(req.body?.title,100),description=str(req.body?.description,2000),duration=Number(req.body?.duration||0);
 const reject=(message)=>{clean(req.files);return fail(res,400,message);};
 if(!f||title.length<2||title.length>100||description.length>2000||!Number.isFinite(duration)||duration<0||duration>86400)return reject('Укажите название (2–100 символов) и видео. Описание — до 2000 символов.');
 const b=bytes(f.path),ext=extname(f.originalname).toLowerCase();
 const isMp4=ext==='.mp4'&&b.length>=12&&b.toString('ascii',4,8)==='ftyp';
 const isWebm=ext==='.webm'&&b.length>=4&&b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
 if(!isMp4&&!isWebm)return reject('Поддерживаются только файлы MP4 или WebM.');
 if(p){const pb=bytes(p.path);if(p.size>2*1024*1024||pb[0]!==255||pb[1]!==216||pb[2]!==255)return reject('Некорректная JPEG-обложка (до 2 МБ).');}
 const id=randomUUID(),filename=id+(isMp4?'.mp4':'.webm'),poster=p?id+'.jpg':null;
 try{
  renameSync(f.path,join(uploads,filename));if(p)renameSync(p.path,join(uploads,poster));
  run('INSERT INTO videos(id,user_id,title,description,filename,poster,mime,duration) VALUES(?,?,?,?,?,?,?,?)',id,req.user.id,title,description,filename,poster,isMp4?'video/mp4':'video/webm',duration);
 }catch(e){for(const name of [filename,poster])if(name)try{unlinkSync(join(uploads,name));}catch{}clean(req.files);throw e;}
 res.status(201).json({video:dto(video(id,req.user))});
});
app.use('/api',(req,res)=>fail(res,404,'Маршрут не найден.'));
app.use(express.static(join(root,'public'),{index:'index.html',maxAge:0}));
app.use((req,res)=>res.status(404).send('Страница не найдена'));
app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err.status===416){res.status(416).end();return;}if(err.status===400||err.status===413)return fail(res,err.status,'Некорректный запрос.');console.error(err);fail(res,500,'Ошибка сервера.');});
const port=Number(process.env.PORT||3000);
app.listen(port,process.env.HOST||'127.0.0.1',()=>console.log('FRAME · http://'+(process.env.HOST||'127.0.0.1')+':'+port));
