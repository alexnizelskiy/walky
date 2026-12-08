import {jobs} from './domain.mjs';

export const kopecks=value=>{
  const amount=String(value??'').trim().replace(',','.');
  if(!/^\d{1,7}(\.\d{1,2})?$/.test(amount))return 0;
  const [whole,fraction='']=amount.split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
};
export function accountStore({db,one,all,update,json,body,fail}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS account_adjustments (
      id INTEGER PRIMARY KEY, worker TEXT NOT NULL, kind TEXT NOT NULL,
      amount INTEGER NOT NULL, note TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS account_receipts (
      id INTEGER PRIMARY KEY, worker TEXT NOT NULL, url TEXT NOT NULL,
      amount INTEGER NOT NULL, created INTEGER NOT NULL, UNIQUE(worker,url)
    );
    CREATE TABLE IF NOT EXISTS notification_status (
      worker TEXT NOT NULL, id TEXT NOT NULL, dismissed INTEGER NOT NULL,
      PRIMARY KEY(worker,id)
    );
    CREATE TABLE IF NOT EXISTS account_details (
      worker TEXT PRIMARY KEY, bic TEXT NOT NULL, bank TEXT NOT NULL, correspondent TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS news (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
      image BLOB, mime TEXT, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS adjustments_worker ON account_adjustments(worker);
  `);
  function ledger(worker){
    const accrued=all("SELECT id,finished FROM assignments WHERE worker=? AND status='done'",worker).flatMap(row=>{
      const job=jobs.find(job=>job.id===row.id);
      return job?[{id:'job-'+job.id,jobId:job.id,kind:'credit',amount:job.pay*100,created:row.finished,note:`${job.title} · ${job.pet} · № ${job.id}`}]:[];
    });
    const adjustments=all('SELECT id,kind,amount,note,created FROM account_adjustments WHERE worker=?',worker);
    const rewards=all(`SELECT 'bonus-'||referral AS id,'bonus' AS kind,amount,created,'Реферальная программа' AS note
      FROM referral_rewards WHERE worker=?`,worker);
    return [...accrued,...adjustments,...rewards].sort((a,b)=>b.created-a.created);
  }
  function publicState(worker){
    const operations=ledger(worker);
    const receipts=all('SELECT id,url,amount,created FROM account_receipts WHERE worker=? ORDER BY created DESC',worker);
    const details=one('SELECT bic,bank,correspondent FROM account_details WHERE worker=?',worker);
    return {operations,receipts,details};
  }
  function newsList(){
    return all('SELECT id,title,body,image IS NOT NULL AS hasImage,created FROM news ORDER BY id DESC LIMIT 50');
  }
  function notifications(worker){
    const {operations,receipts}=publicState(worker);
    const status=new Map(all('SELECT id,dismissed FROM notification_status WHERE worker=?',worker).map(row=>[row.id,row.dismissed]));
    const names={credit:'Начисление за задание',payout:'Вывод учтён в балансе',deduction:'Удержание по балансу',bonus:'Начислен бонус за приглашение'};
    return [
      ...operations.map(op=>({id:'operation-'+op.id,kind:'balance',title:names[op.kind],body:op.note,amount:op.amount,created:op.created,operationId:String(op.id)})),
      ...receipts.map(receipt=>({id:'receipt-'+receipt.id,kind:'receipt',title:'Чек добавлен',body:'Чек сохранён в документах профиля.',amount:receipt.amount,created:receipt.created,url:receipt.url})),
      ...newsList().map(post=>({id:'news-'+post.id,kind:'news',title:post.title,body:post.body,created:post.created}))
    ].filter(item=>status.get(item.id)!==1)
      .map(item=>({...item,unread:!status.has(item.id)}))
      .sort((a,b)=>b.created-a.created);
  }
  function updateNotifications(worker,{action,id,kind}){
    if(!['read','dismiss','readAll'].includes(action))throw fail(400,'Неверное действие');
    const items=notifications(worker).filter(item=>action==='readAll'?(!kind||item.kind===kind)&&item.unread:item.id===id);
    const save=db.prepare(`INSERT INTO notification_status(worker,id,dismissed) VALUES(?,?,?)
      ON CONFLICT(worker,id) DO UPDATE SET dismissed=MAX(dismissed,excluded.dismissed)`);
    for(const item of items)save.run(worker,item.id,Number(action==='dismiss'));
    return notifications(worker);
  }
  function newsImage(res,id){
    const entry=one('SELECT image,mime FROM news WHERE id=?',id);
    if(!entry?.image)throw fail(404,'Изображение не найдено');
    res.writeHead(200,{'Content-Type':entry.mime,'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=3600'});
    res.end(entry.image);
  }
  async function addReceipt(req,res,worker){
    const {url,amount}=await body(req);
    let link;
    try{link=new URL(url);}catch{throw fail(400,'Вставьте ссылку на чек из «Мой налог»');}
    const sum=kopecks(amount);
    if(link.origin!=='https://lknpd.nalog.ru'||link.username||link.password||!/^\/api\/v1\/receipt\/[\w-]+\/[\w-]+\/(print|json)\/?$/.test(link.pathname)||!sum)throw fail(400,'Укажите ссылку ФНС на чек и сумму');
    link.search='';link.hash='';
    link.pathname=link.pathname.replace(/\/(print|json)\/?$/,'/print');
    update('INSERT OR IGNORE INTO account_receipts(worker,url,amount,created) VALUES(?,?,?,?)',worker,link.href,sum,Date.now());
    return json(res,{ok:true});
  }
  async function admin(req,res,endpoint){
    if(req.method==='GET'&&endpoint==='/account'){
      const people=all("SELECT rowid AS id, id AS worker, name FROM workers WHERE name<>'' ORDER BY name,id");
      return json(res,{people:people.map(({id,worker,name})=>({id,name,balance:ledger(worker).reduce((sum,entry)=>sum+entry.amount,0)})),news:newsList()});
    }
    if(req.method==='POST'&&endpoint==='/operations'){
      const {workerId,kind,amount,note}=await body(req);
      const worker=one('SELECT id FROM workers WHERE rowid=? AND name<>\'\'',Number(workerId));
      const sum=kopecks(amount), reason=String(note??'').trim();
      if(!worker||!['deduction','payout'].includes(kind)||!sum||!reason||reason.length>180)throw fail(400,'Укажите исполнителя, сумму и основание');
      if(ledger(worker.id).reduce((total,entry)=>total+entry.amount,0)<sum)throw fail(409,'Сумма превышает остаток по операциям');
      update('INSERT INTO account_adjustments(worker,kind,amount,note,created) VALUES(?,?,?,?,?)',worker.id,kind,-sum,reason,Date.now());
      return json(res,{ok:true});
    }
    if(req.method==='POST'&&endpoint==='/news'){
      const {title,body:content,file}=await body(req,3000000);
      const headline=String(title??'').trim(),article=String(content??'').trim();
      if(!headline||headline.length>120||!article||article.length>6000)throw fail(400,'Заполните заголовок и текст новости');
      let image=null,mime=null;
      if(file){
        mime=file.type;
        image=Buffer.from(typeof file.data==='string'?file.data:'','base64');
        const png=mime==='image/png'&&image.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
        const jpeg=mime==='image/jpeg'&&image.subarray(0,3).equals(Buffer.from('ffd8ff','hex'));
        const webp=mime==='image/webp'&&image.toString('ascii',0,4)==='RIFF'&&image.toString('ascii',8,12)==='WEBP';
        if(image.length>2097152||!(png||jpeg||webp))throw fail(400,'Выберите PNG, JPEG или WebP до 2 МБ');
      }
      const result=update('INSERT INTO news(title,body,image,mime,created) VALUES(?,?,?,?,?)',headline,article,image,mime,Date.now());
      return json(res,{id:Number(result.lastInsertRowid)},201);
    }
    throw fail(404,'Действие не найдено');
  }
  function saveDetails(worker,{bic,bank,correspondent}){
    update(`INSERT INTO account_details(worker,bic,bank,correspondent) VALUES(?,?,?,?)
      ON CONFLICT(worker) DO UPDATE SET bic=excluded.bic,bank=excluded.bank,correspondent=excluded.correspondent`,
      worker,bic,bank,'•••• '+correspondent.slice(-4));
  }
  return {publicState,notifications,updateNotifications,newsList,newsImage,addReceipt,admin,saveDetails};
}
