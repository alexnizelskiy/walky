import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';

const keyFile=new URL('./.walky-support-key',import.meta.url);
function adminKey(){
  if(process.env.WALKY_SUPPORT_KEY)return process.env.WALKY_SUPPORT_KEY;
  if(process.env.WALKY_DB===':memory:' || (process.env.HOST && process.env.HOST!=='127.0.0.1'))return '';
  try{writeFileSync(keyFile,randomBytes(24).toString('hex')+'\n',{mode:0o600,flag:'wx'});}
  catch(error){if(error.code!=='EEXIST')throw error;}
  return readFileSync(keyFile,'utf8').trim();
}
const digest=value=>createHash('sha256').update(value).digest();
const signatures={
  'image/png':data=>data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),
  'image/jpeg':data=>data.subarray(0,3).equals(Buffer.from('ffd8ff','hex')),
  'image/webp':data=>data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP',
  'application/pdf':data=>data.toString('ascii',0,5)==='%PDF-'
};
export function supportApi({db,one,all,update,json,body,fail,account}){
  const key=adminKey();
  const sessions=new Map();
  let nextLogin=0;
  db.exec(`
    CREATE TABLE IF NOT EXISTS support_threads (
      id INTEGER PRIMARY KEY, worker TEXT NOT NULL, created INTEGER NOT NULL,
      subject TEXT, status TEXT NOT NULL DEFAULT 'open', legacy INTEGER UNIQUE
    );
    CREATE TABLE IF NOT EXISTS support_posts (
      id INTEGER PRIMARY KEY, thread INTEGER NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL,
      created INTEGER NOT NULL, filename TEXT, mime TEXT, attachment BLOB
    );
    CREATE INDEX IF NOT EXISTS support_by_worker ON support_threads(worker);
    CREATE INDEX IF NOT EXISTS support_posts_by_thread ON support_posts(thread,id);
    BEGIN;
    INSERT OR IGNORE INTO support_threads(worker,created,subject,legacy)
      SELECT worker,created,CASE WHEN topic='Обращение по заказу' THEN topic END,id FROM messages;
    INSERT INTO support_posts(thread,author,body,created)
      SELECT t.id,'worker',m.body,m.created FROM messages m JOIN support_threads t ON t.legacy=m.id
      WHERE NOT EXISTS (SELECT 1 FROM support_posts p WHERE p.thread=t.id);
    COMMIT;
  `);
  const summary=`SELECT t.id,t.subject,t.status,t.created,w.name,
    (SELECT body FROM support_posts WHERE thread=t.id ORDER BY id DESC LIMIT 1) AS preview,
    (SELECT created FROM support_posts WHERE thread=t.id ORDER BY id DESC LIMIT 1) AS updated
    FROM support_threads t JOIN workers w ON w.id=t.worker`;
  return async (req,res,path,worker)=>{
    const session=req.headers.cookie?.match(/(?:^|; )walky_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
    const admin=Boolean(session&&sessions.get(session)>Date.now());
    if(req.method!=='GET'&&(req.method!=='POST'||(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)))throw fail(405,'Действие недоступно');
    if(path==='/api/support/admin/login'&&req.method==='POST'){
      if(!key)throw fail(503,'Доступ оператора не настроен');
      if(Date.now()<nextLogin)throw fail(429,'Попробуйте через секунду');
      nextLogin=Date.now()+1000;
      const data=await body(req);
      if(!timingSafeEqual(digest(String(data.key??'')),digest(key)))throw fail(401,'Неверный ключ');
      for(const [id,expires] of sessions)if(expires<=Date.now())sessions.delete(id);
      const token=randomBytes(32).toString('hex');
      sessions.set(token,Date.now()+28800000);
      res.setHeader('Set-Cookie',`walky_admin=${token}; HttpOnly; SameSite=Strict; Path=/api/support; Max-Age=28800${req.socket.encrypted?'; Secure':''}`);
      return json(res,{ok:true});
    }
    const operator=path.startsWith('/api/support/admin/');
    if(operator&&!admin)throw fail(401,'Войдите как оператор');
    const base=operator?'/api/support/admin':'/api/support';
    const endpoint=path.slice(base.length);
    if(operator&&['/account','/operations','/news'].includes(endpoint))return account.admin(req,res,endpoint);
    if(endpoint==='/threads'&&req.method==='GET'){
      const threads=operator?all(summary+' ORDER BY (t.status=\'closed\'),updated DESC'):all(summary+' WHERE t.worker=? ORDER BY updated DESC',worker);
      return json(res,{threads});
    }
    if(endpoint==='/attachment'&&req.method==='GET'){
      const postId=Number(new URL(req.url,'http://localhost').searchParams.get('id'));
      const post=one('SELECT p.attachment,p.mime,t.worker FROM support_posts p JOIN support_threads t ON t.id=p.thread WHERE p.id=?',postId);
      if(!post?.attachment||(!operator&&post.worker!==worker))throw fail(404,'Файл не найден');
      const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','application/pdf':'pdf'}[post.mime];
      res.writeHead(200,{'Content-Type':post.mime,'Content-Disposition':`attachment; filename="walky-file.${ext}"`,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
      return res.end(post.attachment);
    }
    const match=endpoint.match(/^\/threads\/(\d+)(?:\/(reply|ticket|close))?$/);
    const id=match?Number(match[1]):null;
    const thread=id?one('SELECT * FROM support_threads WHERE id=?',id):null;
    if(id&&(!thread||(!operator&&thread.worker!==worker)))throw fail(404,'Диалог не найден');
    if(thread&&!match[2]&&req.method==='GET'){
      const posts=all('SELECT id,author,body,created,filename FROM support_posts WHERE thread=? ORDER BY id',id);
      return json(res,{thread:{id,subject:thread.subject,status:thread.status},posts});
    }
    if(req.method!=='POST')throw fail(404,'Действие не найдено');
    if(thread&&operator&&match[2]==='ticket'){
      if(thread.status==='closed')throw fail(409,'Диалог закрыт');
      const data=await body(req);
      const subject=String(data.subject??'').trim();
      if(!subject||subject.length>120)throw fail(400,'Укажите тему обращения');
      update('UPDATE support_threads SET subject=? WHERE id=? AND subject IS NULL',subject,id);
      return json(res,{id});
    }
    if(thread&&operator&&match[2]==='close'){
      update("UPDATE support_threads SET status='closed' WHERE id=?",id);
      return json(res,{id});
    }
    if((endpoint!=='/threads'||operator)&&(!thread||match[2]!=='reply'))throw fail(404,'Действие не найдено');
    const input=await body(req,3000000);
    const message=String(input.message??'').trim();
    let filename=null,mime=null,attachment=null;
    if(input.file){
      mime=input.file.type;
      if(!Object.hasOwn(signatures,mime))throw fail(400,'Допустимы PNG, JPEG, WebP и PDF');
      if(typeof input.file.data!=='string')throw fail(400,'Файл не прочитан');
      attachment=Buffer.from(input.file.data,'base64');
      if(attachment.length>2097152||!signatures[mime](attachment))throw fail(400,'Проверьте тип файла и размер до 2 МБ');
      filename=String(input.file.name||'Вложение').slice(0,140);
    }
    if((!message&&!attachment)||message.length>2000)throw fail(400,'Добавьте файл или сообщение до 2000 символов');
    const time=Date.now();
    db.exec('BEGIN');
    try{
      const current=id?one('SELECT * FROM support_threads WHERE id=?',id):
        one("SELECT * FROM support_threads WHERE worker=? AND status='open' AND subject IS NULL ORDER BY id DESC LIMIT 1",worker);
      if(current?.status==='closed')throw fail(409,'Диалог закрыт');
      const threadId=current?.id??Number(update('INSERT INTO support_threads(worker,created) VALUES(?,?)',worker,time).lastInsertRowid);
      update('INSERT INTO support_posts(thread,author,body,created,filename,mime,attachment) VALUES(?,?,?,?,?,?,?)',
        threadId,operator?'operator':'worker',message,time,filename,mime,attachment);
      db.exec('COMMIT');
      return json(res,{id:threadId});
    }catch(error){db.exec('ROLLBACK');throw error;}
  };
}
