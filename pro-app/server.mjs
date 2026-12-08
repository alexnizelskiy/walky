import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {coreApi} from './core-api.mjs';
import {referralStore} from './referrals.mjs';
import {accountStore} from './account.mjs';
import {supportApi} from './support.mjs';
import {jobs,services,distance} from './domain.mjs';

const db = new DatabaseSync(process.env.WALKY_DB || fileURLToPath(new URL('./walky.sqlite',import.meta.url)));
db.exec(`
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS workers (id TEXT PRIMARY KEY, name TEXT DEFAULT '', payment TEXT DEFAULT '');
  CREATE TABLE IF NOT EXISTS assignments (
    id INTEGER PRIMARY KEY, worker TEXT NOT NULL, status TEXT NOT NULL,
    started INTEGER, finished INTEGER, points TEXT DEFAULT '[]', meters REAL DEFAULT 0,
    report TEXT, token TEXT UNIQUE
  );
  CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, worker TEXT, topic TEXT, body TEXT, created INTEGER);
`);
const update = (sql,...params)=>db.prepare(sql).run(...params);
const one = (sql,...params)=>db.prepare(sql).get(...params);
const all = (sql,...params)=>db.prepare(sql).all(...params);
const fail = (status,message)=>Object.assign(new Error(message),{status});
async function body(req,limit=16384) {
  let data='';
  for await (const chunk of req) {
    data+=chunk;
    if(data.length>limit) throw fail(413,'Слишком большой запрос');
  }
  try {return JSON.parse(data || '{}');} catch {throw fail(400,'Некорректный запрос');}
}
function json(res,value,status=200) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
}
const integrated=coreApi({json,body,fail});
const referrals=referralStore({db,one,all,update,fail});
const account=accountStore({db,one,all,update,json,body,fail});
const support=supportApi({db,one,all,update,json,body,fail,account});
function listing(worker) {
  return jobs.flatMap(job=>{
    const row=one('SELECT * FROM assignments WHERE id=?',job.id);
    if(!row) return [{...job,status:'open'}];
    if(row.worker!==worker) return [];
    return [{...job,...row,points:JSON.parse(row.points),report:JSON.parse(row.report)}];
  });
}
async function api(req,res,path) {
  if(path==='/api/map-config'&&req.method==='GET')return json(res,{tilesKey:process.env.WALKY_2GIS_TILES_KEY||''});
  if(integrated)return integrated(req,res,path);
  const reportMatch=path.match(/^\/api\/reports\/([\w-]+)$/);
  if(reportMatch && req.method==='GET'){
    const row=one('SELECT * FROM assignments WHERE token=?',reportMatch[1]);
    if(!row) throw fail(404,'Отчёт не найден');
    const {pet,title,type}=jobs.find(j=>j.id===row.id);
    return json(res,{pet,title,type,started:row.started,finished:row.finished,meters:row.meters,points:JSON.parse(row.points),report:JSON.parse(row.report)});
  }
  if(path.startsWith('/api/support/admin/'))return support(req,res,path);
  const newsImage=path.match(/^\/api\/news\/(\d+)\/image$/);
  if(newsImage&&req.method==='GET')return account.newsImage(res,Number(newsImage[1]));
  if(path==='/api/news'&&req.method==='GET')return json(res,{posts:account.newsList()});
  let worker=req.headers.cookie?.match(/(?:^|; )walky=([a-f0-9-]{36})(?:;|$)/)?.[1];
  if(!worker || !one('SELECT id FROM workers WHERE id=?',worker)){
    worker=randomUUID();
    update('INSERT INTO workers(id) VALUES(?)',worker);
    res.setHeader('Set-Cookie',`walky=${worker}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`);
  }
  if(path.startsWith('/api/support/'))return support(req,res,path,worker);
  if(req.method==='GET' && path==='/api/notifications')return json(res,{items:account.notifications(worker)});
  if(req.method==='GET' && path==='/api/referrals')return json(res,referrals.state(worker));
  if(req.method==='GET' && path==='/api/state'){
    const profile=one('SELECT name,payment FROM workers WHERE id=?',worker);
    return json(res,{jobs:listing(worker),profile,account:account.publicState(worker),unread:account.notifications(worker).filter(item=>item.unread).length,messages:all('SELECT topic,body,created FROM messages WHERE worker=? ORDER BY id DESC',worker)});
  }
  if(req.method!=='POST' || (req.headers.origin && new URL(req.headers.origin).host!==req.headers.host)) throw fail(405,'Действие недоступно');
  if(path==='/api/referrals/claim')return json(res,{claimed:referrals.claim(worker)});
  if(path==='/api/account/receipt')return account.addReceipt(req,res,worker);
  const data=await body(req);
  if(path==='/api/notifications')return json(res,{items:account.updateNotifications(worker,data)});
  if(path==='/api/profile'){
    const name=String(data.name??'').trim();
    const fields=[['inn',12],['bic',9],['account',20],['correspondent',20]];
    const bank=String(data.bank??'').trim();
    if(name.length<3 || name.length>100 || !data.npd || !bank || bank.length>100 || fields.some(([key,len])=>!new RegExp(`^\\d{${len}}$`).test(data[key]))) throw fail(400,'Заполните все поля тестовыми данными');
    db.exec('BEGIN');
    try{
      referrals.register(worker,String(data.referral??'').trim().toUpperCase());
      update('UPDATE workers SET name=?,payment=? WHERE id=?',name,'•••• '+String(data.account).slice(-4),worker);
      account.saveDetails(worker,{bic:String(data.bic),bank,correspondent:String(data.correspondent)});
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return json(res,{ok:true});
  }
  if(path==='/api/messages'){
    const message=String(data.message??'').trim();
    if(!['Поддержка','Обращение по заказу'].includes(data.topic) || !message || message.length>2000) throw fail(400,'Введите сообщение до 2000 символов');
    update('INSERT INTO messages(worker,topic,body,created) VALUES(?,?,?,?)',worker,data.topic,message,Date.now());
    return json(res,{ok:true});
  }
  const match=path.match(/^\/api\/jobs\/(\d+)\/(reserve|cancel|start|point|finish)$/);
  const job=jobs.find(j=>j.id===Number(match?.[1]));
  if(!job) throw fail(404,'Задание не найдено');
  const row=one('SELECT * FROM assignments WHERE id=?',job.id);
  const action=match[2];
  if(action==='reserve'){
    if(!one('SELECT payment FROM workers WHERE id=?',worker).payment) throw fail(403,'Сначала заполните анкету исполнителя');
    if(row?.worker===worker && row.status==='reserved') return json(res,{ok:true});
    if(row) throw fail(409,'Задание уже забронировано');
    update("INSERT INTO assignments(id,worker,status) VALUES(?,?,'reserved')",job.id,worker);
  } else {
    if(row?.worker!==worker) throw fail(404,'Задание не найдено');
    if(action==='cancel' && row.status==='reserved') update('DELETE FROM assignments WHERE id=?',job.id);
    else if(action==='start' && row.status==='reserved'){
      if(one("SELECT id FROM assignments WHERE worker=? AND status='active'",worker)) throw fail(409,'Сначала завершите текущее задание');
      update("UPDATE assignments SET status='active',started=? WHERE id=?",Date.now(),job.id);
    } else if(action==='point' && row.status==='active' && job.type==='walk'){
      const {lat,lng,accuracy}=data;
      if(!Number.isFinite(lat) || Math.abs(lat)>90 || !Number.isFinite(lng) || Math.abs(lng)>180 || !Number.isFinite(accuracy) || accuracy<0 || accuracy>50) return json(res,{accepted:false});
      const points=JSON.parse(row.points);
      const time=Date.now();
      const last=points.at(-1);
      const delta=last?distance(last,{lat,lng}):0;
      const gap=last?time-last.time:0;
      if(last && (gap<1000 || (gap<60000 && (delta<Math.max(8,accuracy/2) || delta>gap*0.006)))) return json(res,{accepted:false});
      const segment=!!last && gap>=60000;
      points.push({lat,lng,time,segment});
      update('UPDATE assignments SET points=?,meters=? WHERE id=?',JSON.stringify(points),row.meters+(segment?0:delta),job.id);
      return json(res,{accepted:true,points,meters:row.meters+(segment?0:delta)});
    } else if(action==='finish' && row.status==='done') return json(res,{ok:true,token:row.token});
    else if(action==='finish' && row.status==='active'){
      const checks=services[job.type].checks.map((_,i)=>data.checks?.[i]);
      if(checks.some(v=>!['yes','no','na'].includes(v))) throw fail(400,'Отметьте каждый пункт ухода');
      const report={checks,note:String(data.note??'').trim().slice(0,2000)};
      const token=randomUUID();
      update("UPDATE assignments SET status='done',finished=?,report=?,token=? WHERE id=?",Date.now(),JSON.stringify(report),token,job.id);
      return json(res,{ok:true,token});
    } else throw fail(409,'Действие недоступно на этом этапе');
  }
  return json(res,{ok:true});
}
const files={'/gps-queue.js':'gps-queue.js','/rostov-walking.json':'rostov-walking.json','/trip.js':'trip.js','/academy.js':'academy.js','/preferences.js':'preferences.js','/profile.js':'profile.js','/news-cover.png':'news-cover.png','/offer.html':'offer.html','/wallet-empty.png':'wallet-empty.png','/payout-info.png':'payout-info.png','/offer-art.png':'offer-art.png','/chats-empty.png':'chats-empty.png','/support-admin':'support-admin.html','/support-admin.js':'support-admin.js','/support-ui.js':'support-ui.js','/tasks-empty.png':'tasks-empty.png','/walky-logo.svg':'walky-logo.svg','/walky-icon.png':'walky-icon.png','/sheet.js':'sheet.js','/icons.js':'icons.js','/rostov-map.json':'rostov-map.json','/service-walk.png':'service-walk.png','/service-stay.png':'service-stay.png','/':'index.html','/app.js':'app.js','/map.js':'map.js','/style.css':'style.css','/manifest.webmanifest':'manifest.webmanifest','/icon.svg':'icon.svg','/domain.mjs':'../domain.mjs'};
const mime={json:'application/json',png:'image/png',html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',webmanifest:'application/manifest+json',svg:'image/svg+xml'};
http.createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname;
    if(path.startsWith('/api/')) return await api(req,res,path);
    const file=files[path] || (/^\/report\/[\w-]+$/.test(path)?'index.html':null);
    if(!file || req.method!=='GET') throw fail(404,'Страница не найдена');
    const content=await readFile(new URL('./public/'+file,import.meta.url));
    res.writeHead(200,{'Content-Type':mime[file.split('.').at(-1)],'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
    res.end(content);
  } catch(error){
    if(!error.status) console.error(error);
    json(res,{error:error.status?error.message:'Ошибка сервера'},error.status||500);
  }
}).listen(Number(process.env.PORT||4173),process.env.HOST||'127.0.0.1');
